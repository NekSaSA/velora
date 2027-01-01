/**
 * Runs inside https://www.youtube.com WebView2 page context.
 * Hides YouTube's web chrome on /watch so ONLY #movie_player + <video> fills the
 * viewport, and layers a crisp Apple TV+ interactive HUD, mouse/wheel/keyboard
 * controls, dual subtitle renderer, and shared Web Audio EQ / AI PCM capture graph
 * directly inside the native WebView2 HWND so Theater, Fullscreen, and PiP all
 * share identical full interactivity.
 */
export const YT_VIDEO_ENGINE_SCRIPT = String.raw`(() => {
  if (window.__SONORA_YT_VIDEO_BOOTED__) {
    return true;
  }
  window.__SONORA_YT_VIDEO_BOOTED__ = true;

  const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5];
  const CAPTURE_TARGET_RATE = 16000;
  const CAPTURE_WINDOW_SAMPLES = Math.round(CAPTURE_TARGET_RATE * 3.6);
  const CAPTURE_OVERLAP_SAMPLES = Math.round(CAPTURE_TARGET_RATE * 0.6);

  const state = {
    activeVideoId: '',
    desiredPlaying: false,
    pendingStartSec: 0,
    volume: 80,
    quality: 'auto',
    playbackRate: 1,
    eq: { enabled: false, preset: 'Flat', preampDb: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    normalization: false,
    captionsEnabled: false,
    captionLang: '',
    endReportedFor: '',
    isFullscreen: false,
    accentColor: '#FA243C',
    chapters: [],
    sponsorSegments: [],
    podcastVoiceBoost: false,
    podcastSkipSilence: false,
    silenceSinceMs: 0,
    inFastSilence: false,
    customSubsEnabled: false,
    customSubsFontSize: 'md',
    customSubsStatus: '',
    customCues: [],
    audioCaptureEnabled: false,
    silentChunkStreak: 0,
    silentReportedFor: '',
    hudHovered: false,
    draggingScrub: false,
    draggingVol: false,
    scrubRatio: 0,
  };

  let audioCtx = null;
  let graphBuilt = false;
  let preampNode = null;
  let eqFilters = [];
  let compressorNode = null;
  let voiceHpNode = null;
  let voiceBoostNode = null;
  let podcastAnalyser = null;
  let podcastBuf = null;
  let captureProc = null;
  let silentGain = null;
  let captureConnected = false;
  let captureRing = [];
  let captureWindowStartSec = -1;
  const mediaSources = new WeakMap();
  const hookedVideos = new WeakSet();

  let clickTimer = null;
  let hudHideTimer = null;
  let osdHideTimer = null;
  let lastRenderedSubKey = '';
  let lastRenderedChaptersSig = '';
  let lastUiRef = null;

  function post(event, payload) {
    try {
      if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function') {
        window.chrome.webview.postMessage(JSON.stringify({ source: 'ytvideo-engine', event, payload }));
      }
    } catch {}
  }

  function isWatchSurfaceAllowed() {
    if (window.__SONORA_YT_INSPECT_MODE__) return false;
    if (!location.hostname.includes('youtube.com') || location.hostname.includes('music.youtube.com')) return false;
    if (location.hostname.includes('consent.')) return false;
    if (!location.pathname.startsWith('/watch')) return false;
    return true;
  }

  function teardownWatchOverlay() {
    const ids = ['sonora-ytvideo-css', 'sonora-yt-surface', 'sonora-yt-hud', 'sonora-yt-subs', 'sonora-yt-osd'];
    for (let i = 0; i < ids.length; i++) {
      const el = document.getElementById(ids[i]);
      if (el && el.parentNode) el.parentNode.removeChild(el);
    }
    lastUiRef = null;
    lastRenderedSubKey = '';
    lastRenderedChaptersSig = '';
    if (document.body) {
      document.body.classList.remove('sonora-hud-open', 'sonora-hud-hidden', 'sonora-custom-subs');
    }
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
    const rr = String(r).padStart(2, '0');
    return h > 0 ? h + ':' + mm + ':' + rr : mm + ':' + rr;
  }

  function findActiveCue(cues, timeMs) {
    if (!Array.isArray(cues) || !cues.length || timeMs < 0) return null;
    let lo = 0;
    let hi = cues.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const c = cues[mid];
      if (timeMs < c.startMs) hi = mid - 1;
      else if (timeMs > c.endMs) lo = mid + 1;
      else return c;
    }
    return null;
  }

  function findChapterAt(sec) {
    if (!state.chapters.length) return null;
    let found = null;
    for (let i = 0; i < state.chapters.length; i++) {
      if (sec >= state.chapters[i].startSec) found = state.chapters[i];
      else break;
    }
    return found;
  }

  function injectStealthCss() {
    if (!isWatchSurfaceAllowed()) {
      teardownWatchOverlay();
      return;
    }
    const id = 'sonora-ytvideo-css';
    if (document.getElementById(id)) return;
    const parent = document.head || document.documentElement;
    if (!parent) return;
    const style = document.createElement('style');
    style.id = id;
    style.textContent =
      'html, body { margin:0!important; padding:0!important; overflow:hidden!important; background:#000!important; width:100vw!important; height:100vh!important; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif!important; user-select:none!important; }' +
      'ytd-masthead, #masthead-container, tp-yt-app-drawer, #guide, ytd-mini-guide-renderer, #secondary, #below, #comments, ytd-engagement-panel-section-list-renderer, ytd-popup-container, .ytp-chrome-top, .ytp-chrome-bottom, .ytp-gradient-top, .ytp-gradient-bottom, .ytp-watermark, .ytp-pause-overlay, .ytp-ce-element, .ytp-paid-content-overlay, .ytp-endscreen-content, .ytp-spinner { display:none!important; opacity:0!important; pointer-events:none!important; }' +
      '#player-full-bleed-container, #player, #player-container-outer, #player-container-inner, #player-container, #movie_player, .html5-video-player, .html5-video-container { position:fixed!important; inset:0!important; width:100vw!important; height:100vh!important; max-width:none!important; max-height:none!important; margin:0!important; padding:0!important; background:#000!important; z-index:99999!important; }' +
      '#movie_player video.html5-main-video { width:100vw!important; height:100vh!important; left:0!important; top:0!important; object-fit:contain!important; background:#000!important; }' +
      '.ytp-caption-window-container { display:block!important; opacity:1!important; z-index:100001!important; bottom:24px!important; pointer-events:none!important; transition:bottom 180ms ease!important; }' +
      'body.sonora-hud-open .ytp-caption-window-container { bottom:86px!important; }' +
      'body.sonora-custom-subs .ytp-caption-window-container { display:none!important; opacity:0!important; }' +
      '#sonora-yt-surface { position:fixed; inset:0; z-index:100002; background:transparent; cursor:pointer; }' +
      'body.sonora-hud-hidden #sonora-yt-surface { cursor:none; }' +
      '#sonora-yt-subs { position:fixed; left:50%; transform:translateX(-50%); bottom:26px; z-index:100004; pointer-events:none; transition:bottom 180ms ease; max-width:min(88vw, 980px); display:flex; flex-direction:column; align-items:center; gap:5px; text-align:center; }' +
      'body.sonora-hud-open #sonora-yt-subs { bottom:88px; }' +
      '.syt-sub-line { display:inline-block; padding:4px 12px; border-radius:8px; background:rgba(10,10,14,0.80); backdrop-filter:blur(8px); -webkit-backdrop-filter:blur(8px); text-shadow:0 1px 2px rgba(0,0,0,0.65); line-height:1.32; max-width:100%; word-wrap:break-word; }' +
      '.syt-sub-primary { color:#FFFFFF; font-weight:650; }' +
      '.syt-sub-secondary { color:#F7E396; font-weight:500; }' +
      '#sonora-yt-subs.sz-sm .syt-sub-primary { font-size:15px; } #sonora-yt-subs.sz-sm .syt-sub-secondary { font-size:13.5px; }' +
      '#sonora-yt-subs.sz-md .syt-sub-primary { font-size:19px; } #sonora-yt-subs.sz-md .syt-sub-secondary { font-size:16.5px; }' +
      '#sonora-yt-subs.sz-lg .syt-sub-primary { font-size:24px; } #sonora-yt-subs.sz-lg .syt-sub-secondary { font-size:20px; }' +
      '#sonora-yt-osd { position:fixed; top:18px; left:50%; transform:translateX(-50%); z-index:100005; pointer-events:none; padding:6px 14px; border-radius:999px; background:rgba(14,14,18,0.82); border:1px solid rgba(255,255,255,0.14); color:#F5F5F7; font-size:13px; font-weight:600; opacity:0; transition:opacity 150ms ease; white-space:nowrap; }' +
      '#sonora-yt-osd.show { opacity:1; }' +
      '#sonora-yt-hud { position:fixed; left:0; right:0; bottom:0; z-index:100006; padding:34px 14px 10px; background:linear-gradient(to top, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.45) 55%, rgba(0,0,0,0) 100%); opacity:0; pointer-events:none; transition:opacity 180ms ease; display:flex; flex-direction:column; gap:6px; box-sizing:border-box; }' +
      'body.sonora-hud-open #sonora-yt-hud { opacity:1; pointer-events:auto; }' +
      '.syt-scrub { position:relative; height:18px; display:flex; align-items:center; cursor:pointer; touch-action:none; }' +
      '.syt-scrub-rail { position:relative; width:100%; height:4px; border-radius:999px; background:rgba(255,255,255,0.24); overflow:visible; transition:height 140ms ease; }' +
      '.syt-scrub:hover .syt-scrub-rail, .syt-scrub.dragging .syt-scrub-rail { height:6px; }' +
      '.syt-scrub-buf { position:absolute; left:0; top:0; bottom:0; border-radius:999px; background:rgba(255,255,255,0.34); pointer-events:none; }' +
      '.syt-scrub-fill { position:absolute; left:0; top:0; bottom:0; border-radius:999px; background:var(--syt-accent,#FA243C); pointer-events:none; }' +
      '.syt-scrub-thumb { position:absolute; top:50%; width:12px; height:12px; border-radius:50%; background:#FFF; transform:translate(-50%,-50%) scale(0); transition:transform 120ms ease; box-shadow:0 1px 5px rgba(0,0,0,0.5); pointer-events:none; }' +
      '.syt-scrub:hover .syt-scrub-thumb, .syt-scrub.dragging .syt-scrub-thumb { transform:translate(-50%,-50%) scale(1); }' +
      '.syt-ch-tick { position:absolute; top:-1px; bottom:-1px; width:2px; background:rgba(0,0,0,0.72); border-radius:1px; pointer-events:none; transform:translateX(-1px); }' +
      '.syt-scrub-tip { position:absolute; bottom:20px; transform:translateX(-50%); padding:3px 8px; border-radius:6px; background:rgba(14,14,18,0.92); color:#FFF; font-size:11.5px; font-weight:600; white-space:nowrap; pointer-events:none; opacity:0; transition:opacity 120ms ease; border:1px solid rgba(255,255,255,0.12); max-width:260px; overflow:hidden; text-overflow:ellipsis; }' +
      '.syt-scrub-tip.show { opacity:1; }' +
      '.syt-row { display:flex; align-items:center; justify-content:space-between; gap:8px; min-height:32px; }' +
      '.syt-left, .syt-right { display:flex; align-items:center; gap:4px; min-width:0; }' +
      '.syt-btn { display:inline-flex; align-items:center; justify-content:center; min-width:30px; height:30px; padding:0 6px; border:none; border-radius:7px; background:transparent; color:rgba(255,255,255,0.92); cursor:pointer; font-size:12px; font-weight:600; transition:background 120ms ease, color 120ms ease; }' +
      '.syt-btn:hover { background:rgba(255,255,255,0.16); color:#FFF; }' +
      '.syt-btn.active { background:rgba(255,255,255,0.22); color:#FFF; }' +
      '.syt-btn.cc-on { color:#F7E396; background:rgba(247,227,150,0.16); }' +
      '.syt-time { color:rgba(255,255,255,0.88); font-size:12px; font-weight:500; font-variant-numeric:tabular-nums; padding:0 4px; white-space:nowrap; }' +
      '.syt-vol-wrap { display:flex; align-items:center; gap:2px; }' +
      '.syt-vol-bar { width:68px; height:22px; display:flex; align-items:center; cursor:pointer; touch-action:none; padding:0 2px; }' +
      '.syt-vol-rail { position:relative; width:100%; height:4px; border-radius:999px; background:rgba(255,255,255,0.24); overflow:hidden; transition:height 140ms ease; }' +
      '.syt-vol-bar:hover .syt-vol-rail, .syt-vol-bar.dragging .syt-vol-rail { height:6px; }' +
      '.syt-vol-fill { height:100%; border-radius:999px; background:#FFF; }' +
      '.syt-speed { font-variant-numeric:tabular-nums; min-width:38px; font-size:12px; }' +
      '@media (max-width: 560px) {' +
      '  .syt-hide-compact { display:none!important; }' +
      '  #sonora-yt-hud { padding:24px 8px 8px; gap:4px; }' +
      '  .syt-btn { min-width:26px; height:26px; padding:0 4px; }' +
      '  .syt-time { font-size:11px; }' +
      '  #sonora-yt-subs { bottom:18px; max-width:94vw; }' +
      '  body.sonora-hud-open #sonora-yt-subs { bottom:72px; }' +
      '  #sonora-yt-subs .syt-sub-primary { font-size:13px!important; padding:2px 8px; }' +
      '  #sonora-yt-subs .syt-sub-secondary { font-size:11.5px!important; padding:2px 8px; }' +
      '}';
    parent.appendChild(style);
  }

  const ICONS = {
    play: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>',
    back10: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>',
    fwd10: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>',
    volHigh: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    volMute: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
    pip: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><rect x="12" y="10" width="8" height="6" rx="1" fill="currentColor"/></svg>',
    fsEnter: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>',
    fsExit: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>',
  };

  function showOsd(text, ms) {
    const ui = ensureOverlayUi();
    if (!ui) return;
    ui.osd.textContent = text;
    ui.osd.classList.add('show');
    if (osdHideTimer) window.clearTimeout(osdHideTimer);
    osdHideTimer = window.setTimeout(() => ui.osd.classList.remove('show'), ms || 1200);
  }

  function revealHud(keepPaused) {
    if (!document.body) return;
    document.body.classList.add('sonora-hud-open');
    document.body.classList.remove('sonora-hud-hidden');
    if (hudHideTimer) window.clearTimeout(hudHideTimer);
    const v = getVideo();
    const paused = keepPaused !== undefined ? keepPaused : (v ? v.paused : true);
    if (!paused && !state.hudHovered && !state.draggingScrub && !state.draggingVol) {
      hudHideTimer = window.setTimeout(() => {
        if (!state.hudHovered && !state.draggingScrub && !state.draggingVol) {
          const vv = getVideo();
          if (vv && !vv.paused) {
            document.body.classList.remove('sonora-hud-open');
            document.body.classList.add('sonora-hud-hidden');
          }
        }
      }, 2600);
    }
  }

  function ensureOverlayUi() {
    if (!isWatchSurfaceAllowed() || !document.body) return null;
    if (lastUiRef && document.getElementById('sonora-yt-hud')) return lastUiRef;

    let surface = document.getElementById('sonora-yt-surface');
    if (!surface) {
      surface = document.createElement('div');
      surface.id = 'sonora-yt-surface';
      document.body.appendChild(surface);
    }

    let subs = document.getElementById('sonora-yt-subs');
    if (!subs) {
      subs = document.createElement('div');
      subs.id = 'sonora-yt-subs';
      subs.className = 'sz-' + state.customSubsFontSize;
      document.body.appendChild(subs);
    }

    let osd = document.getElementById('sonora-yt-osd');
    if (!osd) {
      osd = document.createElement('div');
      osd.id = 'sonora-yt-osd';
      document.body.appendChild(osd);
    }

    let hud = document.getElementById('sonora-yt-hud');
    if (!hud) {
      hud = document.createElement('div');
      hud.id = 'sonora-yt-hud';
      hud.innerHTML =
        '<div class="syt-scrub" id="syt-scrub">' +
        '  <div class="syt-scrub-tip" id="syt-scrub-tip">0:00</div>' +
        '  <div class="syt-scrub-rail" id="syt-scrub-rail">' +
        '    <div class="syt-scrub-buf" id="syt-scrub-buf"></div>' +
        '    <div class="syt-scrub-fill" id="syt-scrub-fill"></div>' +
        '    <div id="syt-chapters"></div>' +
        '    <div class="syt-scrub-thumb" id="syt-scrub-thumb"></div>' +
        '  </div>' +
        '</div>' +
        '<div class="syt-row">' +
        '  <div class="syt-left">' +
        '    <button type="button" class="syt-btn" id="syt-play" title="Пауза / Пуск (Пробел)">' + ICONS.play + '</button>' +
        '    <button type="button" class="syt-btn syt-hide-compact" id="syt-b10" title="-10 сек (J)">' + ICONS.back10 + '</button>' +
        '    <button type="button" class="syt-btn syt-hide-compact" id="syt-f10" title="+10 сек (L)">' + ICONS.fwd10 + '</button>' +
        '    <span class="syt-time" id="syt-time">0:00 / 0:00</span>' +
        '    <div class="syt-vol-wrap">' +
        '      <button type="button" class="syt-btn" id="syt-mute" title="Без звука (M)">' + ICONS.volHigh + '</button>' +
        '      <div class="syt-vol-bar syt-hide-compact" id="syt-vol-bar">' +
        '        <div class="syt-vol-rail"><div class="syt-vol-fill" id="syt-vol-fill" style="width:80%"></div></div>' +
        '      </div>' +
        '    </div>' +
        '  </div>' +
        '  <div class="syt-right">' +
        '    <button type="button" class="syt-btn syt-speed syt-hide-compact" id="syt-speed" title="Скорость">1×</button>' +
        '    <button type="button" class="syt-btn" id="syt-cc" title="Субтитры (C)">CC</button>' +
        '    <button type="button" class="syt-btn" id="syt-pip" title="Картинка в картинке">' + ICONS.pip + '</button>' +
        '    <button type="button" class="syt-btn" id="syt-fs" title="На весь экран (F)">' + ICONS.fsEnter + '</button>' +
        '  </div>' +
        '</div>';
      document.body.appendChild(hud);
    }

    const refs = {
      surface,
      subs,
      osd,
      hud,
      scrub: hud.querySelector('#syt-scrub'),
      scrubRail: hud.querySelector('#syt-scrub-rail'),
      scrubBuf: hud.querySelector('#syt-scrub-buf'),
      scrubFill: hud.querySelector('#syt-scrub-fill'),
      scrubThumb: hud.querySelector('#syt-scrub-thumb'),
      scrubTip: hud.querySelector('#syt-scrub-tip'),
      chaptersWrap: hud.querySelector('#syt-chapters'),
      playBtn: hud.querySelector('#syt-play'),
      b10Btn: hud.querySelector('#syt-b10'),
      f10Btn: hud.querySelector('#syt-f10'),
      timeEl: hud.querySelector('#syt-time'),
      muteBtn: hud.querySelector('#syt-mute'),
      volBar: hud.querySelector('#syt-vol-bar'),
      volFill: hud.querySelector('#syt-vol-fill'),
      speedBtn: hud.querySelector('#syt-speed'),
      ccBtn: hud.querySelector('#syt-cc'),
      pipBtn: hud.querySelector('#syt-pip'),
      fsBtn: hud.querySelector('#syt-fs'),
    };
    hud.style.setProperty('--syt-accent', state.accentColor || '#FA243C');
    lastUiRef = refs;

    if (!surface.dataset.bound) {
      surface.dataset.bound = '1';
      surface.addEventListener('mousemove', () => revealHud());
      surface.addEventListener('mouseleave', () => {
        const v = getVideo();
        if (v && !v.paused && !state.hudHovered && !state.draggingScrub) {
          hudHideTimer = window.setTimeout(() => {
            if (!state.hudHovered && !state.draggingScrub && !state.draggingVol) {
              const vv = getVideo();
              if (vv && !vv.paused) {
                document.body.classList.remove('sonora-hud-open');
                document.body.classList.add('sonora-hud-hidden');
              }
            }
          }, 800);
        }
      });
      surface.addEventListener('click', () => {
        revealHud();
        if (clickTimer) {
          window.clearTimeout(clickTimer);
          clickTimer = null;
          return;
        }
        clickTimer = window.setTimeout(() => {
          clickTimer = null;
          togglePlayPause();
        }, 210);
      });
      surface.addEventListener('dblclick', (e) => {
        e.preventDefault();
        if (clickTimer) {
          window.clearTimeout(clickTimer);
          clickTimer = null;
        }
        post('toggle-fullscreen', {});
      });
      surface.addEventListener('wheel', (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 5 : -5;
        setVolumeWithEvent(state.volume + delta);
        revealHud();
      }, { passive: false });
    }

    if (!hud.dataset.bound) {
      hud.dataset.bound = '1';
      hud.addEventListener('mouseenter', () => {
        state.hudHovered = true;
        revealHud();
      });
      hud.addEventListener('mouseleave', () => {
        state.hudHovered = false;
        revealHud();
      });

      const scrubRatioFromEvent = (e) => {
        const r = refs.scrubRail.getBoundingClientRect();
        if (!r.width) return 0;
        return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      };
      const updateTip = (e) => {
        const dur = getDuration();
        const ratio = scrubRatioFromEvent(e);
        const sec = ratio * dur;
        const ch = findChapterAt(sec);
        refs.scrubTip.textContent = ch ? fmtTime(sec) + ' · ' + ch.title : fmtTime(sec);
        refs.scrubTip.style.left = (ratio * 100) + '%';
        refs.scrubTip.classList.add('show');
      };

      refs.scrub.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        state.draggingScrub = true;
        refs.scrub.classList.add('dragging');
        refs.scrub.setPointerCapture(e.pointerId);
        state.scrubRatio = scrubRatioFromEvent(e);
        refs.scrubFill.style.width = (state.scrubRatio * 100) + '%';
        refs.scrubThumb.style.left = (state.scrubRatio * 100) + '%';
        updateTip(e);
        revealHud();
      });
      refs.scrub.addEventListener('pointermove', (e) => {
        updateTip(e);
        if (!state.draggingScrub) return;
        state.scrubRatio = scrubRatioFromEvent(e);
        refs.scrubFill.style.width = (state.scrubRatio * 100) + '%';
        refs.scrubThumb.style.left = (state.scrubRatio * 100) + '%';
      });
      const finishScrub = () => {
        if (!state.draggingScrub) return;
        state.draggingScrub = false;
        refs.scrub.classList.remove('dragging');
        const dur = getDuration();
        if (dur > 0) seekTo(state.scrubRatio * dur);
        revealHud();
      };
      refs.scrub.addEventListener('pointerup', finishScrub);
      refs.scrub.addEventListener('pointercancel', finishScrub);
      refs.scrub.addEventListener('pointerleave', () => {
        if (!state.draggingScrub) refs.scrubTip.classList.remove('show');
      });

      const volRatioFromEvent = (e) => {
        const r = refs.volBar.getBoundingClientRect();
        if (!r.width) return 0;
        return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      };
      refs.volBar.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        state.draggingVol = true;
        refs.volBar.classList.add('dragging');
        refs.volBar.setPointerCapture(e.pointerId);
        setVolumeWithEvent(Math.round(volRatioFromEvent(e) * 100));
      });
      refs.volBar.addEventListener('pointermove', (e) => {
        if (!state.draggingVol) return;
        setVolumeWithEvent(Math.round(volRatioFromEvent(e) * 100));
      });
      const finishVol = () => {
        state.draggingVol = false;
        refs.volBar.classList.remove('dragging');
        revealHud();
      };
      refs.volBar.addEventListener('pointerup', finishVol);
      refs.volBar.addEventListener('pointercancel', finishVol);

      refs.playBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePlayPause(); });
      refs.b10Btn.addEventListener('click', (e) => { e.stopPropagation(); seekBy(-10); });
      refs.f10Btn.addEventListener('click', (e) => { e.stopPropagation(); seekBy(10); });
      refs.muteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        setVolumeWithEvent(state.volume === 0 ? 75 : 0);
      });
      refs.speedBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const cur = Number(state.playbackRate) || 1;
        const idx = SPEEDS.findIndex((s) => Math.abs(s - cur) < 0.01);
        const next = SPEEDS[(idx + 1) % SPEEDS.length];
        state.playbackRate = next;
        applyRate();
        refs.speedBtn.textContent = next + '×';
        showOsd('Скорость ' + next + '×');
      });
      refs.ccBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        post('cc-toggle', {});
      });
      refs.pipBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        post('request-pip', {});
      });
      refs.fsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        post('toggle-fullscreen', {});
      });
    }

    return refs;
  }

  function renderSubtitlesAt(timeSec) {
    const ui = ensureOverlayUi();
    if (!ui) return;
    ui.subs.className = 'sz-' + (state.customSubsFontSize || 'md');

    if (!state.customSubsEnabled) {
      if (lastRenderedSubKey !== '__OFF__') {
        ui.subs.innerHTML = '';
        lastRenderedSubKey = '__OFF__';
      }
      return;
    }

    const cue = findActiveCue(state.customCues, Math.round((timeSec || 0) * 1000));
    if (!cue) {
      if (lastRenderedSubKey !== '__EMPTY__') {
        ui.subs.innerHTML = '';
        lastRenderedSubKey = '__EMPTY__';
      }
      return;
    }
    const key = cue.startMs + '|' + cue.primary + '|' + (cue.secondary || '');
    if (key === lastRenderedSubKey) return;
    lastRenderedSubKey = key;

    ui.subs.innerHTML = '';
    if (cue.primary) {
      const pEl = document.createElement('div');
      pEl.className = 'syt-sub-line syt-sub-primary';
      pEl.textContent = cue.primary;
      ui.subs.appendChild(pEl);
    }
    if (cue.secondary) {
      const sEl = document.createElement('div');
      sEl.className = 'syt-sub-line syt-sub-secondary';
      sEl.textContent = cue.secondary;
      ui.subs.appendChild(sEl);
    }
  }

  function getPlayer() {
    return document.getElementById('movie_player');
  }

  function getVideo() {
    return document.querySelector('#movie_player video.html5-main-video') || document.querySelector('video');
  }

  function getDuration() {
    const p = getPlayer();
    const v = getVideo();
    const rawDur = typeof p?.getDuration === 'function' ? p.getDuration() : 0;
    return rawDur > 0 ? rawDur : (v && Number.isFinite(v.duration) ? v.duration : 0);
  }

  function getCurrentTime() {
    const p = getPlayer();
    const v = getVideo();
    const cur = typeof p?.getCurrentTime === 'function' ? p.getCurrentTime() : (v ? v.currentTime : 0);
    return Number.isFinite(cur) ? cur : 0;
  }

  function applyAudioParams() {
    if (!audioCtx || !graphBuilt) return;
    const now = audioCtx.currentTime;
    const preampLinear = state.eq.enabled
      ? Math.pow(10, Math.max(-12, Math.min(12, state.eq.preampDb || 0)) / 20)
      : 1;
    preampNode.gain.setTargetAtTime(preampLinear, now, 0.03);
    for (let i = 0; i < 10; i++) {
      const g = state.eq.enabled ? Math.max(-12, Math.min(12, (state.eq.bands && state.eq.bands[i]) || 0)) : 0;
      eqFilters[i].gain.setTargetAtTime(g, now, 0.03);
    }
    if (state.normalization) {
      compressorNode.threshold.setTargetAtTime(-20, now, 0.05);
      compressorNode.ratio.setTargetAtTime(4, now, 0.05);
    } else {
      compressorNode.threshold.setTargetAtTime(0, now, 0.05);
      compressorNode.ratio.setTargetAtTime(1, now, 0.05);
    }
  }

  function floatToInt16Base64(samples) {
    const i16 = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    const bytes = new Uint8Array(i16.buffer);
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function handleAudioCaptureProcess(ev) {
    if (!state.audioCaptureEnabled) return;
    const v = getVideo();
    if (!v || v.paused || !state.activeVideoId) return;

    const input = ev.inputBuffer.getChannelData(0);
    const inRate = audioCtx ? audioCtx.sampleRate : 48000;
    const ratio = inRate / CAPTURE_TARGET_RATE;

    if (captureWindowStartSec < 0) captureWindowStartSec = getCurrentTime();
    for (let i = 0; i < input.length; i += ratio) {
      const idx = Math.floor(i);
      if (idx < input.length) captureRing.push(input[idx]);
    }

    if (captureRing.length >= CAPTURE_WINDOW_SAMPLES) {
      const windowSamples = captureRing.slice(0, CAPTURE_WINDOW_SAMPLES);
      captureRing = captureRing.slice(CAPTURE_WINDOW_SAMPLES - CAPTURE_OVERLAP_SAMPLES);

      let sumSq = 0;
      for (let i = 0; i < windowSamples.length; i++) sumSq += windowSamples[i] * windowSamples[i];
      const rms = Math.sqrt(sumSq / windowSamples.length);

      const endSec = getCurrentTime();
      const durSec = CAPTURE_WINDOW_SAMPLES / CAPTURE_TARGET_RATE;
      const startSec = Math.max(0, endSec - durSec);
      captureWindowStartSec = endSec - CAPTURE_OVERLAP_SAMPLES / CAPTURE_TARGET_RATE;

      if (rms < 0.00001) {
        state.silentChunkStreak += 1;
        if (state.silentChunkStreak >= 4 && state.silentReportedFor !== state.activeVideoId) {
          state.silentReportedFor = state.activeVideoId;
          post('audio-chunk', { videoId: state.activeVideoId, startMs: 0, endMs: 0, silentStream: true });
        }
        return;
      }
      state.silentChunkStreak = 0;
      if (rms < 0.0035) return;

      post('audio-chunk', {
        videoId: state.activeVideoId,
        startMs: Math.round(startSec * 1000),
        endMs: Math.round(endSec * 1000),
        pcmBase64: floatToInt16Base64(windowSamples),
        sampleRate: CAPTURE_TARGET_RATE,
      });
    }
  }

  async function syncAudioGraph() {
    const needs =
      Boolean(state.eq && state.eq.enabled) ||
      Boolean(state.normalization) ||
      Boolean(state.audioCaptureEnabled) ||
      Boolean(state.podcastVoiceBoost) ||
      Boolean(state.podcastSkipSilence);
    if (!needs) {
      if (captureProc && captureConnected) {
        try {
          preampNode.disconnect(captureProc);
          captureProc.disconnect();
        } catch {}
        captureConnected = false;
      }
      if (audioCtx && audioCtx.state === 'running') applyAudioParams();
      return;
    }
    const v = getVideo();
    if (!v) return;
    try {
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        audioCtx = new Ctx();
      }
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      if (audioCtx.state !== 'running') return;
      if (!graphBuilt) {
        preampNode = audioCtx.createGain();
        eqFilters = EQ_FREQS.map((freq, idx) => {
          const f = audioCtx.createBiquadFilter();
          f.type = idx === 0 ? 'lowshelf' : idx === 9 ? 'highshelf' : 'peaking';
          f.frequency.value = freq;
          if (f.type === 'peaking') f.Q.value = 1.4;
          f.gain.value = 0;
          return f;
        });
        compressorNode = audioCtx.createDynamicsCompressor();
        voiceHpNode = audioCtx.createBiquadFilter();
        voiceHpNode.type = 'highpass';
        voiceHpNode.frequency.value = 180;
        voiceBoostNode = audioCtx.createBiquadFilter();
        voiceBoostNode.type = 'peaking';
        voiceBoostNode.frequency.value = 2500;
        voiceBoostNode.Q.value = 1.1;
        voiceBoostNode.gain.value = 0;
        podcastAnalyser = audioCtx.createAnalyser();
        podcastAnalyser.fftSize = 256;
        podcastBuf = new Float32Array(podcastAnalyser.fftSize);
        silentGain = audioCtx.createGain();
        silentGain.gain.value = 0;

        preampNode.connect(eqFilters[0]);
        for (let i = 0; i < eqFilters.length - 1; i++) eqFilters[i].connect(eqFilters[i + 1]);
        eqFilters[eqFilters.length - 1].connect(voiceHpNode);
        voiceHpNode.connect(voiceBoostNode);
        voiceBoostNode.connect(compressorNode);
        compressorNode.connect(podcastAnalyser);
        podcastAnalyser.connect(audioCtx.destination);
        silentGain.connect(audioCtx.destination);
        graphBuilt = true;
      }
      if (voiceBoostNode && voiceHpNode && audioCtx) {
        voiceHpNode.frequency.setTargetAtTime(state.podcastVoiceBoost ? 190 : 10, audioCtx.currentTime, 0.04);
        voiceBoostNode.gain.setTargetAtTime(state.podcastVoiceBoost ? 5.5 : 0, audioCtx.currentTime, 0.04);
      }
      if (!mediaSources.has(v)) {
        const src = audioCtx.createMediaElementSource(v);
        src.connect(preampNode);
        mediaSources.set(v, src);
      }
      if (state.audioCaptureEnabled && !captureConnected) {
        if (!captureProc) {
          captureProc = audioCtx.createScriptProcessor(4096, 1, 1);
          captureProc.onaudioprocess = handleAudioCaptureProcess;
        }
        captureRing = [];
        captureWindowStartSec = -1;
        state.silentChunkStreak = 0;
        preampNode.connect(captureProc);
        captureProc.connect(silentGain);
        captureConnected = true;
      } else if (!state.audioCaptureEnabled && captureConnected) {
        try {
          preampNode.disconnect(captureProc);
          captureProc.disconnect();
        } catch {}
        captureConnected = false;
      }
      applyAudioParams();
    } catch {}
  }

  function applyVolume() {
    const p = getPlayer();
    const v = getVideo();
    const clamped = Math.max(0, Math.min(100, Number(state.volume) || 0));
    try {
      if (p) {
        if (clamped > 0 && typeof p.unMute === 'function') p.unMute();
        if (typeof p.setVolume === 'function') p.setVolume(clamped);
      }
    } catch {}
    if (v) {
      v.muted = clamped === 0;
      v.volume = clamped / 100;
    }
    if (lastUiRef) {
      lastUiRef.volFill.style.width = clamped + '%';
      lastUiRef.muteBtn.innerHTML = clamped === 0 ? ICONS.volMute : ICONS.volHigh;
    }
  }

  function setVolumeWithEvent(vol) {
    state.volume = Math.max(0, Math.min(100, Math.round(Number(vol) || 0)));
    applyVolume();
    showOsd('Громкость ' + state.volume + '%', 950);
    post('volume-changed', { volume: state.volume, muted: state.volume === 0 });
  }

  function applyRate() {
    const r = Math.max(0.5, Math.min(2.5, Number(state.playbackRate) || 1));
    const p = getPlayer();
    const v = getVideo();
    try { if (p && typeof p.setPlaybackRate === 'function') p.setPlaybackRate(r); } catch {}
    if (v) v.playbackRate = r;
    if (lastUiRef) lastUiRef.speedBtn.textContent = r + '×';
  }

  function applyQuality() {
    const p = getPlayer();
    if (!p) return;
    const q = state.quality || 'auto';
    try {
      if (q === 'auto') {
        if (typeof p.setPlaybackQualityRange === 'function') p.setPlaybackQualityRange('default', 'highres');
      } else {
        if (typeof p.setPlaybackQualityRange === 'function') p.setPlaybackQualityRange(q, q);
        if (typeof p.setPlaybackQuality === 'function') p.setPlaybackQuality(q);
      }
    } catch {}
  }

  function applyCaptions() {
    const p = getPlayer();
    if (!p) return;
    try {
      if (state.captionsEnabled && !state.customSubsEnabled) {
        if (typeof p.loadModule === 'function') p.loadModule('captions');
        const tracks = typeof p.getOption === 'function' ? (p.getOption('captions', 'tracklist') || []) : [];
        const targetLang = state.captionLang || (tracks[0] && tracks[0].languageCode) || '';
        if (targetLang && typeof p.setOption === 'function') {
          p.setOption('captions', 'track', { languageCode: targetLang });
        }
      } else {
        if (typeof p.setOption === 'function') p.setOption('captions', 'track', {});
      }
    } catch {}
  }

  function ensurePlay() {
    applyVolume();
    applyRate();
    applyQuality();
    applyCaptions();
    const p = getPlayer();
    const v = getVideo();
    try { if (p && typeof p.playVideo === 'function') p.playVideo(); } catch {}
    if (v) v.play().catch(() => {});
  }

  function togglePlayPause() {
    const v = getVideo();
    const paused = v ? v.paused : !state.desiredPlaying;
    if (paused) {
      state.desiredPlaying = true;
      ensurePlay();
      void syncAudioGraph();
      showOsd('Воспроизведение', 750);
      revealHud(false);
    } else {
      state.desiredPlaying = false;
      try { getPlayer()?.pauseVideo?.(); } catch {}
      try { getVideo()?.pause?.(); } catch {}
      showOsd('Пауза', 750);
      revealHud(true);
    }
  }

  function seekTo(sec) {
    state.endReportedFor = '';
    const dur = getDuration();
    const s = Math.max(0, dur > 0 ? Math.min(dur, Number(sec) || 0) : Math.max(0, Number(sec) || 0));
    const p = getPlayer();
    const v = getVideo();
    if (p && typeof p.seekTo === 'function') p.seekTo(s, true);
    else if (v) v.currentTime = s;
    renderSubtitlesAt(s);
  }

  function seekBy(delta) {
    const next = getCurrentTime() + delta;
    seekTo(next);
    showOsd((delta > 0 ? '+' : '') + delta + ' сек', 800);
    revealHud();
  }

  function attachVideoEndHook(v) {
    if (!v || hookedVideos.has(v)) return;
    hookedVideos.add(v);
    v.addEventListener('ended', () => {
      if (state.activeVideoId && state.endReportedFor !== state.activeVideoId) {
        state.endReportedFor = state.activeVideoId;
        state.desiredPlaying = false;
        post('ended', { videoId: state.activeVideoId });
      }
    });
  }

  function extractCaptionTracks(p, actualVid) {
    const byKey = new Map();
    const addTrack = (t) => {
      if (!t || !t.languageCode) return;
      const langCode = String(t.languageCode);
      const kind = t.kind ? String(t.kind) : '';
      const key = langCode + '|' + kind;
      if (byKey.has(key)) return;
      const name = String(
        (t.name && t.name.simpleText) ||
        (t.name && Array.isArray(t.name.runs) && t.name.runs.map((r) => r.text).join('')) ||
        t.displayName ||
        langCode
      );
      byKey.set(key, {
        langCode,
        name,
        baseUrl: t.baseUrl ? String(t.baseUrl) : undefined,
        kind: kind || undefined,
        isTranslatable: t.isTranslatable !== false,
      });
    };

    try {
      const pr = p && typeof p.getPlayerResponse === 'function' ? p.getPlayerResponse() : null;
      const list = pr && pr.captions && pr.captions.playerCaptionsTracklistRenderer && pr.captions.playerCaptionsTracklistRenderer.captionTracks;
      if (Array.isArray(list)) list.forEach(addTrack);
    } catch {}

    try {
      const initPr = window.ytInitialPlayerResponse;
      const initVid = initPr && initPr.videoDetails && initPr.videoDetails.videoId;
      if (initPr && (!actualVid || !initVid || initVid === actualVid)) {
        const list = initPr.captions && initPr.captions.playerCaptionsTracklistRenderer && initPr.captions.playerCaptionsTracklistRenderer.captionTracks;
        if (Array.isArray(list)) list.forEach(addTrack);
      }
    } catch {}

    try {
      const list = p && typeof p.getOption === 'function' ? p.getOption('captions', 'tracklist') : null;
      if (Array.isArray(list)) list.forEach(addTrack);
    } catch {}

    return Array.from(byKey.values());
  }

  function waitAndStart(vid) {
    let tries = 0;
    const poll = () => {
      if (state.activeVideoId !== vid) return;
      const p = getPlayer();
      const v = getVideo();
      if (p && v) {
        attachVideoEndHook(v);
        if (state.pendingStartSec > 2) {
          seekTo(state.pendingStartSec);
          state.pendingStartSec = 0;
        }
        if (state.desiredPlaying) {
          ensurePlay();
          window.setTimeout(() => {
            const v2 = getVideo();
            if (state.activeVideoId === vid && state.desiredPlaying && v2 && v2.paused) ensurePlay();
          }, 600);
        }
        void syncAudioGraph();
        return;
      }
      tries += 1;
      if (tries < 40) window.setTimeout(poll, 150);
    };
    poll();
  }

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable)) return;
    const k = e.key.toLowerCase();
    if (e.code === 'Space' || k === 'k') {
      e.preventDefault();
      togglePlayPause();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      seekBy(-5);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      seekBy(5);
    } else if (k === 'j') {
      e.preventDefault();
      seekBy(-10);
    } else if (k === 'l') {
      e.preventDefault();
      seekBy(10);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setVolumeWithEvent(state.volume + 5);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setVolumeWithEvent(state.volume - 5);
    } else if (k === 'm') {
      e.preventDefault();
      setVolumeWithEvent(state.volume === 0 ? 75 : 0);
    } else if (k === 'f') {
      e.preventDefault();
      post('toggle-fullscreen', {});
    } else if (e.key === 'Escape' && state.isFullscreen) {
      e.preventDefault();
      post('exit-fullscreen', {});
    } else if (k === 'c') {
      e.preventDefault();
      post('cc-toggle', {});
    } else if (/^[0-9]$/.test(e.key)) {
      const dur = getDuration();
      if (dur > 0) {
        e.preventDefault();
        seekTo((Number(e.key) / 10) * dur);
        showOsd((Number(e.key) * 10) + '%', 700);
      }
    }
  });

  window.__sonoraYtVideo = {
    load(videoId, opts) {
      const o = opts || {};
      state.activeVideoId = String(videoId || '');
      state.endReportedFor = '';
      state.desiredPlaying = true;
      state.pendingStartSec = Math.max(0, Number(o.startSec) || 0);
      state.silentChunkStreak = 0;
      state.silentReportedFor = '';
      state.customCues = [];
      state.sponsorSegments = [];
      state.chapters = [];
      state.inFastSilence = false;
      state.silenceSinceMs = 0;
      lastRenderedChaptersSig = '';
      lastRenderedSubKey = '';
      if (typeof o.volume === 'number') state.volume = o.volume;
      if (o.quality) state.quality = o.quality;
      if (typeof o.playbackRate === 'number') state.playbackRate = o.playbackRate;

      const onWatch = location.pathname.startsWith('/watch');
      const p = getPlayer();
      const v = getVideo();
      if (!onWatch || !p || typeof p.loadVideoById !== 'function' || !v) {
        post('need-navigate', { videoId: state.activeVideoId, startSec: Math.round(state.pendingStartSec) });
        return { ok: true, navigating: true };
      }
      try {
        const cfg = { videoId: state.activeVideoId };
        if (state.pendingStartSec > 2) cfg.startSeconds = Math.floor(state.pendingStartSec);
        state.pendingStartSec = 0;
        p.loadVideoById(cfg);
        attachVideoEndHook(v);
        ensurePlay();
        void syncAudioGraph();
        return { ok: true, navigating: false };
      } catch {
        post('need-navigate', { videoId: state.activeVideoId, startSec: Math.round(state.pendingStartSec) });
        return { ok: true, navigating: true };
      }
    },
    syncAfterNav(opts) {
      const o = opts || {};
      state.activeVideoId = o.videoId || state.activeVideoId;
      state.desiredPlaying = Boolean(o.desiredPlaying);
      if (typeof o.startSec === 'number' && o.startSec > 2) state.pendingStartSec = o.startSec;
      if (typeof o.volume === 'number') state.volume = o.volume;
      if (o.quality) state.quality = o.quality;
      if (typeof o.playbackRate === 'number') state.playbackRate = o.playbackRate;
      if (o.eq) state.eq = o.eq;
      if (typeof o.normalization === 'boolean') state.normalization = o.normalization;
      state.endReportedFor = '';
      state.sponsorSegments = [];
      state.chapters = [];
      state.inFastSilence = false;
      state.silenceSinceMs = 0;
      lastRenderedChaptersSig = '';
      if (state.activeVideoId) waitAndStart(state.activeVideoId);
      return true;
    },
    play() {
      state.desiredPlaying = true;
      ensurePlay();
      void syncAudioGraph();
      revealHud(false);
      return true;
    },
    pause() {
      state.desiredPlaying = false;
      if (state.inFastSilence) {
        state.inFastSilence = false;
        state.silenceSinceMs = 0;
        applyRate();
      }
      try { getPlayer()?.pauseVideo?.(); } catch {}
      try { getVideo()?.pause?.(); } catch {}
      revealHud(true);
      return true;
    },
    seek(sec) {
      seekTo(sec);
      return true;
    },
    setVolume(vol) {
      state.volume = Math.max(0, Math.min(100, Number(vol) || 0));
      applyVolume();
      return true;
    },
    setRate(rate) {
      state.playbackRate = Math.max(0.5, Math.min(2.5, Number(rate) || 1));
      state.inFastSilence = false;
      state.silenceSinceMs = 0;
      applyRate();
      return true;
    },
    setQuality(quality) {
      state.quality = quality || 'auto';
      applyQuality();
      return true;
    },
    setCaptions(enabled, langCode) {
      state.captionsEnabled = Boolean(enabled);
      if (typeof langCode === 'string') state.captionLang = langCode;
      applyCaptions();
      return true;
    },
    setEq(eq) {
      if (eq) state.eq = eq;
      void syncAudioGraph();
      return true;
    },
    setNormalization(enabled) {
      state.normalization = Boolean(enabled);
      void syncAudioGraph();
      return true;
    },
    setSponsorSegments(segments) {
      state.sponsorSegments = Array.isArray(segments) ? segments : [];
      lastRenderedChaptersSig = '';
      return true;
    },
    setPodcastMode(opts) {
      const o = opts || {};
      state.podcastVoiceBoost = Boolean(o.voiceBoost);
      state.podcastSkipSilence = Boolean(o.skipSilence);
      if (!state.podcastSkipSilence && state.inFastSilence) {
        state.inFastSilence = false;
        applyRate();
      }
      void syncAudioGraph();
      return true;
    },
    setFullscreenState(isFs) {
      state.isFullscreen = Boolean(isFs);
      if (lastUiRef) lastUiRef.fsBtn.innerHTML = state.isFullscreen ? ICONS.fsExit : ICONS.fsEnter;
      revealHud();
      return true;
    },
    setAccentColor(hex) {
      state.accentColor = typeof hex === 'string' && hex ? hex : '#FA243C';
      if (lastUiRef) lastUiRef.hud.style.setProperty('--syt-accent', state.accentColor);
      return true;
    },
    setInspectMode(enabled) {
      window.__SONORA_YT_INSPECT_MODE__ = Boolean(enabled);
      if (window.__SONORA_YT_INSPECT_MODE__) {
        teardownWatchOverlay();
      } else {
        injectStealthCss();
        ensureOverlayUi();
      }
      return true;
    },
    setChapters(chapters) {
      state.chapters = Array.isArray(chapters) ? chapters : [];
      lastRenderedChaptersSig = '';
      return true;
    },
    setCustomSubtitles(cues, opts) {
      const o = opts || {};
      state.customCues = Array.isArray(cues) ? cues : [];
      state.customSubsEnabled = Boolean(o.enabled);
      if (o.fontSize) state.customSubsFontSize = o.fontSize;
      if (typeof o.statusText === 'string' && o.statusText && o.statusText !== state.customSubsStatus) {
        state.customSubsStatus = o.statusText;
        showOsd(o.statusText, 1800);
      } else if (!o.statusText) {
        state.customSubsStatus = '';
      }
      if (document.body) {
        document.body.classList.toggle('sonora-custom-subs', state.customSubsEnabled);
      }
      if (lastUiRef) {
        lastUiRef.ccBtn.classList.toggle('cc-on', state.customSubsEnabled || state.captionsEnabled);
      }
      applyCaptions();
      lastRenderedSubKey = '';
      renderSubtitlesAt(getCurrentTime());
      return true;
    },
    setAudioCapture(enabled) {
      state.audioCaptureEnabled = Boolean(enabled);
      if (state.audioCaptureEnabled) {
        state.silentChunkStreak = 0;
        state.silentReportedFor = '';
      }
      void syncAudioGraph();
      return true;
    },
    async fetchCaptionTrackJson(baseUrl, tlang) {
      if (!baseUrl || typeof baseUrl !== 'string') return null;
      try {
        const u = new URL(baseUrl, location.origin);
        const h = u.hostname.toLowerCase();
        const allowed = u.protocol === 'https:' && (
          h === 'youtube.com' || h.endsWith('.youtube.com') || h.endsWith('.googlevideo.com')
        );
        if (!allowed) return null;
        u.searchParams.set('fmt', 'json3');
        if (tlang) u.searchParams.set('tlang', String(tlang));
        const res = await fetch(u.toString(), { credentials: 'include' });
        if (!res.ok) return null;
        return await res.json();
      } catch {
        return null;
      }
    },
  };

  injectStealthCss();
  let obsTimer = 0;
  const obs = new MutationObserver(() => {
    if (obsTimer) return;
    obsTimer = window.setTimeout(() => {
      obsTimer = 0;
      injectStealthCss();
      ensureOverlayUi();
    }, 250);
  });
  const attachObs = () => {
    if (document.documentElement) obs.observe(document.documentElement, { childList: true, subtree: true });
    ensureOverlayUi();
  };
  if (document.documentElement) attachObs();
  else window.addEventListener('DOMContentLoaded', attachObs, { once: true });

  // Telemetry & HUD / Dual Subtitle sync (~10Hz)
  window.setInterval(() => {
    if (!isWatchSurfaceAllowed()) {
      teardownWatchOverlay();
      return;
    }
    const p = getPlayer();
    const v = getVideo();
    if (!p && !v) return;
    attachVideoEndHook(v);
    const ui = ensureOverlayUi();

    const cur = getCurrentTime();
    const dur = getDuration();
    const pState = typeof p?.getPlayerState === 'function' ? p.getPlayerState() : -1;
    const paused = v ? v.paused : (pState === 2 || pState === -1 || pState === 5);
    const buffering = pState === 3;
    const actualVid = (() => {
      try { return p?.getVideoData?.()?.video_id || state.activeVideoId || ''; } catch { return state.activeVideoId || ''; }
    })();
    const quality = (() => {
      try { return p?.getPlaybackQuality?.() || 'auto'; } catch { return 'auto'; }
    })();
    const availableQualities = (() => {
      try {
        const list = p?.getAvailableQualityLevels?.();
        return Array.isArray(list) ? list : [];
      } catch { return []; }
    })();
    const captionTracks = extractCaptionTracks(p, actualVid);
    const activeTrack = (() => {
      try {
        const t = p?.getOption?.('captions', 'track');
        return t && t.languageCode ? String(t.languageCode) : '';
      } catch { return ''; }
    })();
    const ended = pState === 0 || Boolean(v && v.ended);

    if (ui) {
      ui.playBtn.innerHTML = paused ? ICONS.play : ICONS.pause;
      ui.timeEl.textContent = fmtTime(cur) + ' / ' + fmtTime(dur);
      ui.ccBtn.classList.toggle('cc-on', state.customSubsEnabled || Boolean(activeTrack));
      if (!state.draggingScrub) {
        const ratio = dur > 0 ? Math.max(0, Math.min(1, cur / dur)) : 0;
        ui.scrubFill.style.width = (ratio * 100) + '%';
        ui.scrubThumb.style.left = (ratio * 100) + '%';
      }
      if (v && v.buffered && v.buffered.length > 0 && dur > 0) {
        try {
          const bufEnd = v.buffered.end(v.buffered.length - 1);
          ui.scrubBuf.style.width = Math.min(100, (bufEnd / dur) * 100) + '%';
        } catch {}
      }
      const chSig = dur > 0 ? actualVid + ':' + Math.round(dur) + ':' + state.chapters.length + ':' + state.sponsorSegments.length : '';
      if (chSig !== lastRenderedChaptersSig) {
        lastRenderedChaptersSig = chSig;
        ui.chaptersWrap.innerHTML = '';
        const sbColors = { sponsor: '#22C55E', intro: '#3B82F6', outro: '#6366F1', selfpromo: '#F59E0B', interaction: '#EC4899' };
        if (dur > 0 && state.sponsorSegments.length > 0) {
          for (let j = 0; j < state.sponsorSegments.length; j++) {
            const seg = state.sponsorSegments[j];
            if (!seg || !Number.isFinite(seg.startSec) || !Number.isFinite(seg.endSec) || seg.endSec <= seg.startSec) continue;
            const left = Math.max(0, Math.min(99.5, (seg.startSec / dur) * 100));
            const width = Math.max(0.5, Math.min(100 - left, ((seg.endSec - seg.startSec) / dur) * 100));
            const bar = document.createElement('span');
            bar.style.cssText = 'position:absolute;top:0;bottom:0;border-radius:999px;opacity:0.85;pointer-events:none;left:' + left + '%;width:' + width + '%;background:' + (sbColors[seg.category] || '#22C55E') + ';';
            ui.chaptersWrap.appendChild(bar);
          }
        }
        if (dur > 0 && state.chapters.length > 1) {
          for (let i = 1; i < state.chapters.length; i++) {
            const pct = Math.min(99, Math.max(1, (state.chapters[i].startSec / dur) * 100));
            const tick = document.createElement('span');
            tick.className = 'syt-ch-tick';
            tick.style.left = pct + '%';
            ui.chaptersWrap.appendChild(tick);
          }
        }
      }
      if (state.podcastSkipSilence && !paused && audioCtx && audioCtx.state === 'running' && podcastAnalyser && podcastBuf) {
        podcastAnalyser.getFloatTimeDomainData(podcastBuf);
        let sq = 0;
        for (let k = 0; k < podcastBuf.length; k++) sq += podcastBuf[k] * podcastBuf[k];
        const rms = Math.sqrt(sq / podcastBuf.length);
        const nowMs = Date.now();
        if (rms < 0.008) {
          if (!state.silenceSinceMs) state.silenceSinceMs = nowMs;
          if (!state.inFastSilence && nowMs - state.silenceSinceMs > 550) {
            state.inFastSilence = true;
            const fastRate = Math.max(2.0, Number(state.playbackRate) || 1);
            try { if (p && typeof p.setPlaybackRate === 'function') p.setPlaybackRate(Math.min(2.0, fastRate)); } catch {}
            if (v) v.playbackRate = Math.min(2.0, fastRate);
          }
        } else {
          state.silenceSinceMs = 0;
          if (state.inFastSilence) {
            state.inFastSilence = false;
            applyRate();
          }
        }
      }
      if (paused && document.body && !document.body.classList.contains('sonora-hud-open')) {
        document.body.classList.add('sonora-hud-open');
      }
    }

    renderSubtitlesAt(cur);

    const endVid = actualVid || state.activeVideoId;
    if (ended && endVid && cur > 1 && state.endReportedFor !== endVid) {
      state.endReportedFor = endVid;
      state.desiredPlaying = false;
      if (state.inFastSilence) {
        state.inFastSilence = false;
        state.silenceSinceMs = 0;
        applyRate();
      }
      post('ended', { videoId: endVid });
    }

    post('tick', {
      currentTime: cur,
      duration: dur,
      paused,
      buffering,
      videoId: actualVid,
      quality,
      availableQualities,
      captionsEnabled: state.customSubsEnabled || Boolean(activeTrack),
      captionTracks,
      activeCaptionLang: activeTrack,
      playbackRate: Number(state.playbackRate) || 1,
      ended,
    });
  }, 100);

  post('ready', { url: location.href });
  return true;
})();`;

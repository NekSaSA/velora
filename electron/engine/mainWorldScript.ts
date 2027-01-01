/**
 * Runs inside music.youtube.com Main World (via executeJavaScript) so native
 * #movie_player APIs and Web Audio DSP (10-band EQ, Vocal Reduction, Spatial
 * Audio, Normalization, Live Visualizer, Playback Speed, Audio Output Device)
 * all operate smoothly with zero silent-mute edge cases.
 */
export const MAIN_WORLD_ENGINE_SCRIPT = String.raw`(() => {
  if (window.__SONORA_ENGINE_BOOTED__) {
    return true;
  }
  window.__SONORA_ENGINE_BOOTED__ = true;

  const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const QUALITY_MAP = {
    low: 'tiny',
    medium: 'small',
    high: 'medium',
    hd: 'large',
  };

  const state = {
    activeVideoId: null,
    desiredPlaying: false,
    volume: 80,
    quality: 'high',
    eq: {
      enabled: false,
      preset: 'Flat',
      preampDb: 0,
      bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    },
    normalization: false,
    spatialAudio: false,
    vocalReduction: false,
    playbackRate: 1,
    audioDeviceId: 'default',
    visualizerActive: false,
    endReportedFor: null,
    hadStartedActiveTrack: false,
    loadIssuedAt: 0,
  };

  const connectedVideos = new WeakSet();
  const hookedVideos = new WeakSet();
  const hookedPlayers = new WeakSet();

  let audioCtx = null;
  let graphBuilt = false;
  let preampNode = null;
  let eqFilters = [];
  // Vocal reduction mid-side crossfade
  let vocalDryGain = null;
  let vocalWetGain = null;
  // Spatial audio room convolver crossfade
  let spatialDryGain = null;
  let spatialWetGain = null;
  let compressorNode = null;
  let analyserNode = null;
  let vizData = null;

  function post(type, payload) {
    window.postMessage({ source: 'sonora-engine-main', type, payload }, '*');
    try {
      if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function') {
        window.chrome.webview.postMessage(JSON.stringify({ source: 'ytm-engine', event: type, payload }));
      }
    } catch {}
  }

  function injectStealthCss() {
    if (!location.hostname.includes('music.youtube.com')) return;
    const id = 'sonora-engine-css';
    if (window.__SONORA_YTM_INSPECT_MODE__) {
      const existing = document.getElementById(id);
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      return;
    }
    if (document.getElementById(id)) return;
    const parent = document.head || document.documentElement;
    if (!parent) return;
    const style = document.createElement('style');
    style.id = id;
    style.textContent =
      'html, body { margin:0!important; padding:0!important; overflow:hidden!important; background:#000!important; width:100vw!important; height:100vh!important; }' +
      'ytmusic-nav-bar, ytmusic-guide-renderer, ytmusic-player-bar, ytmusic-popup-container, #guide, #guide-wrapper, #nav-bar-background, #mini-guide-background, #side-panel, #browse-page, #search-page, #player-bar-background, .ytp-chrome-top, .ytp-chrome-bottom, .ytp-gradient-top, .ytp-gradient-bottom, .ytp-pause-overlay, .ytp-watermark, tp-yt-paper-toast, ytmusic-mealbar-promo-renderer { display:none!important; opacity:0!important; pointer-events:none!important; }' +
      'ytmusic-player-page { position:fixed!important; inset:0!important; margin:0!important; padding:0!important; width:100vw!important; height:100vh!important; background:#000!important; transform:none!important; z-index:99999!important; }' +
      'ytmusic-player-page .content, #main-panel, #player, #song-video, .player-wrapper, #movie_player, .html5-video-container { position:fixed!important; inset:0!important; width:100vw!important; height:100vh!important; max-width:none!important; max-height:none!important; margin:0!important; padding:0!important; background:#000!important; }' +
      '#movie_player video.html5-main-video { width:100vw!important; height:100vh!important; left:0!important; top:0!important; object-fit:cover!important; background:#000!important; }';
    parent.appendChild(style);
  }

  function getMoviePlayer() {
    return document.getElementById('movie_player');
  }

  function getVideoEl() {
    return document.querySelector('#movie_player video.html5-main-video') || document.querySelector('video');
  }

  function buildRoomImpulse(ctx, durationSec) {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * durationSec);
    const buffer = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const decay = Math.pow(1 - i / len, 2.8);
        data[i] = (Math.random() * 2 - 1) * decay * 0.45;
      }
    }
    return buffer;
  }

  function applyAudioGraphParams() {
    if (!audioCtx || !graphBuilt) return;
    const now = audioCtx.currentTime;

    // Preamp + 10-band EQ
    const preampLinear = state.eq.enabled
      ? Math.pow(10, Math.max(-12, Math.min(12, state.eq.preampDb || 0)) / 20)
      : 1;
    preampNode.gain.setTargetAtTime(preampLinear, now, 0.03);
    for (let i = 0; i < 10; i++) {
      const targetGain = state.eq.enabled
        ? Math.max(-12, Math.min(12, (state.eq.bands && state.eq.bands[i]) || 0))
        : 0;
      eqFilters[i].gain.setTargetAtTime(targetGain, now, 0.03);
    }

    // Vocal reduction (mid-side phase cancellation + bass preservation)
    const vr = Boolean(state.vocalReduction);
    vocalDryGain.gain.setTargetAtTime(vr ? 0 : 1, now, 0.05);
    vocalWetGain.gain.setTargetAtTime(vr ? 1.15 : 0, now, 0.05);

    // Spatial audio room convolver blend
    const sp = Boolean(state.spatialAudio);
    spatialDryGain.gain.setTargetAtTime(sp ? 0.88 : 1, now, 0.06);
    spatialWetGain.gain.setTargetAtTime(sp ? 0.28 : 0, now, 0.06);

    // Loudness normalization compressor
    if (state.normalization) {
      compressorNode.threshold.setTargetAtTime(-20, now, 0.05);
      compressorNode.knee.setTargetAtTime(24, now, 0.05);
      compressorNode.ratio.setTargetAtTime(4, now, 0.05);
      compressorNode.attack.setTargetAtTime(0.015, now, 0.05);
      compressorNode.release.setTargetAtTime(0.25, now, 0.05);
    } else {
      compressorNode.threshold.setTargetAtTime(0, now, 0.05);
      compressorNode.ratio.setTargetAtTime(1, now, 0.05);
    }
  }

  async function syncWebAudioGraph() {
    const needsGraph =
      Boolean(state.eq && state.eq.enabled) ||
      Boolean(state.normalization) ||
      Boolean(state.spatialAudio) ||
      Boolean(state.vocalReduction) ||
      Boolean(state.visualizerActive);

    if (!needsGraph) {
      if (audioCtx && audioCtx.state === 'running') {
        applyAudioGraphParams();
      }
      return;
    }

    const video = getVideoEl();
    if (!video) return;

    try {
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        audioCtx = new Ctx();
      }
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      if (audioCtx.state !== 'running') {
        return;
      }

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

        // Vocal reduction bus (dry vs side-channel + 190Hz bass keep)
        const vocalIn = audioCtx.createGain();
        const vocalOut = audioCtx.createGain();
        vocalDryGain = audioCtx.createGain();
        vocalWetGain = audioCtx.createGain();
        vocalDryGain.gain.value = 1;
        vocalWetGain.gain.value = 0;

        vocalIn.connect(vocalDryGain);
        vocalDryGain.connect(vocalOut);

        const splitter = audioCtx.createChannelSplitter(2);
        const invertR = audioCtx.createGain();
        invertR.gain.value = -1;
        const sideSum = audioCtx.createGain();
        sideSum.gain.value = 0.85;
        const bassKeep = audioCtx.createBiquadFilter();
        bassKeep.type = 'lowpass';
        bassKeep.frequency.value = 190;
        const bassGain = audioCtx.createGain();
        bassGain.gain.value = 0.75;

        vocalIn.connect(splitter);
        splitter.connect(sideSum, 0);
        splitter.connect(invertR, 1);
        invertR.connect(sideSum);
        sideSum.connect(vocalWetGain);
        vocalIn.connect(bassKeep);
        bassKeep.connect(bassGain);
        bassGain.connect(vocalWetGain);
        vocalWetGain.connect(vocalOut);

        // Spatial audio bus (dry vs gentle algorithmic room convolver)
        const spatialOut = audioCtx.createGain();
        spatialDryGain = audioCtx.createGain();
        spatialWetGain = audioCtx.createGain();
        spatialDryGain.gain.value = 1;
        spatialWetGain.gain.value = 0;
        const convolver = audioCtx.createConvolver();
        convolver.buffer = buildRoomImpulse(audioCtx, 1.35);

        vocalOut.connect(spatialDryGain);
        spatialDryGain.connect(spatialOut);
        vocalOut.connect(convolver);
        convolver.connect(spatialWetGain);
        spatialWetGain.connect(spatialOut);

        compressorNode = audioCtx.createDynamicsCompressor();
        analyserNode = audioCtx.createAnalyser();
        analyserNode.fftSize = 128;
        analyserNode.smoothingTimeConstant = 0.78;
        vizData = new Uint8Array(analyserNode.frequencyBinCount);

        preampNode.connect(eqFilters[0]);
        for (let i = 0; i < eqFilters.length - 1; i++) {
          eqFilters[i].connect(eqFilters[i + 1]);
        }
        eqFilters[eqFilters.length - 1].connect(vocalIn);
        spatialOut.connect(compressorNode);
        compressorNode.connect(analyserNode);
        analyserNode.connect(audioCtx.destination);
        graphBuilt = true;
      }

      if (!connectedVideos.has(video)) {
        const source = audioCtx.createMediaElementSource(video);
        source.connect(preampNode);
        connectedVideos.add(video);
      }

      applyAudioGraphParams();
    } catch {
      // Never mute native audio if Web Audio graph throws
    }
  }

  function applyQuality(player) {
    if (!player) return;
    const q = QUALITY_MAP[state.quality] || 'medium';
    try {
      if (typeof player.setPlaybackQualityRange === 'function') player.setPlaybackQualityRange(q, q);
      if (typeof player.setPlaybackQuality === 'function') player.setPlaybackQuality(q);
    } catch {}
  }

  function applyPlaybackRate() {
    const rate = Math.max(0.5, Math.min(2, Number(state.playbackRate) || 1));
    const player = getMoviePlayer();
    const video = getVideoEl();
    try { player?.setPlaybackRate?.(rate); } catch {}
    if (video) video.playbackRate = rate;
  }

  function applyAudioDevice() {
    const video = getVideoEl();
    if (!video || typeof video.setSinkId !== 'function') return;
    const id = state.audioDeviceId || 'default';
    video.setSinkId(id === 'default' ? '' : id).catch(() => {});
  }

  function applyVolume() {
    const player = getMoviePlayer();
    const video = getVideoEl();
    const clamped = Math.max(0, Math.min(100, Number(state.volume) || 0));
    try {
      if (player) {
        if (clamped > 0 && typeof player.unMute === 'function') player.unMute();
        if (typeof player.setVolume === 'function') player.setVolume(clamped);
      }
    } catch {}
    if (video) {
      video.muted = clamped === 0;
      video.volume = clamped / 100;
    }
  }

  function ensurePlay() {
    const player = getMoviePlayer();
    const video = getVideoEl();
    applyVolume();
    applyPlaybackRate();
    applyAudioDevice();
    try { player?.playVideo?.(); } catch {}
    if (video) video.play().catch(() => {});
  }

  function triggerTrackEnded(reason) {
    if (!state.activeVideoId || state.endReportedFor === state.activeVideoId) return;
    state.endReportedFor = state.activeVideoId;
    try { getMoviePlayer()?.pauseVideo?.(); } catch {}
    try { getVideoEl()?.pause?.(); } catch {}
    post('ended', { videoId: state.activeVideoId, reason: reason || 'ended' });
  }

  function attachEndGuards(player, video) {
    if (video && !hookedVideos.has(video)) {
      hookedVideos.add(video);
      video.addEventListener('ended', () => triggerTrackEnded('video-ended'));
    }
    if (player && !hookedPlayers.has(player) && typeof player.addEventListener === 'function') {
      hookedPlayers.add(player);
      try {
        player.addEventListener('onStateChange', (s) => {
          if (s === 0) triggerTrackEnded('player-state-0');
        });
      } catch {}
    }
  }

  function waitForPlayerAndStart(targetVideoId, shouldPlay) {
    let tries = 0;
    const poll = () => {
      if (state.activeVideoId !== targetVideoId) return;
      const player = getMoviePlayer();
      const video = getVideoEl();
      if (player && video) {
        attachEndGuards(player, video);
        applyQuality(player);
        applyVolume();
        applyPlaybackRate();
        applyAudioDevice();
        if (shouldPlay) {
          ensurePlay();
          window.setTimeout(() => {
            const v2 = getVideoEl();
            if (state.activeVideoId === targetVideoId && state.desiredPlaying && v2 && v2.paused) {
              ensurePlay();
            }
          }, 600);
        }
        void syncWebAudioGraph();
        return;
      }
      tries += 1;
      if (tries < 40) window.setTimeout(poll, 150);
    };
    poll();
  }

  function handleLoad(cmd) {
    const videoId = cmd.videoId;
    if (!videoId) return;
    state.activeVideoId = videoId;
    state.desiredPlaying = true;
    state.endReportedFor = null;
    state.hadStartedActiveTrack = false;
    state.loadIssuedAt = Date.now();
    if (cmd.quality) state.quality = cmd.quality;
    if (typeof cmd.volume === 'number') state.volume = cmd.volume;

    const player = getMoviePlayer();
    const video = getVideoEl();
    const onWatchPage = location.pathname.startsWith('/watch');
    if (!onWatchPage || !player || typeof player.loadVideoById !== 'function' || !video) {
      post('need-navigate', { videoId });
      return;
    }
    attachEndGuards(player, video);
    try {
      player.loadVideoById({
        videoId,
        suggestedQuality: QUALITY_MAP[state.quality] || 'medium',
      });
    } catch {
      try {
        player.loadVideoById(videoId);
      } catch {
        post('need-navigate', { videoId });
        return;
      }
    }
    applyQuality(player);
    ensurePlay();
    void syncWebAudioGraph();
  }

  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.source !== 'sonora-engine-cmd') return;

    switch (data.type) {
      case 'sync-after-nav':
        state.activeVideoId = data.videoId || null;
        state.desiredPlaying = Boolean(data.desiredPlaying);
        if (typeof data.volume === 'number') state.volume = data.volume;
        if (data.quality) state.quality = data.quality;
        if (data.eq) state.eq = data.eq;
        if (typeof data.normalization === 'boolean') state.normalization = data.normalization;
        if (typeof data.spatialAudio === 'boolean') state.spatialAudio = data.spatialAudio;
        if (typeof data.vocalReduction === 'boolean') state.vocalReduction = data.vocalReduction;
        if (typeof data.playbackRate === 'number') state.playbackRate = data.playbackRate;
        if (typeof data.audioDeviceId === 'string') state.audioDeviceId = data.audioDeviceId;
        state.endReportedFor = null;
        state.hadStartedActiveTrack = false;
        state.loadIssuedAt = Date.now();
        if (state.activeVideoId) {
          waitForPlayerAndStart(state.activeVideoId, state.desiredPlaying);
        } else {
          const v = getVideoEl();
          const p = getMoviePlayer();
          if (v && !v.paused) v.pause();
          try { p?.pauseVideo?.(); } catch {}
        }
        break;

      case 'load':
        handleLoad(data);
        break;
      case 'play':
        state.desiredPlaying = true;
        ensurePlay();
        void syncWebAudioGraph();
        break;
      case 'pause':
        state.desiredPlaying = false;
        try { getMoviePlayer()?.pauseVideo?.(); } catch {}
        try { getVideoEl()?.pause?.(); } catch {}
        break;
      case 'seek': {
        state.endReportedFor = null;
        const sec = Math.max(0, Number(data.seconds) || 0);
        const p = getMoviePlayer();
        const v = getVideoEl();
        if (p && typeof p.seekTo === 'function') p.seekTo(sec, true);
        else if (v) v.currentTime = sec;
        break;
      }
      case 'volume':
        if (typeof data.volume === 'number') {
          state.volume = data.volume;
          applyVolume();
        }
        break;
      case 'quality':
        if (data.quality) {
          state.quality = data.quality;
          applyQuality(getMoviePlayer());
        }
        break;
      case 'eq':
        if (data.eq) {
          state.eq = data.eq;
          void syncWebAudioGraph();
        }
        break;
      case 'normalization':
        state.normalization = Boolean(data.enabled);
        void syncWebAudioGraph();
        break;
      case 'spatial':
        state.spatialAudio = Boolean(data.enabled);
        void syncWebAudioGraph();
        break;
      case 'vocalReduction':
        state.vocalReduction = Boolean(data.enabled);
        void syncWebAudioGraph();
        break;
      case 'rate':
        if (typeof data.rate === 'number') {
          state.playbackRate = data.rate;
          applyPlaybackRate();
        }
        break;
      case 'audioDevice':
        if (typeof data.deviceId === 'string') {
          state.audioDeviceId = data.deviceId;
          applyAudioDevice();
        }
        break;
      case 'visualizer':
        state.visualizerActive = Boolean(data.active);
        if (state.visualizerActive) void syncWebAudioGraph();
        break;
    }
  });

  injectStealthCss();
  const observer = new MutationObserver(() => injectStealthCss());
  const attachObserver = () => {
    if (document.documentElement) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  };
  if (document.documentElement) attachObserver();
  else window.addEventListener('DOMContentLoaded', attachObserver, { once: true });

  window.__SONORA_ENGINE_DEBUG__ = () => ({
    state: {
      activeVideoId: state.activeVideoId,
      desiredPlaying: state.desiredPlaying,
      volume: state.volume,
      eqEnabled: state.eq?.enabled,
      spatialAudio: state.spatialAudio,
      vocalReduction: state.vocalReduction,
      playbackRate: state.playbackRate,
    },
    audioCtxState: audioCtx ? audioCtx.state : 'none',
    playerState: (() => {
      try { return getMoviePlayer()?.getPlayerState?.(); } catch { return null; }
    })(),
  });

  // Live 24-bar audio visualizer emitter (~20Hz only while Fullscreen Stage is open)
  window.setInterval(() => {
    if (!state.visualizerActive || !analyserNode || !vizData || !audioCtx || audioCtx.state !== 'running') {
      return;
    }
    const v = getVideoEl();
    if (!v || v.paused) return;
    analyserNode.getByteFrequencyData(vizData);
    const bars = [];
    const usable = Math.min(vizData.length, 48);
    const step = usable / 24;
    for (let i = 0; i < 24; i++) {
      const idx = Math.min(vizData.length - 1, Math.floor(i * step));
      bars.push(Number((vizData[idx] / 255).toFixed(2)));
    }
    post('viz', bars);
  }, 50);

  // Telemetry & 3-layer track-end protection (~12Hz)
  window.setInterval(() => {
    const player = getMoviePlayer();
    const video = getVideoEl();
    if (!player && !video) return;

    attachEndGuards(player, video);

    const currentTime =
      typeof player?.getCurrentTime === 'function'
        ? player.getCurrentTime()
        : video?.currentTime ?? 0;
    const rawDuration = typeof player?.getDuration === 'function' ? player.getDuration() : 0;
    const duration = rawDuration > 0 ? rawDuration : video?.duration ?? 0;
    const pState = typeof player?.getPlayerState === 'function' ? player.getPlayerState() : -1;
    const paused = video ? video.paused : pState === 2 || pState === -1 || pState === 5;
    const buffering = pState === 3;
    const actualVid = (() => {
      try { return player?.getVideoData?.()?.video_id || ''; } catch { return ''; }
    })();
    const playbackQuality = player?.getPlaybackQuality?.() || '';
    const ended = pState === 0 || Boolean(video?.ended);

    if (state.activeVideoId === null && !state.desiredPlaying && video && !video.paused) {
      video.pause();
      try { player?.pauseVideo?.(); } catch {}
      return;
    }

    if (state.activeVideoId && actualVid === state.activeVideoId && currentTime > 0.5) {
      state.hadStartedActiveTrack = true;
    }

    if (
      state.activeVideoId &&
      state.hadStartedActiveTrack &&
      actualVid &&
      actualVid !== state.activeVideoId &&
      Date.now() - state.loadIssuedAt > 2500
    ) {
      triggerTrackEnded('rogue-advance-intercepted');
      return;
    }

    if (state.activeVideoId && actualVid && actualVid !== state.activeVideoId) {
      return;
    }

    if (
      state.activeVideoId &&
      actualVid === state.activeVideoId &&
      duration > 5 &&
      currentTime >= duration - 0.35 &&
      state.hadStartedActiveTrack
    ) {
      triggerTrackEnded('pre-end');
      return;
    }

    if (ended && state.activeVideoId && currentTime > 1) {
      triggerTrackEnded('ended-flag');
      return;
    }

    if (!state.desiredPlaying && pState === 1 && state.activeVideoId) {
      try { player?.pauseVideo?.(); } catch {}
    }

    post('tick', {
      currentTime: Number.isFinite(currentTime) ? currentTime : 0,
      duration: Number.isFinite(duration) ? duration : 0,
      paused,
      buffering,
      videoId: actualVid || state.activeVideoId || '',
      playbackQuality,
      ended,
    });
  }, 80);

  post('ready', { url: location.href });
  return true;
})();`;

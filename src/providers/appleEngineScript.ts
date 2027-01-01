/**
 * Injected into the https://music.apple.com WebView2 page context.
 * Uses Apple's official MusicKit JS singleton (window.MusicKit.getInstance())
 * with Microsoft Edge WebView2's signed Widevine/PlayReady DRM for real full-length
 * Apple Music playback and native Apple ID + 2FA authentication.
 */
export const APPLE_ENGINE_SCRIPT = String.raw`(() => {
  if (window.__SONORA_APPLE_BOOTED__) {
    return true;
  }
  window.__SONORA_APPLE_BOOTED__ = true;

  let capturedDevToken = '';
  let capturedMediaUserToken = '';
  let activeId = '';
  let activeIsPreview = false;
  let desiredPlaying = false;
  let volume = 0.8;
  let endReportedFor = '';
  let previewAudio = null;
  let hookedMk = null;
  let lastAuthStateKey = '';
  let queueLoadDepth = 0;

  function post(event, payload) {
    try {
      if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function') {
        window.chrome.webview.postMessage(JSON.stringify({ source: 'apple-engine', event, payload }));
      }
    } catch {}
  }

  // Passively capture MusicKit developer token from music.apple.com's own requests
  // so API calls (e.g. charts/lyrics) work even if mk.developerToken is obfuscated.
  try {
    const origFetch = window.fetch.bind(window);
    window.fetch = function(input, init) {
      try {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (url.includes('amp-api.music.apple.com') || url.includes('api.music.apple.com')) {
          const h = (init && init.headers) || (input && input.headers);
          if (h) {
            const getH = (k) => {
              if (typeof h.get === 'function') return h.get(k) || h.get(k.toLowerCase());
              return h[k] || h[k.toLowerCase()];
            };
            const auth = getH('Authorization');
            if (auth && /^Bearer\s+/i.test(auth)) {
              capturedDevToken = auth.replace(/^Bearer\s+/i, '').trim();
            }
            const mut = getH('Media-User-Token') || getH('Music-User-Token');
            if (mut) capturedMediaUserToken = String(mut).trim();
          }
        }
      } catch {}
      return origFetch(input, init);
    };
  } catch {}

  function readTokenFromMeta() {
    if (capturedDevToken) return capturedDevToken;
    try {
      const mk = getMk();
      if (mk && mk.developerToken) {
        capturedDevToken = mk.developerToken;
        return capturedDevToken;
      }
      const meta = document.querySelector('meta[name="desktop-music-app/config/environment"]');
      if (meta && meta.content) {
        const cfg = JSON.parse(decodeURIComponent(meta.content));
        if (cfg && cfg.APP && cfg.APP.developerToken) {
          capturedDevToken = cfg.APP.developerToken;
          return capturedDevToken;
        }
      }
    } catch {}
    try {
      const scripts = Array.from(document.querySelectorAll('script[src]')).map((s) => s.src);
      void scripts;
    } catch {}
    return capturedDevToken || '';
  }

  function getMk() {
    try {
      if (window.MusicKit && typeof window.MusicKit.getInstance === 'function') {
        const inst = window.MusicKit.getInstance();
        if (inst) return inst;
      }
      if (window.MusicKit && Array.isArray(window.MusicKit.instances) && window.MusicKit.instances[0]) {
        return window.MusicKit.instances[0];
      }
    } catch {}
    return null;
  }

  function getPreviewAudio() {
    if (!previewAudio) {
      previewAudio = document.createElement('audio');
      previewAudio.crossOrigin = 'anonymous';
      previewAudio.preload = 'auto';
      previewAudio.volume = volume;
      previewAudio.addEventListener('ended', () => {
        if (activeIsPreview && activeId && endReportedFor !== activeId) {
          endReportedFor = activeId;
          desiredPlaying = false;
          post('ended', { videoId: activeId, reason: 'preview-ended' });
        }
      });
      document.documentElement.appendChild(previewAudio);
    }
    return previewAudio;
  }

  function emitAuthIfChanged() {
    const mk = getMk();
    const signedIn = mk
      ? Boolean(mk.isAuthorized || mk.musicUserToken)
      : Boolean(capturedMediaUserToken);
    const storefront = (mk && (mk.storefrontId || mk.storefrontCountryCode)) || '';
    const key = signedIn + ':' + storefront;
    if (key !== lastAuthStateKey) {
      lastAuthStateKey = key;
      post('authChanged', { signedIn, storefront: String(storefront).toLowerCase() });
    }
  }

  function attachMkListeners(mk) {
    if (!mk || hookedMk === mk) return;
    hookedMk = mk;
    try {
      mk.autoplayEnabled = false;
    } catch {}
    try {
      mk.addEventListener('authorizationStatusDidChange', () => {
        emitAuthIfChanged();
      });
      mk.addEventListener('playbackStateDidChange', () => {
        emitTick();
        if (queueLoadDepth > 0) return;
        const st = mk.playbackState;
        // MusicKit v3 playbackState: 10 = completed, 5 = ended
        if ((st === 10 || st === 5) && activeId && !activeIsPreview && endReportedFor !== activeId) {
          endReportedFor = activeId;
          post('ended', { videoId: activeId, reason: 'mk-state-' + st });
        }
      });
      mk.addEventListener('mediaItemStateDidChange', () => {
        emitTick();
      });
      mk.addEventListener('playbackTimeDidChange', () => {
        emitTick();
      });
    } catch {}
    emitAuthIfChanged();
  }

  function getAuthState() {
    const mk = getMk();
    if (mk) attachMkListeners(mk);
    const signedIn = mk
      ? Boolean(mk.isAuthorized || mk.musicUserToken)
      : Boolean(capturedMediaUserToken);
    const storefront = String((mk && (mk.storefrontId || mk.storefrontCountryCode)) || '').toLowerCase();
    const hasToken = Boolean(readTokenFromMeta());
    emitAuthIfChanged();
    return {
      ready: Boolean(mk) || hasToken,
      hasMusicKit: Boolean(mk),
      hasDevToken: hasToken,
      signedIn,
      storefront,
    };
  }

  async function waitForMusicKit(timeoutMs = 15000) {
    const start = Date.now();
    const minTokenOnlyWait = Math.min(timeoutMs, 10000);
    while (Date.now() - start < timeoutMs) {
      const mk = getMk();
      if (mk) {
        attachMkListeners(mk);
        return getAuthState();
      }
      if (readTokenFromMeta() && Date.now() - start > minTokenOnlyWait) {
        return getAuthState();
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    return getAuthState();
  }

  async function fetchDevTokenFromBundle() {
    if (capturedDevToken) return capturedDevToken;
    const fromMeta = readTokenFromMeta();
    if (fromMeta) return fromMeta;
    try {
      const scripts = Array.from(document.querySelectorAll('script[src]'))
        .map((s) => s.src)
        .filter((u) => u.includes('/assets/index') || u.includes('music.apple.com/assets/'));
      for (const src of scripts.slice(0, 6)) {
        const res = await fetch(src);
        const text = await res.text();
        const m = text.match(/eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCIsImtpZCI6I[^"']{40,}/);
        if (m) {
          capturedDevToken = m[0];
          return capturedDevToken;
        }
      }
    } catch {}
    return '';
  }

  async function apiFetch(path, opts) {
    const options = opts || {};
    const method = (options.method || 'GET').toUpperCase();
    const body = options.body;
    const query = options.query || undefined;
    const mk = getMk();

    // Fast path for GET via official MusicKit passthrough
    if (method === 'GET' && mk && mk.api && typeof mk.api.music === 'function') {
      try {
        const res = await mk.api.music(path, query);
        if (res && typeof res === 'object' && 'data' in res) {
          return res.data;
        }
        return res;
      } catch (err) {
        // Fall through to direct amp-api fetch below
        void err;
      }
    }

    const token = await fetchDevTokenFromBundle();
    if (!token) {
      throw new Error('Apple Music developer token is not ready yet');
    }

    const url = new URL(
      path.startsWith('http') ? path : 'https://amp-api.music.apple.com' + (path.startsWith('/') ? path : '/' + path)
    );
    if (query && typeof query === 'object') {
      Object.entries(query).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
      });
    }

    const headers = {
      Authorization: 'Bearer ' + token,
      Accept: 'application/json',
      Origin: 'https://music.apple.com',
      Referer: 'https://music.apple.com/',
    };
    const userToken = (mk && mk.musicUserToken) || capturedMediaUserToken;
    if (userToken) {
      headers['Media-User-Token'] = userToken;
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(url.toString(), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'include',
    });

    if (res.status === 204) return { ok: true };
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error('Apple API ' + res.status + ': ' + txt.slice(0, 180));
    }
    return await res.json();
  }

  async function stopPreview() {
    if (previewAudio) {
      try {
        previewAudio.pause();
        previewAudio.currentTime = 0;
      } catch {}
    }
  }

  async function loadAndPlay(id, isLibrary, kind, previewUrl, catalogId) {
    activeId = String(id || '');
    const catId = catalogId ? String(catalogId) : '';
    endReportedFor = '';
    desiredPlaying = true;
    const mk = getMk();
    queueLoadDepth++;

    try {
      // If authorized (or live radio station) and MusicKit exists -> play full DRM track via MusicKit v3
      const canFullPlay = Boolean(mk && (mk.isAuthorized || mk.musicUserToken || kind === 'station'));
      if (canFullPlay) {
        activeIsPreview = false;
        await stopPreview();
        try {
          mk.autoplayEnabled = false;
        } catch {}
        try {
          mk.volume = volume;
        } catch {}

        const specs = [];
        if (kind === 'station' || activeId.startsWith('ra.')) {
          specs.push({ station: activeId, startPlaying: true });
          specs.push({ station: activeId });
        } else if (isLibrary || activeId.startsWith('i.')) {
          if (catId) {
            specs.push({ song: catId, startPlaying: true });
            specs.push({ songs: [catId], startPlaying: true });
          }
          specs.push({ song: activeId, startPlaying: true });
          specs.push({ songs: [activeId], startPlaying: true });
          specs.push({ librarySong: activeId, startPlaying: true });
          specs.push({ librarySongs: [activeId], startPlaying: true });
        } else {
          specs.push({ song: activeId, startPlaying: true });
          specs.push({ songs: [activeId], startPlaying: true });
        }

        let lastErr = null;
        for (let i = 0; i < specs.length; i++) {
          try {
            await mk.setQueue(specs[i]);
            if (!mk.isPlaying && mk.playbackState !== 2 && mk.playbackState !== 1 && mk.playbackState !== 8) {
              await mk.play();
            }
            emitTick();
            return { ok: true, mode: 'musickit' };
          } catch (err) {
            lastErr = err;
          }
        }

        // If MusicKit full-play failed on every queue descriptor, fall back to previewUrl if available
        if (!previewUrl) {
          return {
            ok: false,
            error: lastErr ? String((lastErr && lastErr.message) || lastErr) : 'Apple Music playback failed',
          };
        }
      }

      // Anonymous preview fallback when user has not signed in with Apple ID yet
      if (previewUrl) {
        activeIsPreview = true;
        if (mk) {
          try { await mk.pause(); } catch {}
        }
        const audio = getPreviewAudio();
        audio.src = previewUrl;
        audio.volume = volume;
        try {
          await audio.play();
        } catch (err) {
          return {
            ok: false,
            error: err ? String((err && err.message) || err) : 'Preview playback failed',
          };
        }
        emitTick();
        return { ok: true, mode: 'preview' };
      }

      // Last attempt: MusicKit unauthenticated preview
      if (mk) {
        activeIsPreview = false;
        const targetId = catId || activeId;
        try {
          await mk.setQueue({ song: targetId, startPlaying: true });
          if (!mk.isPlaying && mk.playbackState !== 2 && mk.playbackState !== 1 && mk.playbackState !== 8) {
            await mk.play();
          }
          emitTick();
          return { ok: true, mode: 'musickit-preview' };
        } catch (err) {
          return {
            ok: false,
            error: err ? String((err && err.message) || err) : 'Apple Music playback failed',
          };
        }
      }

      return { ok: false, error: 'Apple Music engine is not ready' };
    } finally {
      queueLoadDepth = Math.max(0, queueLoadDepth - 1);
    }
  }

  async function play() {
    desiredPlaying = true;
    if (activeIsPreview && previewAudio) {
      await previewAudio.play();
      emitTick();
      return true;
    }
    const mk = getMk();
    if (mk) {
      await mk.play();
      emitTick();
      return true;
    }
    return false;
  }

  async function pause() {
    desiredPlaying = false;
    if (activeIsPreview && previewAudio) {
      previewAudio.pause();
      emitTick();
      return true;
    }
    const mk = getMk();
    if (mk) {
      await mk.pause();
      emitTick();
      return true;
    }
    return false;
  }

  async function seek(seconds) {
    endReportedFor = '';
    const sec = Math.max(0, Number(seconds) || 0);
    if (activeIsPreview && previewAudio) {
      previewAudio.currentTime = sec;
      emitTick();
      return true;
    }
    const mk = getMk();
    if (mk && typeof mk.seekToTime === 'function') {
      await mk.seekToTime(sec);
      emitTick();
      return true;
    }
    return false;
  }

  function setVolume(vol100) {
    volume = Math.max(0, Math.min(1, (Number(vol100) || 0) / 100));
    if (previewAudio) previewAudio.volume = volume;
    const mk = getMk();
    if (mk) {
      try { mk.volume = volume; } catch {}
    }
    return true;
  }

  function setPlaybackRate(rate) {
    const r = Math.max(0.5, Math.min(2, Number(rate) || 1));
    if (previewAudio) previewAudio.playbackRate = r;
    const mk = getMk();
    if (mk && typeof mk.playbackRate === 'number') {
      try { mk.playbackRate = r; } catch {}
    }
    return true;
  }

  async function authorize() {
    const mk = getMk();
    if (!mk) {
      // Trigger native web player sign-in button if MusicKit singleton isn't exposed yet
      const btn = document.querySelector('button[data-testid="sign-in-button"], .sign-in-button, button[aria-label*="Sign In"], button[aria-label*="Войти"]');
      if (btn) btn.click();
      return getAuthState();
    }
    await mk.authorize();
    emitAuthIfChanged();
    return getAuthState();
  }

  async function unauthorize() {
    const mk = getMk();
    if (mk && typeof mk.unauthorize === 'function') {
      await mk.unauthorize();
    }
    capturedMediaUserToken = '';
    emitAuthIfChanged();
    return getAuthState();
  }

  function emitTick() {
    if (!activeId && !desiredPlaying) return;
    if (activeIsPreview && previewAudio) {
      const dur = Number.isFinite(previewAudio.duration) ? previewAudio.duration : 30;
      const cur = Number.isFinite(previewAudio.currentTime) ? previewAudio.currentTime : 0;
      post('tick', {
        currentTime: cur,
        duration: dur,
        paused: previewAudio.paused,
        buffering: previewAudio.readyState < 3 && !previewAudio.paused,
        videoId: activeId,
        playbackQuality: 'AAC Preview',
        ended: previewAudio.ended,
      });
      return;
    }

    const mk = getMk();
    if (!mk) return;
    const cur = Number(mk.currentPlaybackTime || 0);
    const dur = Number(mk.currentPlaybackDuration || 0);
    // MusicKit v3 states: 2 = playing, 3 = paused, 1 = loading, 8 = waiting
    const st = Number(mk.playbackState || 0);
    const paused = !mk.isPlaying && st !== 1 && st !== 8;
    const buffering = st === 1 || st === 8 || st === 9;
    const ended = st === 10 || st === 5;
    post('tick', {
      currentTime: Number.isFinite(cur) ? cur : 0,
      duration: Number.isFinite(dur) ? dur : 0,
      paused,
      buffering,
      videoId: activeId || (mk.nowPlayingItem && mk.nowPlayingItem.id) || '',
      playbackQuality: mk.isAuthorized ? 'AAC' : 'AAC Preview',
      ended,
    });
  }

  window.__sonoraApple = {
    waitForMusicKit,
    getAuthState,
    authorize,
    unauthorize,
    apiFetch,
    loadAndPlay,
    play,
    pause,
    seek,
    setVolume,
    setPlaybackRate,
    stop: async () => {
      desiredPlaying = false;
      activeId = '';
      await stopPreview();
      const mk = getMk();
      if (mk) {
        try { await mk.stop(); } catch {}
      }
      return true;
    },
  };

  window.setInterval(() => {
    const mk = getMk();
    if (mk && hookedMk !== mk) attachMkListeners(mk);
    emitAuthIfChanged();
    emitTick();
  }, 200);

  post('ready', { url: location.href });
  return true;
})();`;

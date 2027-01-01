import { MAIN_WORLD_ENGINE_SCRIPT } from '../../electron/engine/mainWorldScript';
import { parseBrowserCookies } from '../../electron/services/cookieParser';
import {
  APPLE_CAPABILITIES,
  DEFAULT_CUSTOM,
  DEFAULT_SETTINGS,
  DEFAULT_YT_SUBTITLE_PREFS,
  YTM_CAPABILITIES,
} from '../../electron/services/types';
import type {
  AlbumDetail,
  AlbumSummary,
  AppleStorefront,
  AppSettings,
  ArtistDetail,
  ArtistSummary,
  AuthState,
  EngineTick,
  EqSettings,
  HomeData,
  LikeStatus,
  ListeningStats,
  LyricsResult,
  MiniPlayerSyncPayload,
  MusicProvider,
  PlayEventRecord,
  PlaylistDetail,
  PlaylistSummary,
  RadioStation,
  SearchResults,
  Shelf,
  SmartPlaylistId,
  Track,
  YtChapter,
  YtDualCue,
  YtPersistedState,
  YtSubtitleFontSize,
} from '../../electron/services/types';
import {
  parseAlbumDetail,
  parseArtistDetail,
  parseHistoryTracks,
  parseHomeResponse,
  parseLibraryAlbums,
  parseLibraryArtists,
  parseLibraryPlaylists,
  parseNextQueueResponse,
  parsePlaylistDetail,
  parsePlaylistTracks,
  parseSearchResponse,
  parseSearchSuggestions,
  parseYtmLyricsText,
} from '../../electron/services/ytmParser';
import {
  buildAppleHomeData,
  normalizeAppleAlbumSummary,
  normalizeAppleArtistSummary,
  normalizeApplePlaylistSummary,
  normalizeAppleSong,
  parseAppleAlbumDetail,
  parseAppleArtistDetail,
  parseAppleChartsToShelves,
  parseApplePlaylistDetail,
  parseAppleSearch,
  parseAppleStations,
  resolveStorefront,
} from '../providers/appleMusicParser';
import { APPLE_ENGINE_SCRIPT } from '../providers/appleEngineScript';
import {
  cleanArtistName,
  cleanTrackTitle,
  parseSyncedLrcToKaraoke,
  plainTextToLyricsLines,
} from '../providers/lyricsCore';
import { parseAppleTtmlToKaraoke } from '../providers/ttmlParser';
import { YT_VIDEO_ENGINE_SCRIPT } from '../providers/ytVideoEngineScript';
import {
  parseYtChannel,
  parseYtComments,
  parseYtPlaylists,
  parseYtVideoFeed,
  parseYtWatchDetails,
} from '../providers/ytVideoParser';
import { buildYtWebInnerTubeEval } from '../providers/ytVideoWebBridge';
import { buildYtmAuthCheckEval, buildYtmInnerTubeEval } from '../providers/ytmWebBridge';
import type { SonoraBridge } from '../types/global';

interface StoredStatsData {
  totalPlays: number;
  totalSeconds: number;
  hourlyDistribution: number[];
  tracks: Record<
    string,
    { videoId: string; title: string; artist: string; thumbnail: string; plays: number; seconds: number }
  >;
  artists: Record<
    string,
    { artist: string; plays: number; seconds: number; thumbnail: string }
  >;
  recentPlays: PlayEventRecord[];
}

const EMPTY_STATS: StoredStatsData = {
  totalPlays: 0,
  totalSeconds: 0,
  hourlyDistribution: new Array(24).fill(0),
  tracks: {},
  artists: {},
  recentPlays: [],
};

const CURATED_YTM_RADIO_STATIONS: RadioStation[] = [
  {
    id: 'ytm-focus',
    title: 'Фокус и работа',
    subtitle: 'Спокойный лоу-фай и инструменталы',
    thumbnail: '',
    query: 'lofi instrumental study focus mix',
  },
  {
    id: 'ytm-night',
    title: 'Ночной вайб',
    subtitle: 'Мягкий R&B, эмбиент и неон',
    thumbnail: '',
    query: 'late night chill rnb ambient',
  },
  {
    id: 'ytm-drive',
    title: 'Ночная дорога',
    subtitle: 'Синтвейв, поп-хиты и энергия',
    thumbnail: '',
    query: 'night drive synthwave hits',
  },
  {
    id: 'ytm-workout',
    title: 'Тренировка',
    subtitle: 'Ритм и высокий BPM',
    thumbnail: '',
    query: 'workout energy phonk hip hop',
  },
];

type RpcPending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: number };

export function installWebView2BridgeIfNeeded(): void {
  if (window.sonora) return;
  const wv = window.chrome?.webview;
  if (!wv) return;

  let rpcSeq = 0;
  const pending = new Map<string, RpcPending>();
  const eventListeners = new Map<string, Set<(payload: any) => void>>();

  const emitLocal = (ev: string, payload: any) => {
    const set = eventListeners.get(ev);
    if (!set) return;
    set.forEach((cb) => {
      try {
        cb(payload);
      } catch {
        // ignore listener failure
      }
    });
  };

  const onEvent = (ev: string, cb: (payload: any) => void): (() => void) => {
    if (!eventListeners.has(ev)) eventListeners.set(ev, new Set());
    eventListeners.get(ev)!.add(cb);
    return () => {
      eventListeners.get(ev)?.delete(cb);
    };
  };

  wv.addEventListener('message', (e) => {
    let raw: any;
    try {
      raw = typeof e.data === 'string' ? JSON.parse(e.data) : (e.data as any);
    } catch {
      return;
    }
    if (!raw || typeof raw !== 'object') return;
    if (typeof raw.id === 'string' && pending.has(raw.id)) {
      const entry = pending.get(raw.id)!;
      pending.delete(raw.id);
      window.clearTimeout(entry.timer);
      if (raw.ok) entry.resolve(raw.result);
      else entry.reject(new Error(raw.error || 'WebView2 RPC error'));
      return;
    }
    if (typeof raw.event === 'string') {
      emitLocal(raw.event, raw.payload);
    }
  });

  const rpc = <T = any>(method: string, params: Record<string, any> = {}, timeoutMs = 30000): Promise<T> => {
    return new Promise<T>((resolve, reject) => {
      rpcSeq += 1;
      const id = `r_${rpcSeq}`;
      const timer = window.setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error(`RPC timeout: ${method}`));
        }
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      wv.postMessage(JSON.stringify({ id, method, params }));
    });
  };

  // Native frameless window drag & double-click maximize
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('button, input, a, select, textarea, [role="slider"], .no-drag')) return;
      if (target.closest('.sidebar-drag, .topbar')) {
        void rpc('window:startDrag');
      }
    },
    true
  );

  window.addEventListener('dblclick', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('button, input, a, select, textarea, .no-drag')) return;
    if (target.closest('.sidebar-drag, .topbar')) {
      void rpc('window:toggleMaximize');
    }
  });

  // In-memory caches synced atomically to %APPDATA%\Sonora\
  let settingsCache: AppSettings | null = null;
  let statsCache: StoredStatsData | null = null;
  let lyricsCache: Record<string, { savedAt: number; result: LyricsResult }> | null = null;
  let translationCache: Record<string, { savedAt: number; lines: string[] }> | null = null;

  let appleStorefrontActual = '';
  let appleSignedIn = false;
  let ytmSignedIn = false;
  let ytmAuthChecked = false;
  let ytmAuthExpiredEmitted = false;
  let ytmPendingAuthRefresh = false;
  let ytmEngineBooted = false;
  let appleEngineBooted = false;
  let activeYtmVideoId: string | null = null;
  let activeYtmDesiredPlaying = false;
  let ytVideoBooted = false;
  let activeYtVideoId: string | null = null;
  let activeYtDesiredPlaying = false;
  let activeYtStartSec = 0;
  let activeYtRate = 1;
  let activeYtChapters: YtChapter[] = [];
  let activeYtAccent = '#FA243C';
  let activeYtSubs: { cues: YtDualCue[]; enabled: boolean; fontSize: YtSubtitleFontSize } = {
    cues: [],
    enabled: false,
    fontSize: 'md',
  };

  const ensureYtVideoReady = async () => {
    if (!ytVideoBooted) {
      await rpc('engine:ensureYtVideo', { script: YT_VIDEO_ENGINE_SCRIPT });
      ytVideoBooted = true;
    }
  };

  const ytVideoEval = async <T = any>(code: string, timeoutMs = 20000): Promise<T> => {
    await ensureYtVideoReady();
    const raw = await rpc<string>(
      'engine:ytVideoEval',
      { script: YT_VIDEO_ENGINE_SCRIPT, code, timeoutMs },
      timeoutMs + 4000
    );
    return JSON.parse(raw || 'null') as T;
  };

  const ytVideoInnerTube = async (endpoint: string, body: Record<string, unknown>) => {
    await ensureYtVideoReady();
    const expr = buildYtWebInnerTubeEval(endpoint, body);
    const raw = await rpc<string>(
      'engine:ytVideoEval',
      { script: YT_VIDEO_ENGINE_SCRIPT, code: expr, timeoutMs: 22000 },
      26000
    );
    return JSON.parse(raw || '{}');
  };

  const syncYtVideoAfterNav = async () => {
    if (!ytVideoBooted || !activeYtVideoId) return;
    const s = getSettingsSync();
    const opts = {
      videoId: activeYtVideoId,
      desiredPlaying: activeYtDesiredPlaying,
      startSec: activeYtStartSec,
      volume: s.muted ? 0 : s.volume,
      playbackRate: activeYtRate || 1,
      eq: s.eq,
      normalization: s.normalization,
    };
    const sentStartSec = activeYtStartSec;
    try {
      await ytVideoEval(
        `(() => { const e = window.__sonoraYtVideo; if (!e) return false; e.syncAfterNav(${JSON.stringify(opts)}); e.setAccentColor(${JSON.stringify(activeYtAccent)}); if (${JSON.stringify(activeYtChapters)}.length) e.setChapters(${JSON.stringify(activeYtChapters)}); if (${activeYtSubs.enabled}) e.setCustomSubtitles(${JSON.stringify(activeYtSubs.cues)}, { enabled: true, fontSize: ${JSON.stringify(activeYtSubs.fontSize)} }); return true; })()`,
        10000
      );
      if (activeYtStartSec === sentStartSec) activeYtStartSec = 0;
    } catch {
      // ignore if navigating again
    }
  };

  onEvent('ytvideo:ready', () => {
    if (activeYtVideoId) void syncYtVideoAfterNav();
  });

  onEvent('ytvideo:navigated', () => {
    if (activeYtVideoId) void syncYtVideoAfterNav();
  });

  // Map trackId -> metadata for Apple playback (catalogId + isLibrary + previewUrl)
  const appleTrackMeta = new Map<string, { catalogId?: string; isLibrary?: boolean; previewUrl?: string }>();
  const registerAppleTracks = (tracks: Track[]) => {
    tracks.forEach((t) => {
      appleTrackMeta.set(t.videoId, {
        catalogId: t.catalogId,
        isLibrary: t.isLibrary,
        previewUrl: t.previewUrl,
      });
    });
  };

  const getSettingsSync = (): AppSettings => settingsCache || DEFAULT_SETTINGS;
  const getProvider = (): MusicProvider => getSettingsSync().provider || 'apple';
  const getStorefront = (): string =>
    resolveStorefront(getSettingsSync().appleStorefront, appleStorefrontActual);

  const readJson = async <T>(file: string, fallback: T): Promise<T> => {
    try {
      const raw = await rpc<string>('storage:read', { file, fallback: JSON.stringify(fallback) });
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  };

  const writeJson = async (file: string, value: unknown): Promise<void> => {
    await rpc('storage:write', { file, json: JSON.stringify(value) });
  };

  const loadSettings = async (): Promise<AppSettings> => {
    if (settingsCache) return settingsCache;
    const saved = await readJson<Partial<AppSettings>>('settings.json', {});
    settingsCache = {
      ...DEFAULT_SETTINGS,
      ...saved,
      provider: saved.provider === 'ytm' ? 'ytm' : 'apple',
      onboardingDone: Boolean(saved.onboardingDone),
      appleStorefront: saved.appleStorefront || 'de',
      lyricOffsets: { ...(saved.lyricOffsets ?? {}) },
      custom: { ...DEFAULT_CUSTOM, ...(saved.custom ?? {}) },
      eq: {
        ...DEFAULT_SETTINGS.eq,
        ...(saved.eq ?? {}),
        bands:
          Array.isArray(saved.eq?.bands) && saved.eq!.bands.length === 10
            ? saved.eq!.bands
            : [...DEFAULT_SETTINGS.eq.bands],
      },
    };
    return settingsCache;
  };

  let settingsSaveChain: Promise<void> = Promise.resolve();

  const saveSettings = async (partial: Partial<AppSettings>): Promise<AppSettings> => {
    const cur = await loadSettings();
    const next: AppSettings = {
      ...cur,
      ...partial,
      custom: partial.custom
        ? { ...(cur.custom ?? DEFAULT_CUSTOM), ...partial.custom }
        : cur.custom ?? DEFAULT_CUSTOM,
      eq: partial.eq ? { ...cur.eq, ...partial.eq } : cur.eq,
      lyricOffsets: partial.lyricOffsets !== undefined ? partial.lyricOffsets : cur.lyricOffsets,
    };
    settingsCache = next;
    if (partial.volume !== undefined || partial.muted !== undefined) {
      const targetVol = next.muted ? 0 : next.volume;
      void bridge.player.setVolume(targetVol);
      if (ytVideoBooted) void bridge.youtube?.setVolume(targetVol);
    }
    if (partial.audioQuality !== undefined) {
      void bridge.player.setQuality(next.audioQuality);
    }
    if (partial.eq !== undefined) {
      void bridge.player.setEq(next.eq);
      if (ytVideoBooted) void bridge.youtube?.setEq(next.eq);
    }
    if (partial.normalization !== undefined) {
      void bridge.player.setNormalization(next.normalization);
      if (ytVideoBooted) void bridge.youtube?.setNormalization(next.normalization);
    }
    if (partial.spatialAudio !== undefined) {
      void bridge.player.setSpatial(next.spatialAudio);
    }
    if (partial.vocalReduction !== undefined) {
      void bridge.player.setVocalReduction(next.vocalReduction);
    }
    if (partial.playbackRate !== undefined) {
      void bridge.player.setRate(next.playbackRate);
    }
    if (partial.audioDeviceId !== undefined) {
      void bridge.player.setAudioDevice(next.audioDeviceId);
    }
    if (partial.discordRpc === false) {
      bridge.discord.update({ enabled: false });
    }
    if (partial.windowMaterial !== undefined) {
      void rpc('window:setMaterial', { material: next.windowMaterial });
    }
    const snapshot = next;
    settingsSaveChain = settingsSaveChain
      .then(() => writeJson('settings.json', snapshot))
      .catch(() => {});
    await settingsSaveChain;
    return next;
  };

  const loadStatsRaw = async (): Promise<StoredStatsData> => {
    if (statsCache) return statsCache;
    const s = await readJson<Partial<StoredStatsData>>('stats.json', EMPTY_STATS);
    statsCache = {
      totalPlays: s.totalPlays || 0,
      totalSeconds: s.totalSeconds || 0,
      hourlyDistribution:
        Array.isArray(s.hourlyDistribution) && s.hourlyDistribution.length === 24
          ? s.hourlyDistribution
          : new Array(24).fill(0),
      tracks: s.tracks || {},
      artists: s.artists || {},
      recentPlays: Array.isArray(s.recentPlays) ? s.recentPlays : [],
    };
    return statsCache;
  };

  const formatListeningStats = (raw: StoredStatsData): ListeningStats => {
    const topTracks = Object.values(raw.tracks)
      .sort((a, b) => b.seconds - a.seconds || b.plays - a.plays)
      .slice(0, 30);
    const topArtists = Object.values(raw.artists)
      .sort((a, b) => b.seconds - a.seconds || b.plays - a.plays)
      .slice(0, 20);
    return {
      totalPlays: raw.totalPlays,
      totalSeconds: Math.round(raw.totalSeconds),
      uniqueArtists: Object.keys(raw.artists).length,
      topTracks,
      topArtists,
      hourlyDistribution: raw.hourlyDistribution,
      recentPlays: raw.recentPlays.slice(0, 50),
    };
  };

  const ensureAppleReady = async (reload = false) => {
    if (!appleEngineBooted || reload) {
      await rpc('engine:ensureApple', {
        script: APPLE_ENGINE_SCRIPT,
        storefront: getStorefront(),
        reload,
      });
      appleEngineBooted = true;
    }
    // Wait until MusicKit or developer token is ready
    try {
      const raw = await rpc<string>(
        'engine:appleEval',
        {
          script: APPLE_ENGINE_SCRIPT,
          code: `window.__sonoraApple ? window.__sonoraApple.waitForMusicKit(14000) : { ready: false }`,
          timeoutMs: 18000,
        },
        20000
      );
      const st = JSON.parse(raw || '{}');
      if (st.storefront) appleStorefrontActual = String(st.storefront);
      appleSignedIn = Boolean(st.signedIn);
      return st;
    } catch {
      return { ready: false, signedIn: false };
    }
  };

  const appleApi = async (path: string, opts?: { method?: string; query?: Record<string, any>; body?: any }) => {
    await ensureAppleReady(false);
    const code = `window.__sonoraApple.apiFetch(${JSON.stringify(path)}, ${JSON.stringify(opts || {})})`;
    const raw = await rpc<string>('engine:appleEval', { script: APPLE_ENGINE_SCRIPT, code, timeoutMs: 20000 }, 24000);
    return JSON.parse(raw || 'null');
  };

  const appleApiWithInclude = async (
    path: string,
    query: Record<string, any>,
    includeValue = 'artists',
    fallbackInclude?: string
  ) => {
    try {
      const res = await appleApi(path, { query: { ...query, include: includeValue } });
      if (res && !res.errors) return res;
    } catch {
      // Apple endpoint rejected include param — fall back cleanly
    }
    const fallbackQuery = fallbackInclude ? { ...query, include: fallbackInclude } : query;
    return appleApi(path, { query: fallbackQuery });
  };

  const ensureYtmReady = async () => {
    if (!ytmEngineBooted) {
      await rpc('engine:ensureYtm', { script: MAIN_WORLD_ENGINE_SCRIPT });
      ytmEngineBooted = true;
      await new Promise((r) => setTimeout(r, 1200));
    }
  };

  const ytmInnerTube = async (endpoint: string, body: Record<string, unknown>) => {
    await ensureYtmReady();
    const expr = buildYtmInnerTubeEval(endpoint, body);
    const raw = await rpc<string>('engine:ytmEval', { script: MAIN_WORLD_ENGINE_SCRIPT, code: expr, timeoutMs: 20000 }, 24000);
    return JSON.parse(raw || '{}');
  };

  const ytmCmd = async (type: string, extra: Record<string, unknown> = {}) => {
    await ensureYtmReady();
    const msg = JSON.stringify({ source: 'sonora-engine-cmd', type, ...extra });
    await rpc('engine:ytmEval', {
      script: MAIN_WORLD_ENGINE_SCRIPT,
      code: `(() => { window.postMessage(${msg}, '*'); return true; })()`,
      timeoutMs: 8000,
    });
    return true;
  };

  const httpFetchJson = async (url: string, timeoutMs = 8000): Promise<any | null> => {
    try {
      const res = await rpc<{ ok: boolean; status: number; body: string }>('rpc:httpFetch', { url, timeoutMs }, timeoutMs + 3000);
      if (!res?.ok || !res.body) return null;
      return JSON.parse(res.body);
    } catch {
      return null;
    }
  };

  const getCurrentAuthState = (): AuthState => {
    if (getProvider() === 'apple') {
      return {
        signedIn: appleSignedIn,
        accountName: appleSignedIn ? 'Apple Music' : undefined,
      };
    }
    return {
      signedIn: ytmSignedIn,
      accountName: ytmSignedIn ? 'YouTube Music' : undefined,
    };
  };

  // Forward Apple auth status updates pushed from C# host
  onEvent('apple:authChanged', (payload: { signedIn?: boolean; storefront?: string }) => {
    const nextSigned = Boolean(payload?.signedIn);
    if (payload?.storefront) appleStorefrontActual = String(payload.storefront);
    const changed = nextSigned !== appleSignedIn;
    appleSignedIn = nextSigned;
    if (changed && getProvider() === 'apple') {
      emitLocal('auth:changed', getCurrentAuthState());
    }
  });

  onEvent('apple:navigated', async () => {
    if (!appleEngineBooted) return;
    const prev = appleSignedIn;
    await ensureAppleReady(false).catch(() => {});
    if (appleSignedIn !== prev && getProvider() === 'apple') {
      emitLocal('auth:changed', getCurrentAuthState());
    }
  });

  onEvent('apple:loginClosed', async () => {
    if (!appleEngineBooted) return;
    const prev = appleSignedIn;
    await ensureAppleReady(false).catch(() => {});
    if (appleSignedIn !== prev && getProvider() === 'apple') {
      emitLocal('auth:changed', getCurrentAuthState());
    }
  });

  const syncYtmAfterNav = async () => {
    if (getProvider() !== 'ytm' || !ytmEngineBooted) return;
    const s = getSettingsSync();
    try {
      await ytmCmd('sync-after-nav', {
        videoId: activeYtmVideoId,
        desiredPlaying: activeYtmDesiredPlaying,
        volume: s.muted ? 0 : s.volume,
        quality: s.audioQuality,
        eq: s.eq,
        normalization: s.normalization,
        spatialAudio: s.spatialAudio,
        vocalReduction: s.vocalReduction,
        playbackRate: s.playbackRate,
        audioDeviceId: s.audioDeviceId,
      });
    } catch {
      // ignore if navigating again
    }
  };

  onEvent('ytm:ready', () => {
    if (getProvider() === 'ytm' && activeYtmVideoId) {
      void syncYtmAfterNav();
    }
  });

  const refreshYtmAuth = async (force = false): Promise<boolean> => {
    if (!force && ytmAuthChecked && !ytmPendingAuthRefresh) return ytmSignedIn;
    await ensureYtmReady();
    try {
      const raw = await rpc<string>('engine:ytmEval', {
        script: MAIN_WORLD_ENGINE_SCRIPT,
        code: buildYtmAuthCheckEval(),
      });
      const st = JSON.parse(raw || '{}') as {
        signedIn?: boolean;
        expired?: boolean;
        onOrigin?: boolean;
        hasYtcfg?: boolean;
        hasCookie?: boolean;
      };
      // If _ytmView is currently on consent/login/about:blank, defer check until ytm:navigated
      if (st.onOrigin === false) {
        ytmPendingAuthRefresh = true;
        return ytmSignedIn;
      }
      const nextSigned = Boolean(st.signedIn);
      const changed = nextSigned !== ytmSignedIn;
      ytmSignedIn = nextSigned;
      ytmAuthChecked = true;
      ytmPendingAuthRefresh = false;
      if (nextSigned) {
        ytmAuthExpiredEmitted = false;
      }
      if (st.expired && !ytmAuthExpiredEmitted) {
        ytmAuthExpiredEmitted = true;
        void rpc('auth:clearYtmVault').catch(() => {});
        emitLocal('auth:expired', true);
      }
      if (changed && getProvider() === 'ytm') {
        emitLocal('auth:changed', getCurrentAuthState());
      }
    } catch {
      // ignore transient eval failures
    }
    return ytmSignedIn;
  };

  onEvent('ytm:navigated', async () => {
    if (getProvider() === 'ytm' && activeYtmVideoId) {
      void syncYtmAfterNav();
    }
    await refreshYtmAuth(true);
  });

  onEvent('ytm:windowClosed', async (payload?: { autoClosed?: boolean }) => {
    if (payload?.autoClosed) {
      window.setTimeout(() => {
        void refreshYtmAuth(true);
      }, 600);
      return;
    }
    await refreshYtmAuth(true);
  });

  onEvent('ytvideo:windowClosed', async (payload?: { autoClosed?: boolean; reloadedYtm?: boolean }) => {
    if (payload?.reloadedYtm) {
      // _ytmView is reloading music.youtube.com; wait for ytm:navigated instead of reading stale ytcfg
      ytmAuthChecked = false;
      ytmAuthExpiredEmitted = false;
      ytmPendingAuthRefresh = true;
      return;
    }
    if (payload?.autoClosed && ytmEngineBooted) {
      // ytmView is also being reloaded by MainForm when _ytVideoConsentForm auto-closes
      ytmAuthChecked = false;
      ytmAuthExpiredEmitted = false;
      ytmPendingAuthRefresh = true;
      return;
    }
    await refreshYtmAuth(true);
  });

  onEvent('mini:modeChanged', (mode: string) => {
    if (mode === 'artwork' || mode === 'compact') {
      void saveSettings({ miniPlayerMode: mode });
    }
  });

  // --- Shared lyrics cache helpers ---
  const loadLyricsCache = async () => {
    if (!lyricsCache) lyricsCache = await readJson('lyrics-cache.json', {});
    return lyricsCache!;
  };
  const loadTranslationCache = async () => {
    if (!translationCache) translationCache = await readJson('lyrics-translations.json', {});
    return translationCache!;
  };

  const fetchLrclibLyrics = async (
    title: string,
    artist: string,
    durationSec: number
  ): Promise<LyricsResult | null> => {
    const cleanTitle = cleanTrackTitle(title);
    const cleanArtist = cleanArtistName(artist);
    const dur = Math.round(durationSec || 0);
    const exactQs = new URLSearchParams({ track_name: cleanTitle, artist_name: cleanArtist });
    if (dur > 0) exactQs.set('duration', String(dur));
    let hit = await httpFetchJson(`https://lrclib.net/api/get?${exactQs}`);
    if (!hit?.syncedLyrics) {
      const q = new URLSearchParams({ q: `${cleanArtist} ${cleanTitle}`.trim() });
      const list = await httpFetchJson(`https://lrclib.net/api/search?${q}`);
      if (Array.isArray(list) && list.length > 0) {
        const scored = list
          .map((item: any) => {
            let score = 0;
            if (item.syncedLyrics) score += 50;
            if (item.plainLyrics) score += 10;
            if (dur > 0 && typeof item.duration === 'number') {
              const diff = Math.abs(item.duration - dur);
              if (diff <= 3) score += 30;
              else if (diff <= 10) score += 15;
            }
            if (item.trackName && String(item.trackName).toLowerCase().includes(cleanTitle.toLowerCase())) {
              score += 15;
            }
            return { item, score };
          })
          .sort((a: any, b: any) => b.score - a.score);
        if (!hit || (scored[0]?.item?.syncedLyrics && !hit.syncedLyrics)) {
          hit = scored[0]?.item ?? hit;
        }
      }
    }
    if (!hit && cleanTitle.length >= 2) {
      const tq = new URLSearchParams({ track_name: cleanTitle });
      const byTitle = await httpFetchJson(`https://lrclib.net/api/search?${tq}`);
      if (Array.isArray(byTitle) && byTitle.length > 0) {
        const artistLower = cleanArtist.toLowerCase();
        const scoredTitle = byTitle
          .map((item: any) => {
            let score = 0;
            if (item.syncedLyrics) score += 50;
            else if (item.plainLyrics) score += 10;
            const itemArtist = String(item.artistName || '').toLowerCase();
            if (artistLower && itemArtist && (itemArtist.includes(artistLower) || artistLower.includes(itemArtist))) {
              score += 40;
            }
            if (dur > 0 && typeof item.duration === 'number') {
              const diff = Math.abs(item.duration - dur);
              if (diff <= 3) score += 30;
              else if (diff <= 5) score += 20;
              else if (diff <= 10) score += 10;
            }
            return { item, score };
          })
          .filter((x: any) => x.score >= 40)
          .sort((a: any, b: any) => b.score - a.score);
        if (scoredTitle.length > 0) {
          hit = scoredTitle[0].item;
        }
      }
    }
    if (hit?.syncedLyrics) {
      const lines = parseSyncedLrcToKaraoke(hit.syncedLyrics, dur);
      if (lines.length > 0) {
        return {
          source: 'lrclib',
          synced: true,
          hasWordTimings: /<\d{1,2}:\d{2}(?:\.\d{1,3})?>/.test(hit.syncedLyrics),
          lines,
          plainText: hit.plainLyrics || lines.filter((l) => l.text).map((l) => l.text).join('\n'),
        };
      }
    }
    if (hit?.plainLyrics) {
      return {
        source: 'lrclib',
        synced: false,
        hasWordTimings: false,
        lines: plainTextToLyricsLines(hit.plainLyrics),
        plainText: hit.plainLyrics,
      };
    }
    return null;
  };

  // Preload settings eagerly
  void loadSettings().then((s) => {
    if (s.windowMaterial && s.windowMaterial !== 'none') {
      void rpc('window:setMaterial', { material: s.windowMaterial });
    }
  });

  const bridge: SonoraBridge = {
    runtime: 'webview2',
    provider: {
      get: () => getProvider(),
      set: async (nextProvider: MusicProvider) => {
        const prev = getProvider();
        if (prev === nextProvider) return;
        // Stop audio from the outgoing engine cleanly
        try {
          if (prev === 'apple' && appleEngineBooted) {
            await rpc('engine:appleEval', { script: APPLE_ENGINE_SCRIPT, code: `window.__sonoraApple && window.__sonoraApple.stop()` });
          } else if (prev === 'ytm' && ytmEngineBooted) {
            activeYtmVideoId = null;
            activeYtmDesiredPlaying = false;
            await ytmCmd('pause');
          }
        } catch {
          // ignore
        }
        await saveSettings({ provider: nextProvider });
        if (nextProvider === 'apple') {
          await ensureAppleReady(false);
        } else {
          await ensureYtmReady();
          await refreshYtmAuth(true);
        }
        emitLocal('auth:changed', getCurrentAuthState());
      },
      getCapabilities: () => (getProvider() === 'apple' ? APPLE_CAPABILITIES : YTM_CAPABILITIES),
      setStorefront: async (sf: AppleStorefront) => {
        await saveSettings({ appleStorefront: sf });
        if (getProvider() === 'apple') {
          await ensureAppleReady(true);
        }
      },
      openAppleLogin: async () => {
        await rpc('auth:openAppleLogin', {
          script: APPLE_ENGINE_SCRIPT,
          storefront: getStorefront(),
        });
        appleEngineBooted = true;
        return true;
      },
      openYtmWindow: async () => {
        await rpc('auth:openYtmWindow', { script: MAIN_WORLD_ENGINE_SCRIPT });
        ytmEngineBooted = true;
        return true;
      },
      getRadioStations: async () => {
        if (getProvider() === 'ytm') return CURATED_YTM_RADIO_STATIONS;
        const sf = getStorefront();
        const attempts: Array<{ path: string; query: Record<string, any> }> = [
          { path: `/v1/catalog/${sf}/stations`, query: { 'filter[featured]': 'apple-music-live-radio', l: 'ru-RU' } },
          { path: `/v1/catalog/${sf}/stations`, query: { ids: 'ra.978194965,ra.1498155548,ra.1498157166', l: 'ru-RU' } },
          { path: `/v1/catalog/${sf}/search`, query: { term: 'hits', types: 'stations', limit: 16, l: 'ru-RU' } },
        ];
        for (const a of attempts) {
          try {
            const data = await appleApi(a.path, { query: a.query });
            const parsed = parseAppleStations(data);
            if (parsed.length > 0) return parsed;
          } catch {
            // try next endpoint
          }
        }
        // Graceful fallback: curated radio mixes (Apple Music charts/search radio streams)
        return CURATED_YTM_RADIO_STATIONS;
      },
      playRadioStation: async (station: RadioStation) => {
        if (getProvider() === 'apple') {
          await ensureAppleReady(false);
          const raw = await rpc<string>('engine:appleEval', {
            script: APPLE_ENGINE_SCRIPT,
            code: `window.__sonoraApple.loadAndPlay(${JSON.stringify(station.id)}, false, 'station', '')`,
          });
          const res = JSON.parse(raw || '{}');
          return Boolean(res?.ok);
        }
        return false;
      },
    },

    auth: {
      getState: async () => {
        await loadSettings();
        if (getProvider() === 'apple') {
          await ensureAppleReady(false);
        } else {
          await refreshYtmAuth(true);
        }
        return getCurrentAuthState();
      },
      openExternalYtm: async () => {
        await rpc('shell:openExternal', { url: 'https://music.youtube.com' });
        return true;
      },
      openYtmLogin: async () => {
        await rpc('auth:openYtmLogin', { script: MAIN_WORLD_ENGINE_SCRIPT });
        ytmEngineBooted = true;
        ytmPendingAuthRefresh = true;
        return true;
      },
      importCookies: async (rawInput: string) => {
        const parsed = parseBrowserCookies(rawInput);
        const entries = Object.entries(parsed.cookies);
        if (entries.length === 0) {
          if (/fetch\s*\(/.test(rawInput) && /credentials["']?\s*:\s*["']include["']/.test(rawInput)) {
            return {
              ok: false,
              error: 'Обычный «Копировать как fetch» не содержит cookies. Выберите «Копировать как cURL (bash)» или «Копировать как cURL (cmd)».',
            };
          }
          return { ok: false, error: 'Cookies не найдены во вставленном тексте' };
        }
        if (!parsed.hasAuth) {
          return {
            ok: false,
            error: 'Вставлен запрос без авторизации (не найден SAPISID). Убедитесь, что вы вошли на music.youtube.com и скопировали запрос через «Копировать как cURL (bash)».',
          };
        }
        const cookieList = entries.map(([name, value]) => ({
          name,
          value,
          domain: name.startsWith('__Host-') ? 'music.youtube.com' : '.youtube.com',
        }));
        const res = await rpc<{
          ok: boolean;
          count?: number;
          authCount?: number;
          navCompleted?: boolean;
          needsConsent?: boolean;
          error?: string;
        }>('auth:importYtmCookies', {
          cookies: cookieList,
          script: MAIN_WORLD_ENGINE_SCRIPT,
        });
        if (!res.ok) return { ok: false, error: res.error };
        ytmEngineBooted = true;
        ytmAuthExpiredEmitted = false;
        ytmAuthChecked = false;
        ytmSignedIn = false;

        const needsConsent = Boolean(res.needsConsent);
        const pending = !res.navCompleted || needsConsent;
        if (pending) {
          ytmPendingAuthRefresh = true;
        } else {
          ytmPendingAuthRefresh = false;
          await refreshYtmAuth(true);
        }

        const ytmState: AuthState = {
          signedIn: ytmSignedIn,
          accountName: ytmSignedIn ? 'YouTube Music' : undefined,
        };
        if (getProvider() === 'ytm') {
          emitLocal('auth:changed', ytmState);
        }
        return {
          ok: true,
          count: res.count,
          authCount: res.authCount,
          needsConsent,
          pending,
          state: ytmState,
        };
      },
      signOut: async () => {
        if (getProvider() === 'apple') {
          try {
            await rpc('engine:appleEval', { script: APPLE_ENGINE_SCRIPT, code: `window.__sonoraApple && window.__sonoraApple.unauthorize()` });
          } catch {}
          await rpc('auth:signOutApple');
          appleSignedIn = false;
        } else {
          await rpc('auth:signOutYtm');
          ytmSignedIn = false;
          ytmAuthChecked = false;
          ytmAuthExpiredEmitted = false;
          ytmPendingAuthRefresh = false;
        }
        const st = getCurrentAuthState();
        emitLocal('auth:changed', st);
        return st;
      },
      onChanged: (cb) => onEvent('auth:changed', cb),
      onExpired: (cb) => onEvent('auth:expired', cb),
    },

    ytm: {
      getHome: async (): Promise<HomeData> => {
        await loadSettings();
        if (getProvider() === 'apple') {
          const sf = getStorefront();
          const [chartsRes, recRes, libRes] = await Promise.all([
            appleApiWithInclude(`/v1/catalog/${sf}/charts`, {
              types: 'songs,albums,playlists',
              limit: 25,
              l: 'ru-RU',
            }).catch(() => null),
            appleSignedIn
              ? appleApi('/v1/me/recommendations', { query: { l: 'ru-RU', limit: 12 } }).catch(() => null)
              : Promise.resolve(null),
            appleSignedIn
              ? appleApiWithInclude('/v1/me/library/songs', { limit: 40, l: 'ru-RU' }).catch(() => null)
              : Promise.resolve(null),
          ]);
          const libSongs: Track[] = Array.isArray(libRes?.data)
            ? (libRes.data.map((r: any) => normalizeAppleSong(r, 600)).filter(Boolean) as Track[])
            : [];
          const home = buildAppleHomeData({
            authenticated: appleSignedIn,
            chartsPayload: chartsRes,
            recommendationsPayload: recRes,
            librarySongs: libSongs,
          });
          registerAppleTracks(home.likedTracks);
          if (chartsRes) {
            const { topTracks } = parseAppleChartsToShelves(chartsRes);
            registerAppleTracks(topTracks);
          }
          for (const shelf of home.shelves) {
            for (const it of shelf.items) {
              if (it.kind === 'track' && it.videoId) {
                appleTrackMeta.set(it.videoId, {
                  catalogId: it.catalogId || (!it.isLibrary && !it.videoId.startsWith('i.') ? it.videoId : undefined),
                  isLibrary: it.isLibrary,
                  previewUrl: it.previewUrl,
                });
              }
            }
          }
          return home;
        }

        await refreshYtmAuth(false);
        const browseJson = await ytmInnerTube('browse', { browseId: 'FEmusic_home' });
        const { shelves } = parseHomeResponse(browseJson);
        let likedTracks: Track[] = [];
        if (ytmSignedIn) {
          try {
            const lm = await ytmInnerTube('browse', { browseId: 'VLLM' });
            likedTracks = parsePlaylistTracks(lm);
          } catch {
            // ignore
          }
        }
        return { shelves, likedTracks, authenticated: ytmSignedIn };
      },

      getExplore: async (): Promise<Shelf[]> => {
        if (getProvider() === 'apple') {
          const sf = getStorefront();
          const data = await appleApiWithInclude(`/v1/catalog/${sf}/charts`, {
            types: 'songs,albums,playlists',
            limit: 30,
            l: 'ru-RU',
          });
          const { shelves, topTracks } = parseAppleChartsToShelves(data);
          registerAppleTracks(topTracks);
          return shelves;
        }
        const json = await ytmInnerTube('browse', { browseId: 'FEmusic_explore' });
        return parseHomeResponse(json).shelves;
      },

      getLikedSongs: async (): Promise<Track[]> => {
        if (getProvider() === 'apple') {
          if (!appleSignedIn) return [];
          const data = await appleApiWithInclude('/v1/me/library/songs', { limit: 100, l: 'ru-RU' });
          const tracks = (Array.isArray(data?.data) ? data.data : [])
            .map((r: any) => normalizeAppleSong(r, 600))
            .filter(Boolean) as Track[];
          registerAppleTracks(tracks);
          return tracks;
        }
        await refreshYtmAuth(false);
        if (!ytmSignedIn) return [];
        const json = await ytmInnerTube('browse', { browseId: 'VLLM' });
        return parsePlaylistTracks(json);
      },

      getHistory: async (): Promise<Track[]> => {
        if (getProvider() === 'apple') {
          if (!appleSignedIn) return [];
          const data = await appleApi('/v1/me/recent/played/tracks', { query: { limit: 30, l: 'ru-RU' } });
          const tracks = (Array.isArray(data?.data) ? data.data : [])
            .map((r: any) => normalizeAppleSong(r, 600))
            .filter(Boolean) as Track[];
          registerAppleTracks(tracks);
          return tracks;
        }
        await refreshYtmAuth(false);
        if (!ytmSignedIn) return [];
        const json = await ytmInnerTube('browse', { browseId: 'FEmusic_history' });
        return parseHistoryTracks(json);
      },

      getLibraryPlaylists: async (): Promise<PlaylistSummary[]> => {
        if (getProvider() === 'apple') {
          if (!appleSignedIn) return [];
          const data = await appleApi('/v1/me/library/playlists', { query: { limit: 50, l: 'ru-RU' } });
          return (Array.isArray(data?.data) ? data.data : [])
            .map((r: any) => normalizeApplePlaylistSummary(r, 600))
            .filter(Boolean) as PlaylistSummary[];
        }
        await refreshYtmAuth(false);
        if (!ytmSignedIn) return [];
        const json = await ytmInnerTube('browse', { browseId: 'FEmusic_liked_playlists' });
        return parseLibraryPlaylists(json);
      },

      getLibraryAlbums: async (): Promise<AlbumSummary[]> => {
        if (getProvider() === 'apple') {
          if (!appleSignedIn) return [];
          const data = await appleApiWithInclude('/v1/me/library/albums', { limit: 50, l: 'ru-RU' });
          return (Array.isArray(data?.data) ? data.data : [])
            .map((r: any) => normalizeAppleAlbumSummary(r, 600))
            .filter(Boolean) as AlbumSummary[];
        }
        await refreshYtmAuth(false);
        if (!ytmSignedIn) return [];
        const json = await ytmInnerTube('browse', { browseId: 'FEmusic_liked_albums' });
        return parseLibraryAlbums(json);
      },

      getLibraryArtists: async (): Promise<ArtistSummary[]> => {
        if (getProvider() === 'apple') {
          if (!appleSignedIn) return [];
          const data = await appleApi('/v1/me/library/artists', { query: { limit: 50, l: 'ru-RU' } });
          return (Array.isArray(data?.data) ? data.data : [])
            .map((r: any) => normalizeAppleArtistSummary(r, 600))
            .filter(Boolean) as ArtistSummary[];
        }
        await refreshYtmAuth(false);
        if (!ytmSignedIn) return [];
        const json = await ytmInnerTube('browse', { browseId: 'FEmusic_library_corpus_track_artists' });
        return parseLibraryArtists(json);
      },

      search: async (query: string, filter?: string): Promise<SearchResults> => {
        if (getProvider() === 'apple') {
          const sf = getStorefront();
          const data = await appleApiWithInclude(`/v1/catalog/${sf}/search`, {
            term: query,
            types: 'songs,albums,artists,playlists',
            limit: 20,
            l: 'ru-RU',
          });
          const res = parseAppleSearch(query, data);
          registerAppleTracks(res.tracks);
          return res;
        }
        const paramsMap: Record<string, string> = {
          songs: 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D',
          videos: 'EgWKAQIQAWoKEAkQChAFEAMQBA%3D%3D',
          albums: 'EgWKAQIYAWoKEAkQChAFEAMQBA%3D%3D',
          artists: 'EgWKAQIgAWoKEAkQChAFEAMQBA%3D%3D',
          playlists: 'EgWKAQIoAWoKEAkQChAFEAMQBA%3D%3D',
        };
        const body: Record<string, unknown> = { query };
        if (filter && paramsMap[filter]) body.params = decodeURIComponent(paramsMap[filter]);
        const json = await ytmInnerTube('search', body);
        return parseSearchResponse(json, query);
      },

      getSearchSuggestions: async (input: string): Promise<string[]> => {
        if (!input.trim()) return [];
        if (getProvider() === 'apple') {
          const sf = getStorefront();
          try {
            const data = await appleApi(`/v1/catalog/${sf}/search/hints`, {
              query: { term: input, limit: 6, l: 'ru-RU' },
            });
            return Array.isArray(data?.results?.terms) ? data.results.terms : [];
          } catch {
            return [];
          }
        }
        const json = await ytmInnerTube('music/get_search_suggestions', { input });
        return parseSearchSuggestions(json);
      },

      getAlbum: async (browseId: string): Promise<AlbumDetail> => {
        if (getProvider() === 'apple') {
          const isLib = browseId.startsWith('l.');
          const path = isLib
            ? `/v1/me/library/albums/${browseId}`
            : `/v1/catalog/${getStorefront()}/albums/${browseId}`;
          const data = await appleApi(path, { query: { l: 'ru-RU', include: 'tracks,artists' } });
          const item = data?.data?.[0];
          if (!item) throw new Error('Альбом не найден');
          const detail = parseAppleAlbumDetail(item);
          registerAppleTracks(detail.tracks);
          return detail;
        }
        const json = await ytmInnerTube('browse', { browseId });
        return parseAlbumDetail(json, browseId);
      },

      getPlaylist: async (id: string): Promise<PlaylistDetail> => {
        if (getProvider() === 'apple') {
          const isLib = id.startsWith('p.');
          const path = isLib
            ? `/v1/me/library/playlists/${id}`
            : `/v1/catalog/${getStorefront()}/playlists/${id}`;
          const data = await appleApiWithInclude(path, { l: 'ru-RU' }, 'tracks,artists', 'tracks');
          const item = data?.data?.[0];
          if (!item) throw new Error('Плейлист не найден');
          const detail = parseApplePlaylistDetail(item);
          registerAppleTracks(detail.tracks);
          return detail;
        }
        const browseId = id.startsWith('VL') ? id : `VL${id}`;
        const json = await ytmInnerTube('browse', { browseId });
        return parsePlaylistDetail(json, browseId);
      },

      getArtist: async (browseId: string): Promise<ArtistDetail> => {
        if (browseId.startsWith('lookup:')) {
          const name = browseId.slice('lookup:'.length).trim();
          if (!name) throw new Error('Исполнитель не найден');
          const needle = name.toLowerCase();
          let searchRes: SearchResults = {
            query: name,
            tracks: [],
            albums: [],
            artists: [],
            playlists: [],
            videos: [],
          };
          try {
            if (getProvider() === 'apple') {
              const sf = getStorefront();
              const data = await appleApiWithInclude(`/v1/catalog/${sf}/search`, {
                term: name,
                types: 'artists,songs,albums',
                limit: 15,
                l: 'ru-RU',
              });
              searchRes = parseAppleSearch(name, data);
              registerAppleTracks(searchRes.tracks);
            } else {
              const json = await ytmInnerTube('search', { query: name });
              searchRes = parseSearchResponse(json, name);
            }
          } catch {
            // Fall through to synthesized artist detail
          }
          const matched =
            searchRes.artists.find((a) => a.name.trim().toLowerCase() === needle) ||
            searchRes.artists[0];
          if (matched?.browseId && !matched.browseId.startsWith('lookup:')) {
            try {
              return await bridge.ytm.getArtist(matched.browseId);
            } catch {
              // Fall through to synthesized artist detail
            }
          }
          const matchingTracks = searchRes.tracks.filter((t) =>
            t.artists.some((a) => a.name.trim().toLowerCase().includes(needle))
          );
          const topTracks = matchingTracks.length > 0 ? matchingTracks : searchRes.tracks;
          const matchingAlbums = searchRes.albums.filter((al) =>
            al.artist.trim().toLowerCase().includes(needle)
          );
          const albums = matchingAlbums.length > 0 ? matchingAlbums : searchRes.albums;
          return {
            browseId,
            name: matched?.name || name,
            thumbnail: matched?.thumbnail || topTracks[0]?.thumbnail || albums[0]?.thumbnail || '',
            topTracks,
            albums,
            singles: [],
            relatedArtists: [],
          };
        }

        if (getProvider() === 'apple') {
          const isLib = browseId.startsWith('r.');
          const path = isLib
            ? `/v1/me/library/artists/${browseId}`
            : `/v1/catalog/${getStorefront()}/artists/${browseId}`;
          const data = await appleApi(path, {
            query: { l: 'ru-RU', views: 'top-songs', include: 'albums' },
          });
          const item = data?.data?.[0];
          if (!item) throw new Error('Исполнитель не найден');
          if (item.views?.['top-songs']?.data) {
            item.relationships = item.relationships || {};
            item.relationships['top-songs'] = { data: item.views['top-songs'].data };
          }
          const detail = parseAppleArtistDetail(item);
          registerAppleTracks(detail.topTracks);
          return detail;
        }
        const json = await ytmInnerTube('browse', { browseId });
        return parseArtistDetail(json, browseId);
      },

      getRadioQueue: async (videoId: string): Promise<Track[]> => {
        if (getProvider() === 'apple') {
          try {
            const sf = getStorefront();
            const charts = await appleApiWithInclude(`/v1/catalog/${sf}/charts`, {
              types: 'songs',
              limit: 25,
              l: 'ru-RU',
            });
            const { topTracks } = parseAppleChartsToShelves(charts);
            const filtered = topTracks.filter((t) => t.videoId !== videoId);
            registerAppleTracks(filtered);
            return filtered;
          } catch {
            return [];
          }
        }
        const json = await ytmInnerTube('next', { videoId, playlistId: `RDAMVM${videoId}`, isAudioOnly: true });
        return parseNextQueueResponse(json).tracks;
      },

      getQueueAndLyrics: async (videoId: string, playlistId?: string) => {
        if (getProvider() === 'apple') return { tracks: [] };
        const json = await ytmInnerTube('next', { videoId, playlistId, isAudioOnly: true });
        return parseNextQueueResponse(json);
      },

      rateTrack: async (videoId: string, rating: LikeStatus) => {
        if (getProvider() === 'apple') {
          if (!appleSignedIn) return false;
          const meta = appleTrackMeta.get(videoId);
          const id = meta?.catalogId || videoId;
          if (rating === 'INDIFFERENT') {
            await appleApi(`/v1/me/ratings/songs/${id}`, { method: 'DELETE' });
          } else {
            await appleApi(`/v1/me/ratings/songs/${id}`, {
              method: 'PUT',
              body: { type: 'ratings', attributes: { value: rating === 'LIKE' ? 1 : -1 } },
            });
          }
          return true;
        }
        const ep =
          rating === 'LIKE'
            ? 'like/like'
            : rating === 'DISLIKE'
              ? 'like/dislike'
              : 'like/removelike';
        await ytmInnerTube(ep, { target: { videoId } });
        return true;
      },

      createPlaylist: async (title: string, description?: string, videoIds?: string[]) => {
        if (getProvider() === 'apple') {
          const body: any = { attributes: { name: title, description: description || '' } };
          if (videoIds && videoIds.length) {
            body.relationships = {
              tracks: { data: videoIds.map((id) => ({ id, type: 'songs' })) },
            };
          }
          const res = await appleApi('/v1/me/library/playlists', { method: 'POST', body });
          return { playlistId: String(res?.data?.[0]?.id || '') };
        }
        const res = await ytmInnerTube('playlist/create', {
          title,
          description: description || '',
          privacyStatus: 'PRIVATE',
          videoIds: videoIds || [],
        });
        return { playlistId: String(res?.playlistId || '') };
      },

      addTrackToPlaylist: async (playlistId: string, videoId: string) => {
        if (getProvider() === 'apple') {
          await appleApi(`/v1/me/library/playlists/${playlistId}/tracks`, {
            method: 'POST',
            body: { data: [{ id: videoId, type: videoId.startsWith('i.') ? 'library-songs' : 'songs' }] },
          });
          return true;
        }
        await ytmInnerTube('browse/edit_playlist', {
          playlistId: playlistId.replace(/^VL/, ''),
          actions: [{ action: 'ACTION_ADD_VIDEO', addedVideoId: videoId }],
        });
        return true;
      },

      removeTrackFromPlaylist: async (playlistId: string, videoId: string, setVideoId: string) => {
        if (getProvider() === 'apple') return false;
        await ytmInnerTube('browse/edit_playlist', {
          playlistId: playlistId.replace(/^VL/, ''),
          actions: [{ action: 'ACTION_REMOVE_VIDEO', removedVideoId: videoId, setVideoId }],
        });
        return true;
      },

      renamePlaylist: async (playlistId: string, newTitle: string) => {
        if (getProvider() === 'apple') return false;
        await ytmInnerTube('browse/edit_playlist', {
          playlistId: playlistId.replace(/^VL/, ''),
          actions: [{ action: 'ACTION_SET_PLAYLIST_NAME', playlistName: newTitle }],
        });
        return true;
      },
    },

    lyrics: {
      get: async ({ videoId, title, artist, durationSec = 0 }): Promise<LyricsResult> => {
        const cache = await loadLyricsCache();
        const key = `${getProvider()}:${videoId}`;
        const cached = cache[key];
        if (cached?.result) {
          const isEmpty = cached.result.source === 'none' && cached.result.lines.length === 0;
          if (!isEmpty || Date.now() - (cached.savedAt || 0) < 2 * 60 * 1000) {
            return cached.result;
          }
        }

        // Priority 1 in Apple Music mode: native syllable-lyrics / lyrics TTML
        if (getProvider() === 'apple') {
          const meta = appleTrackMeta.get(videoId);
          const catalogId = meta?.catalogId || (!videoId.startsWith('i.') ? videoId : '');
          if (catalogId && appleSignedIn) {
            const sf = getStorefront();
            for (const suffix of ['syllable-lyrics', 'lyrics']) {
              try {
                const json = await appleApi(`/v1/catalog/${sf}/songs/${catalogId}/${suffix}`);
                const ttml = json?.data?.[0]?.attributes?.ttml;
                if (typeof ttml === 'string' && ttml.trim()) {
                  const parsed = parseAppleTtmlToKaraoke(ttml, durationSec);
                  if (parsed.lines.length > 0) {
                    cache[key] = { savedAt: Date.now(), result: parsed };
                    void writeJson('lyrics-cache.json', cache);
                    return parsed;
                  }
                }
              } catch {
                // fallback to next endpoint / LRCLIB
              }
            }
          }
        }

        // Priority 2 (universal): LRCLIB synced karaoke
        const lrc = await fetchLrclibLyrics(title, artist, durationSec);
        if (lrc) {
          cache[key] = { savedAt: Date.now(), result: lrc };
          void writeJson('lyrics-cache.json', cache);
          return lrc;
        }

        // Priority 3 (YTM mode): native plain lyrics
        if (getProvider() === 'ytm') {
          try {
            const nextJson = await ytmInnerTube('next', { videoId, isAudioOnly: true });
            const { lyricsBrowseId } = parseNextQueueResponse(nextJson);
            if (lyricsBrowseId) {
              const lyrJson = await ytmInnerTube('browse', { browseId: lyricsBrowseId });
              const plain = parseYtmLyricsText(lyrJson);
              if (plain) {
                const res: LyricsResult = {
                  source: 'ytm',
                  synced: false,
                  hasWordTimings: false,
                  lines: plainTextToLyricsLines(plain),
                  plainText: plain,
                };
                cache[key] = { savedAt: Date.now(), result: res };
                void writeJson('lyrics-cache.json', cache);
                return res;
              }
            }
          } catch {
            // ignore
          }
        }

        const none: LyricsResult = { source: 'none', synced: false, hasWordTimings: false, lines: [], plainText: '' };
        cache[key] = { savedAt: Date.now(), result: none };
        void writeJson('lyrics-cache.json', cache);
        return none;
      },

      translate: async (videoId: string, lines: string[]): Promise<string[]> => {
        if (!lines.length) return [];
        const cache = await loadTranslationCache();
        const targetLang = getSettingsSync().language === 'de' ? 'de' : 'ru';
        const key = `${targetLang}:${videoId}:${lines.length}`;
        const cached = cache[key];
        const hasTranslatableSource = lines.some((l) =>
          /[A-Za-z\u3040-\u30ff\uac00-\ud7af\u4e00-\u9fff]/.test(l)
        );
        if (
          cached?.lines?.length === lines.length &&
          (cached.lines.some((s) => s && s.trim().length > 0) || !hasTranslatableSource)
        ) {
          return cached.lines;
        }

        const nonEmptyIndices: number[] = [];
        const nonEmptyTexts: string[] = [];
        lines.forEach((txt, idx) => {
          const clean = txt.trim();
          if (clean) {
            nonEmptyIndices.push(idx);
            nonEmptyTexts.push(clean);
          }
        });
        const out = lines.map(() => '');
        const maxChunkLines = 14;
        const maxChunkChars = 1400;
        let translatedCount = 0;
        let failedChunks = 0;

        const translateSingleLine = async (text: string): Promise<string> => {
          const gUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t&q=${encodeURIComponent(text)}`;
          const gj = await httpFetchJson(gUrl, 8000);
          if (Array.isArray(gj) && Array.isArray(gj[0])) {
            return gj[0]
              .map((seg: any) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
              .join('')
              .trim();
          }
          const cUrl = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${targetLang}&q=${encodeURIComponent(text)}`;
          const cj = await httpFetchJson(cUrl, 8000);
          if (Array.isArray(cj) && cj.length > 0) {
            return cj
              .map((seg: any) => (typeof seg === 'string' ? seg : (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : '')))
              .join('')
              .trim();
          }
          return '';
        };

        try {
          let start = 0;
          while (start < nonEmptyTexts.length) {
            const slice: string[] = [];
            let chars = 0;
            while (start + slice.length < nonEmptyTexts.length && slice.length < maxChunkLines) {
              const sanitized = nonEmptyTexts[start + slice.length].replace(/\r?\n/g, ' ').replace(/\|\|\|/g, '/');
              if (slice.length > 0 && chars + sanitized.length + 5 > maxChunkChars) break;
              slice.push(sanitized);
              chars += sanitized.length + 5;
            }
            const joined = slice.join('\n|||\n');
            let full = '';

            const gtxUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t&q=${encodeURIComponent(joined)}`;
            const json = await httpFetchJson(gtxUrl, 8000);
            if (Array.isArray(json) && Array.isArray(json[0])) {
              full = json[0]
                .map((seg: any) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
                .join('');
            } else {
              const c5Url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${targetLang}&q=${encodeURIComponent(joined)}`;
              const c5 = await httpFetchJson(c5Url, 8000);
              if (Array.isArray(c5) && c5.length > 0) {
                full = c5
                  .map((seg: any) => (typeof seg === 'string' ? seg : (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : '')))
                  .join('');
              }
            }

            if (full) {
              const parts = full.split(/\s*\|\|\|\s*/);
              if (parts.length === slice.length) {
                for (let i = 0; i < slice.length; i++) {
                  const targetIdx = nonEmptyIndices[start + i];
                  const tr = (parts[i] || '').trim();
                  const val = tr.toLowerCase() === slice[i].toLowerCase() ? '' : tr;
                  out[targetIdx] = val;
                  if (val) translatedCount++;
                }
              } else {
                // Separator altered — retry per-line so alignment never shifts
                let chunkAnyFail = false;
                for (let i = 0; i < slice.length; i++) {
                  const singleTr = await translateSingleLine(slice[i]);
                  if (!singleTr) {
                    chunkAnyFail = true;
                    continue;
                  }
                  const targetIdx = nonEmptyIndices[start + i];
                  const val = singleTr.toLowerCase() === slice[i].toLowerCase() ? '' : singleTr;
                  out[targetIdx] = val;
                  if (val) translatedCount++;
                }
                if (chunkAnyFail) failedChunks++;
              }
            } else {
              failedChunks++;
            }
            start += slice.length;
          }

          if (translatedCount > 0 && failedChunks === 0) {
            cache[key] = { savedAt: Date.now(), lines: out };
            void writeJson('lyrics-translations.json', cache);
          }
        } catch {
          // ignore
        }
        return out;
      },
    },

    discord: {
      update: (payload) => {
        void rpc('discord:update', payload);
      },
    },

    quote: {
      savePng: (dataUrl, suggestedName) =>
        rpc('dialog:savePng', { dataUrl, suggestedName }),
    },

    backup: {
      export: () => rpc('dialog:exportBackup'),
      import: async () => {
        const raw = await rpc<string | null>('dialog:importBackup');
        if (!raw) return { ok: false };
        try {
          const parsed = JSON.parse(raw);
          let settings: AppSettings | undefined;
          let stats: ListeningStats | undefined;
          if (parsed.settings && typeof parsed.settings === 'object') {
            const rawSet = { ...(parsed.settings as Record<string, unknown>) };
            // Sanitize untrusted backup fields
            if (rawSet.custom && typeof rawSet.custom === 'object') {
              const cust = { ...(rawSet.custom as Record<string, unknown>) };
              if (typeof cust.wallpaperDataUrl === 'string' && cust.wallpaperDataUrl &&
                  !/^data:image\/(png|jpe?g|webp|bmp);base64,/i.test(cust.wallpaperDataUrl)) {
                cust.wallpaperDataUrl = '';
              }
              rawSet.custom = cust;
            }
            if (rawSet.navidrome && typeof rawSet.navidrome === 'object') {
              const nav = { ...(rawSet.navidrome as Record<string, unknown>) };
              try {
                const u = new URL(String(nav.url || ''));
                if (u.protocol !== 'https:' && u.protocol !== 'http:') delete rawSet.navidrome;
                else rawSet.navidrome = { url: u.origin + u.pathname.replace(/\/+$/, ''), username: String(nav.username || ''), password: String(nav.password || '') };
              } catch {
                delete rawSet.navidrome;
              }
            }
            delete rawSet.localFolders; // Never import arbitrary local folder paths
            settings = await saveSettings(rawSet as Partial<AppSettings>);
          }
          if (parsed.stats && typeof parsed.stats === 'object') {
            const safeStats: StoredStatsData = {
              totalPlays: Number(parsed.stats.totalPlays) || 0,
              totalSeconds: Number(parsed.stats.totalSeconds) || 0,
              hourlyDistribution: Array.isArray(parsed.stats.hourlyDistribution) && parsed.stats.hourlyDistribution.length === 24
                ? parsed.stats.hourlyDistribution
                : new Array(24).fill(0),
              tracks: parsed.stats.tracks && typeof parsed.stats.tracks === 'object' ? parsed.stats.tracks : {},
              artists: parsed.stats.artists && typeof parsed.stats.artists === 'object' ? parsed.stats.artists : {},
              recentPlays: Array.isArray(parsed.stats.recentPlays) ? parsed.stats.recentPlays : [],
            };
            statsCache = safeStats;
            await writeJson('stats.json', safeStats);
            stats = formatListeningStats(await loadStatsRaw());
          }
          return { ok: true, settings, stats };
        } catch {
          return { ok: false, error: 'Некорректный файл резервной копии' };
        }
      },
    },

    player: {
      load: async (videoId, opts) => {
        if (getProvider() === 'apple') {
          await ensureAppleReady(false);
          const meta = appleTrackMeta.get(videoId);
          const isLib = Boolean(meta?.isLibrary || videoId.startsWith('i.'));
          const preview = meta?.previewUrl || '';
          const catalogId = meta?.catalogId || '';
          const raw = await rpc<string>('engine:appleEval', {
            script: APPLE_ENGINE_SCRIPT,
            code: `window.__sonoraApple.loadAndPlay(${JSON.stringify(videoId)}, ${JSON.stringify(isLib)}, 'song', ${JSON.stringify(preview)}, ${JSON.stringify(catalogId)})`,
            timeoutMs: 15000,
          });
          const res = JSON.parse(raw || '{}');
          return Boolean(res && res.ok);
        }
        activeYtmVideoId = videoId;
        activeYtmDesiredPlaying = true;
        return ytmCmd('load', {
          videoId,
          quality: opts?.quality,
          volume: getSettingsSync().muted ? 0 : getSettingsSync().volume,
        });
      },
      play: async () => {
        if (getProvider() === 'apple') {
          await rpc('engine:appleEval', { script: APPLE_ENGINE_SCRIPT, code: `window.__sonoraApple && window.__sonoraApple.play()` });
          return true;
        }
        activeYtmDesiredPlaying = true;
        return ytmCmd('play');
      },
      pause: async () => {
        if (getProvider() === 'apple') {
          await rpc('engine:appleEval', { script: APPLE_ENGINE_SCRIPT, code: `window.__sonoraApple && window.__sonoraApple.pause()` });
          return true;
        }
        activeYtmDesiredPlaying = false;
        return ytmCmd('pause');
      },
      seek: async (seconds) => {
        if (getProvider() === 'apple') {
          await rpc('engine:appleEval', { script: APPLE_ENGINE_SCRIPT, code: `window.__sonoraApple && window.__sonoraApple.seek(${Number(seconds) || 0})` });
          return true;
        }
        return ytmCmd('seek', { seconds });
      },
      setVolume: async (vol) => {
        if (getProvider() === 'apple') {
          if (!appleEngineBooted) return true;
          await rpc('engine:appleEval', { script: APPLE_ENGINE_SCRIPT, code: `window.__sonoraApple && window.__sonoraApple.setVolume(${Number(vol) || 0})` }).catch(() => {});
          return true;
        }
        if (!ytmEngineBooted) return true;
        return ytmCmd('volume', { volume: vol });
      },
      setQuality: async (quality) => {
        if (getProvider() === 'apple' || !ytmEngineBooted) return true;
        return ytmCmd('quality', { quality });
      },
      setEq: async (eq: EqSettings) => {
        if (getProvider() === 'apple' || !ytmEngineBooted) return true;
        return ytmCmd('eq', { eq });
      },
      setNormalization: async (enabled) => {
        if (getProvider() === 'apple' || !ytmEngineBooted) return true;
        return ytmCmd('normalization', { enabled });
      },
      setSpatial: async (enabled) => {
        if (getProvider() === 'apple' || !ytmEngineBooted) return true;
        return ytmCmd('spatial', { enabled });
      },
      setVocalReduction: async (enabled) => {
        if (getProvider() === 'apple' || !ytmEngineBooted) return true;
        return ytmCmd('vocalReduction', { enabled });
      },
      setRate: async (rate) => {
        if (getProvider() === 'apple') {
          if (!appleEngineBooted) return true;
          await rpc('engine:appleEval', { script: APPLE_ENGINE_SCRIPT, code: `window.__sonoraApple && window.__sonoraApple.setPlaybackRate(${Number(rate) || 1})` }).catch(() => {});
          return true;
        }
        if (!ytmEngineBooted) return true;
        return ytmCmd('rate', { rate });
      },
      setAudioDevice: async (deviceId) => {
        if (getProvider() === 'apple' || !ytmEngineBooted) return true;
        return ytmCmd('audioDevice', { deviceId });
      },
      setVisualizerActive: async (active) => {
        if (getProvider() === 'apple' || !ytmEngineBooted) return true;
        return ytmCmd('visualizer', { active });
      },
      setVideoBounds: async (bounds) => {
        if (getProvider() === 'apple') return;
        await rpc('video:setBounds', bounds);
      },
      onTick: (cb: (tick: EngineTick) => void) => onEvent('engine:tick', cb),
      onEnded: (cb: (info: { videoId: string }) => void) => onEvent('engine:ended', cb),
      onViz: (cb: (bars: number[]) => void) => onEvent('engine:viz', cb),
    },

    settings: {
      get: loadSettings,
      save: saveSettings,
    },

    stats: {
      get: async () => formatListeningStats(await loadStatsRaw()),
      smartPlaylist: async (id: SmartPlaylistId): Promise<Track[]> => {
        const raw = await loadStatsRaw();
        const toTrack = (rec: { videoId: string; title: string; artist: string; thumbnail: string; durationSec?: number }): Track => ({
          videoId: rec.videoId,
          title: rec.title,
          artists: [{ name: rec.artist }],
          durationSec: rec.durationSec || 0,
          durationText: '',
          thumbnail: rec.thumbnail,
          provider: getProvider(),
        });
        if (id === 'top') {
          return Object.values(raw.tracks)
            .sort((a, b) => b.plays - a.plays || b.seconds - a.seconds)
            .slice(0, 30)
            .map((t) => toTrack(t));
        }
        if (id === 'night') {
          const seen = new Set<string>();
          return raw.recentPlays
            .filter((p) => {
              const h = new Date(p.playedAt).getHours();
              if (h >= 21 || h < 6) {
                if (seen.has(p.videoId)) return false;
                seen.add(p.videoId);
                return true;
              }
              return false;
            })
            .slice(0, 30)
            .map(toTrack);
        }
        const seen = new Set<string>();
        return raw.recentPlays
          .filter((p) => {
            if (seen.has(p.videoId)) return false;
            seen.add(p.videoId);
            return true;
          })
          .slice(0, 30)
          .map(toTrack);
      },
      recordPlay: async (event: PlayEventRecord) => {
        const listened = Number.isFinite(event.listenedSec) && event.listenedSec > 0 ? Math.min(event.listenedSec, 86400) : 0;
        if (listened <= 0) return formatListeningStats(await loadStatsRaw());
        const raw = await loadStatsRaw();
        raw.totalPlays = (Number.isFinite(raw.totalPlays) ? raw.totalPlays : 0) + 1;
        raw.totalSeconds = (Number.isFinite(raw.totalSeconds) ? raw.totalSeconds : 0) + listened;
        const h = new Date(event.playedAt).getHours();
        if (h >= 0 && h < 24) raw.hourlyDistribution[h] = (raw.hourlyDistribution[h] || 0) + 1;
        const curT = raw.tracks[event.videoId] || {
          videoId: event.videoId,
          title: event.title,
          artist: event.artist,
          thumbnail: event.thumbnail,
          plays: 0,
          seconds: 0,
        };
        curT.plays += 1;
        curT.seconds += listened;
        raw.tracks[event.videoId] = curT;
        const curA = raw.artists[event.artist] || {
          artist: event.artist,
          plays: 0,
          seconds: 0,
          thumbnail: event.thumbnail,
        };
        curA.plays += 1;
        curA.seconds += listened;
        raw.artists[event.artist] = curA;
        raw.recentPlays = [event, ...raw.recentPlays].slice(0, 300);
        await writeJson('stats.json', raw);
        return formatListeningStats(raw);
      },
      clear: async () => {
        statsCache = {
          totalPlays: 0,
          totalSeconds: 0,
          hourlyDistribution: new Array(24).fill(0),
          tracks: {},
          artists: {},
          recentPlays: [],
        };
        await writeJson('stats.json', statsCache);
        return formatListeningStats(statsCache);
      },
    },

    art: {
      fetchDataUrl: (url) => rpc<string | null>('art:fetchDataUrl', { url }),
    },

    window: {
      minimize: async () => { await rpc('window:minimize'); },
      toggleMaximize: () => rpc<boolean>('window:toggleMaximize'),
      close: async () => { await rpc('window:close'); },
      isMaximized: () => rpc<boolean>('window:isMaximized'),
      onMaximizeChange: (cb) => onEvent('window:maximized', cb),
      onPowerSave: () => () => {},
    },

    mini: {
      toggle: () => rpc<boolean>('mini:toggle', { mode: getSettingsSync().miniPlayerMode || 'artwork' }),
      syncState: (payload: MiniPlayerSyncPayload) => {
        void rpc('mini:syncState', { stateJson: JSON.stringify(payload) });
      },
      onCommand: (cb) => onEvent('mini:command', cb),
    },

    mobile: {
      getInfo: async () => ({
        running: false,
        port: 0,
        primaryUrl: '',
        allUrls: [],
        qrSvg: '',
      }),
    },

    appearance: {
      pickWallpaper: () => rpc('dialog:pickWallpaper'),
    },

    youtube: {
      getHome: async () => {
        const json = await ytVideoInnerTube('browse', { browseId: 'FEwhat_to_watch' });
        return parseYtVideoFeed(json);
      },
      getSubscriptions: async () => {
        const json = await ytVideoInnerTube('browse', { browseId: 'FEsubscriptions' });
        return parseYtVideoFeed(json);
      },
      getHistory: async () => {
        const json = await ytVideoInnerTube('browse', { browseId: 'FEhistory' });
        return parseYtVideoFeed(json);
      },
      getWatchLater: async () => {
        const json = await ytVideoInnerTube('browse', { browseId: 'VLWL' });
        return parseYtVideoFeed(json);
      },
      getPlaylists: async () => {
        const json = await ytVideoInnerTube('browse', { browseId: 'FEplaylist_aggregation' });
        return parseYtPlaylists(json);
      },
      getPlaylistVideos: async (playlistId: string) => {
        const browseId = playlistId.startsWith('VL') ? playlistId : `VL${playlistId}`;
        const json = await ytVideoInnerTube('browse', { browseId });
        return parseYtVideoFeed(json);
      },
      search: async (query: string) => {
        const json = await ytVideoInnerTube('search', { query });
        return parseYtVideoFeed(json);
      },
      getChannel: async (browseId: string) => {
        const json = await ytVideoInnerTube('browse', {
          browseId,
          params: 'EgZ2aWRlb3PyBgQKAjoA', // Videos tab
        });
        return parseYtChannel(json, browseId);
      },
      getWatchDetails: async (videoId: string) => {
        const json = await ytVideoInnerTube('next', { videoId });
        return parseYtWatchDetails(json, videoId);
      },
      getComments: async (continuation: string) => {
        const json = await ytVideoInnerTube('next', { continuation });
        return parseYtComments(json);
      },
      rateVideo: async (videoId: string, like: boolean) => {
        await ytVideoInnerTube(like ? 'like/like' : 'like/removelike', { target: { videoId } });
        return true;
      },
      load: async (videoId, opts) => {
        if (activeYtVideoId !== videoId) {
          activeYtChapters = [];
          activeYtSubs = { cues: [], enabled: false, fontSize: activeYtSubs.fontSize };
        }
        activeYtVideoId = videoId;
        activeYtDesiredPlaying = true;
        activeYtStartSec = Math.max(0, Number(opts?.startSec) || 0);
        if (typeof opts?.playbackRate === 'number') activeYtRate = opts.playbackRate;
        const s = getSettingsSync();
        const payload = {
          volume: typeof opts?.volume === 'number' ? opts.volume : (s.muted ? 0 : s.volume),
          quality: opts?.quality || 'auto',
          playbackRate: activeYtRate || 1,
          startSec: activeYtStartSec,
        };
        const res = await ytVideoEval<{ ok?: boolean }>(
          `window.__sonoraYtVideo ? window.__sonoraYtVideo.load(${JSON.stringify(videoId)}, ${JSON.stringify(payload)}) : { ok: false }`,
          15000
        );
        return Boolean(res?.ok);
      },
      play: async () => {
        activeYtDesiredPlaying = true;
        if (!ytVideoBooted) return false;
        return Boolean(await ytVideoEval(`window.__sonoraYtVideo ? window.__sonoraYtVideo.play() : false`, 8000));
      },
      pause: async () => {
        activeYtDesiredPlaying = false;
        if (!ytVideoBooted) return false;
        return Boolean(await ytVideoEval(`window.__sonoraYtVideo ? window.__sonoraYtVideo.pause() : false`, 8000));
      },
      seek: async (sec) => {
        if (!ytVideoBooted) return false;
        return Boolean(await ytVideoEval(`window.__sonoraYtVideo ? window.__sonoraYtVideo.seek(${Number(sec) || 0}) : false`, 8000));
      },
      setVolume: async (vol) => {
        if (!ytVideoBooted) return true;
        await ytVideoEval(`window.__sonoraYtVideo ? window.__sonoraYtVideo.setVolume(${Number(vol) || 0}) : false`, 6000).catch(() => {});
        return true;
      },
      setRate: async (rate) => {
        activeYtRate = Math.max(0.5, Math.min(2.5, Number(rate) || 1));
        if (!ytVideoBooted) return true;
        await ytVideoEval(`window.__sonoraYtVideo ? window.__sonoraYtVideo.setRate(${activeYtRate}) : false`, 6000).catch(() => {});
        return true;
      },
      setQuality: async (quality) => {
        if (!ytVideoBooted) return true;
        await ytVideoEval(`window.__sonoraYtVideo ? window.__sonoraYtVideo.setQuality(${JSON.stringify(quality)}) : false`, 6000).catch(() => {});
        return true;
      },
      setCaptions: async (enabled, langCode) => {
        if (!ytVideoBooted) return true;
        await ytVideoEval(
          `window.__sonoraYtVideo ? window.__sonoraYtVideo.setCaptions(${JSON.stringify(Boolean(enabled))}, ${JSON.stringify(langCode || '')}) : false`,
          6000
        ).catch(() => {});
        return true;
      },
      setEq: async (eq) => {
        if (!ytVideoBooted) return true;
        await ytVideoEval(`window.__sonoraYtVideo ? window.__sonoraYtVideo.setEq(${JSON.stringify(eq)}) : false`, 6000).catch(() => {});
        return true;
      },
      setNormalization: async (enabled) => {
        if (!ytVideoBooted) return true;
        await ytVideoEval(`window.__sonoraYtVideo ? window.__sonoraYtVideo.setNormalization(${JSON.stringify(Boolean(enabled))}) : false`, 6000).catch(() => {});
        return true;
      },
      setBounds: async (bounds) => {
        await rpc('ytvideo:setBounds', bounds);
      },
      setFullscreen: async (fullscreen) => {
        return rpc<boolean>('ytvideo:setFullscreen', { fullscreen: Boolean(fullscreen) });
      },
      toggleFullscreen: async () => {
        return rpc<boolean>('ytvideo:toggleFullscreen', {});
      },
      setChapters: async (chapters) => {
        activeYtChapters = Array.isArray(chapters) ? chapters : [];
        if (!ytVideoBooted) return true;
        return Boolean(
          await ytVideoEval(
            `window.__sonoraYtVideo ? window.__sonoraYtVideo.setChapters(${JSON.stringify(activeYtChapters)}) : false`,
            6000
          ).catch(() => false)
        );
      },
      setAccentColor: async (hex) => {
        activeYtAccent = hex || '#FA243C';
        if (!ytVideoBooted) return true;
        return Boolean(
          await ytVideoEval(
            `window.__sonoraYtVideo ? window.__sonoraYtVideo.setAccentColor(${JSON.stringify(activeYtAccent)}) : false`,
            6000
          ).catch(() => false)
        );
      },
      setCustomSubtitles: async (cues, opts) => {
        activeYtSubs = {
          cues: Array.isArray(cues) ? cues : [],
          enabled: Boolean(opts?.enabled),
          fontSize: opts?.fontSize || 'md',
        };
        if (!ytVideoBooted) return true;
        return Boolean(
          await ytVideoEval(
            `window.__sonoraYtVideo ? window.__sonoraYtVideo.setCustomSubtitles(${JSON.stringify(activeYtSubs.cues)}, ${JSON.stringify(opts)}) : false`,
            12000
          ).catch(() => false)
        );
      },
      setAudioCapture: async (enabled) => {
        if (!ytVideoBooted) return false;
        return Boolean(
          await ytVideoEval(
            `window.__sonoraYtVideo ? window.__sonoraYtVideo.setAudioCapture(${JSON.stringify(Boolean(enabled))}) : false`,
            8000
          ).catch(() => false)
        );
      },
      fetchCaptionTrackJson: async (baseUrl, tlang) => {
        if (!baseUrl) return null;
        try {
          return await ytVideoEval<unknown>(
            `window.__sonoraYtVideo ? window.__sonoraYtVideo.fetchCaptionTrackJson(${JSON.stringify(baseUrl)}, ${JSON.stringify(tlang || '')}) : null`,
            15000
          );
        } catch {
          return null;
        }
      },
      translateBatch: async (texts, targetLang) => {
        if (!Array.isArray(texts) || !texts.length || !targetLang) return texts || [];
        const SEP = '\n|||\n';
        const out = texts.slice();
        const chunks: Array<{ start: number; items: string[] }> = [];
        let curItems: string[] = [];
        let curStart = 0;
        let curLen = 0;

        for (let i = 0; i < texts.length; i++) {
          const t = String(texts[i] || '').replace(/\|\|\|/g, ' ').trim();
          if (curItems.length > 0 && curLen + t.length + SEP.length > 1600) {
            chunks.push({ start: curStart, items: curItems });
            curItems = [];
            curStart = i;
            curLen = 0;
          }
          curItems.push(t);
          curLen += t.length + SEP.length;
        }
        if (curItems.length > 0) chunks.push({ start: curStart, items: curItems });

        for (const ch of chunks) {
          try {
            const joined = ch.items.join(SEP);
            const url =
              'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=' +
              encodeURIComponent(targetLang) +
              '&dt=t&q=' +
              encodeURIComponent(joined);
            const resp = await rpc<{ ok?: boolean; body?: string }>('rpc:httpFetch', { url, timeoutMs: 12000 }, 15000);
            if (!resp?.ok || !resp.body) continue;
            const parsed = JSON.parse(resp.body) as unknown[];
            const segs = Array.isArray(parsed?.[0]) ? (parsed[0] as unknown[]) : [];
            const translatedAll = segs
              .map((s) => (Array.isArray(s) && typeof s[0] === 'string' ? s[0] : ''))
              .join('');
            const parts = translatedAll.split(/\s*\|\|\|\s*/);
            if (parts.length === ch.items.length) {
              for (let k = 0; k < parts.length; k++) {
                out[ch.start + k] = parts[k].trim() || texts[ch.start + k];
              }
            } else if (ch.items.length === 1 && translatedAll.trim()) {
              out[ch.start] = translatedAll.trim();
            } else {
              // Retry per-line when separator was altered by Google Translate
              for (let k = 0; k < ch.items.length; k++) {
                const single = ch.items[k];
                if (!single) continue;
                try {
                  const sUrl =
                    'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=' +
                    encodeURIComponent(targetLang) +
                    '&dt=t&q=' +
                    encodeURIComponent(single);
                  const sr = await rpc<{ ok?: boolean; body?: string }>('rpc:httpFetch', { url: sUrl, timeoutMs: 8000 }, 10000);
                  if (!sr?.ok || !sr.body) continue;
                  const sp = JSON.parse(sr.body) as unknown[];
                  const sSegs = Array.isArray(sp?.[0]) ? (sp[0] as unknown[]) : [];
                  const sOut = sSegs.map((s) => (Array.isArray(s) && typeof s[0] === 'string' ? s[0] : '')).join('').trim();
                  if (sOut) out[ch.start + k] = sOut;
                } catch {
                  // Keep original single line
                }
              }
            }
          } catch {
            // Keep original text on transient translation error
          }
        }
        return out;
      },
      getSavedState: async (): Promise<YtPersistedState> => {
        try {
          const raw = await rpc<string>('storage:read', { file: 'yt-state.json', fallback: '{}' });
          const parsed = JSON.parse(raw || '{}') as Partial<YtPersistedState>;
          return {
            lastActive: parsed.lastActive || null,
            resumeHistory: Array.isArray(parsed.resumeHistory) ? parsed.resumeHistory.slice(0, 20) : [],
            subtitlePrefs: {
              ...DEFAULT_YT_SUBTITLE_PREFS,
              ...(parsed.subtitlePrefs || {}),
            },
            bookmarks: parsed.bookmarks && typeof parsed.bookmarks === 'object' ? parsed.bookmarks : {},
            queue: Array.isArray(parsed.queue) ? parsed.queue.slice(0, 100) : [],
          };
        } catch {
          return {
            lastActive: null,
            resumeHistory: [],
            subtitlePrefs: { ...DEFAULT_YT_SUBTITLE_PREFS },
            bookmarks: {},
            queue: [],
          };
        }
      },
      saveState: async (state) => {
        try {
          await rpc('storage:write', { file: 'yt-state.json', json: JSON.stringify(state) });
          return true;
        } catch {
          return false;
        }
      },
      togglePip: async (title) => {
        return rpc<boolean>('ytvideo:togglePip', { script: YT_VIDEO_ENGINE_SCRIPT, title: title || '' });
      },
      setPipMeta: async (title) => {
        await rpc('ytvideo:setPipMeta', { title });
      },
      openWindow: async () => {
        return rpc<boolean>('ytvideo:openWindow', { script: YT_VIDEO_ENGINE_SCRIPT });
      },
      onTick: (cb) => onEvent('ytvideo:tick', cb),
      onEnded: (cb) => onEvent('ytvideo:ended', cb),
      onPipClosed: (cb) => onEvent('ytvideo:pipClosed', cb),
      onPipReturn: (cb) => onEvent('ytvideo:pipReturn', cb),
      onFullscreenChanged: (cb) => onEvent('ytvideo:fullscreenChanged', cb),
      onRequestPip: (cb) => onEvent('ytvideo:requestPip', cb),
      onVolumeChanged: (cb) => onEvent('ytvideo:volumeChanged', cb),
      onAudioChunk: (cb) => onEvent('ytvideo:audioChunk', cb),
      onCcToggle: (cb) => onEvent('ytvideo:ccToggle', cb),
      setSponsorSegments: async (segments) => {
        if (!ytVideoBooted) return false;
        return Boolean(
          await ytVideoEval(
            `window.__sonoraYtVideo && window.__sonoraYtVideo.setSponsorSegments ? window.__sonoraYtVideo.setSponsorSegments(${JSON.stringify(segments || [])}) : false`,
            6000
          ).catch(() => false)
        );
      },
      setPodcastMode: async (opts) => {
        if (!ytVideoBooted) return false;
        return Boolean(
          await ytVideoEval(
            `window.__sonoraYtVideo && window.__sonoraYtVideo.setPodcastMode ? window.__sonoraYtVideo.setPodcastMode(${JSON.stringify(opts)}) : false`,
            6000
          ).catch(() => false)
        );
      },
    },

    local: {
      pickFolder: () => rpc('dialog:pickMusicFolder'),
      scanFolders: (folders) => rpc('local:scanFolders', { folders }),
    },

    webPlayer: {
      open: (service) => rpc('webplayer:open', { service }),
      setBounds: async (bounds) => {
        await rpc('webplayer:setBounds', bounds);
      },
    },

    saveTextFile: (content, suggestedName, filter) =>
      rpc('dialog:saveText', { content, suggestedName, filter }),

    httpFetch: (url, timeoutMs) =>
      rpc('rpc:httpFetch', { url, timeoutMs: timeoutMs || 10000 }, (timeoutMs || 10000) + 4000),

    navidromeFetch: (url, timeoutMs) =>
      rpc('navidrome:fetch', { url, timeoutMs: timeoutMs || 10000 }, (timeoutMs || 10000) + 4000),
  };

  window.sonora = bridge;
}

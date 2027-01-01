import type {
  AlbumDetail,
  AlbumSummary,
  AppleStorefront,
  AppSettings,
  ArtistDetail,
  ArtistSummary,
  AudioQuality,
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
  ProviderCapabilities,
  RadioStation,
  SearchResults,
  Shelf,
  SmartPlaylistId,
  Track,
  YtChannelDetail,
  YtChapter,
  YtComment,
  YtDualCue,
  YtPersistedState,
  YtPlaylistItem,
  YtSubtitleFontSize,
  YtVideoCard,
  YtVideoTick,
  YtWatchDetails,
} from '../../electron/services/types';

export interface SonoraBridge {
  auth: {
    getState: () => Promise<AuthState>;
    openExternalYtm: () => Promise<boolean>;
    openYtmLogin?: () => Promise<boolean>;
    importCookies: (rawInput: string) => Promise<{
      ok: boolean;
      count?: number;
      authCount?: number;
      needsConsent?: boolean;
      pending?: boolean;
      state?: AuthState;
      error?: string;
    }>;
    signOut: () => Promise<AuthState>;
    onChanged: (cb: (state: AuthState) => void) => () => void;
    onExpired: (cb: () => void) => () => void;
  };
  ytm: {
    getHome: () => Promise<HomeData>;
    getExplore: () => Promise<Shelf[]>;
    getLikedSongs: () => Promise<Track[]>;
    getHistory: () => Promise<Track[]>;
    getLibraryPlaylists: () => Promise<PlaylistSummary[]>;
    getLibraryAlbums: () => Promise<AlbumSummary[]>;
    getLibraryArtists: () => Promise<ArtistSummary[]>;
    search: (query: string, filter?: string) => Promise<SearchResults>;
    getSearchSuggestions: (input: string) => Promise<string[]>;
    getAlbum: (browseId: string) => Promise<AlbumDetail>;
    getPlaylist: (id: string) => Promise<PlaylistDetail>;
    getArtist: (browseId: string) => Promise<ArtistDetail>;
    getRadioQueue: (videoId: string) => Promise<Track[]>;
    getQueueAndLyrics: (
      videoId: string,
      playlistId?: string
    ) => Promise<{ tracks: Track[]; lyricsBrowseId?: string; relatedBrowseId?: string }>;
    rateTrack: (videoId: string, rating: LikeStatus) => Promise<boolean>;
    createPlaylist: (
      title: string,
      description?: string,
      videoIds?: string[]
    ) => Promise<{ playlistId: string }>;
    addTrackToPlaylist: (playlistId: string, videoId: string) => Promise<boolean>;
    removeTrackFromPlaylist: (
      playlistId: string,
      videoId: string,
      setVideoId: string
    ) => Promise<boolean>;
    renamePlaylist: (playlistId: string, newTitle: string) => Promise<boolean>;
  };
  lyrics: {
    get: (params: {
      videoId: string;
      title: string;
      artist: string;
      durationSec?: number;
    }) => Promise<LyricsResult>;
    translate: (videoId: string, lines: string[]) => Promise<string[]>;
  };
  discord: {
    update: (payload: {
      enabled: boolean;
      title?: string;
      artist?: string;
      thumbnail?: string;
      durationSec?: number;
      currentTime?: number;
      playing?: boolean;
    }) => void;
  };
  quote: {
    savePng: (dataUrl: string, suggestedName?: string) => Promise<{ ok: boolean; filePath?: string }>;
  };
  backup: {
    export: () => Promise<{ ok: boolean; filePath?: string }>;
    import: () => Promise<{ ok: boolean; settings?: AppSettings; stats?: ListeningStats; error?: string }>;
  };
  player: {
    load: (videoId: string, opts?: { quality?: AudioQuality; crossfadeSec?: number }) => Promise<boolean>;
    play: () => Promise<boolean>;
    pause: () => Promise<boolean>;
    seek: (seconds: number) => Promise<boolean>;
    setVolume: (vol: number) => Promise<boolean>;
    setQuality: (quality: AudioQuality) => Promise<boolean>;
    setEq: (eq: EqSettings) => Promise<boolean>;
    setNormalization: (enabled: boolean) => Promise<boolean>;
    setSpatial: (enabled: boolean) => Promise<boolean>;
    setVocalReduction: (enabled: boolean) => Promise<boolean>;
    setRate: (rate: number) => Promise<boolean>;
    setAudioDevice: (deviceId: string) => Promise<boolean>;
    setVisualizerActive: (active: boolean) => Promise<boolean>;
    setVideoBounds: (bounds: {
      x: number;
      y: number;
      width: number;
      height: number;
      visible: boolean;
    }) => Promise<void>;
    onTick: (cb: (tick: EngineTick) => void) => () => void;
    onEnded: (cb: (info: { videoId: string }) => void) => () => void;
    onViz: (cb: (bars: number[]) => void) => () => void;
  };
  settings: {
    get: () => Promise<AppSettings>;
    save: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  };
  stats: {
    get: () => Promise<ListeningStats>;
    smartPlaylist: (id: SmartPlaylistId) => Promise<Track[]>;
    recordPlay: (event: PlayEventRecord) => Promise<ListeningStats>;
    clear: () => Promise<ListeningStats>;
  };
  art: {
    fetchDataUrl: (url: string) => Promise<string | null>;
  };
  window: {
    minimize: () => Promise<void>;
    toggleMaximize: () => Promise<boolean>;
    close: () => Promise<void>;
    isMaximized: () => Promise<boolean>;
    onMaximizeChange: (cb: (max: boolean) => void) => () => void;
    onPowerSave: (cb: (active: boolean) => void) => () => void;
  };
  mini: {
    toggle: () => Promise<boolean>;
    syncState: (payload: MiniPlayerSyncPayload) => void;
    onCommand: (cb: (cmd: { type: string; value?: number | string }) => void) => () => void;
  };
  mobile: {
    getInfo: () => Promise<{
      running: boolean;
      port: number;
      primaryUrl: string;
      allUrls: string[];
      qrSvg: string;
    }>;
  };
  appearance: {
    pickWallpaper: () => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
  };
  provider?: {
    get: () => MusicProvider;
    set: (provider: MusicProvider) => Promise<void>;
    getCapabilities: () => ProviderCapabilities;
    setStorefront: (sf: AppleStorefront) => Promise<void>;
    openAppleLogin: () => Promise<boolean>;
    openYtmWindow?: () => Promise<boolean>;
    getRadioStations: () => Promise<RadioStation[]>;
    playRadioStation: (station: RadioStation) => Promise<boolean>;
  };
  youtube?: {
    getHome: () => Promise<YtVideoCard[]>;
    getSubscriptions: () => Promise<YtVideoCard[]>;
    getHistory: () => Promise<YtVideoCard[]>;
    getWatchLater: () => Promise<YtVideoCard[]>;
    getPlaylists: () => Promise<YtPlaylistItem[]>;
    getPlaylistVideos: (playlistId: string) => Promise<YtVideoCard[]>;
    search: (query: string) => Promise<YtVideoCard[]>;
    getChannel: (browseId: string) => Promise<YtChannelDetail>;
    getWatchDetails: (videoId: string) => Promise<YtWatchDetails>;
    getComments: (continuation: string) => Promise<{ comments: YtComment[]; nextContinuation?: string }>;
    rateVideo: (videoId: string, like: boolean) => Promise<boolean>;
    load: (
      videoId: string,
      opts?: { volume?: number; quality?: string; playbackRate?: number; startSec?: number }
    ) => Promise<boolean>;
    play: () => Promise<boolean>;
    pause: () => Promise<boolean>;
    seek: (sec: number) => Promise<boolean>;
    setVolume: (vol: number) => Promise<boolean>;
    setRate: (rate: number) => Promise<boolean>;
    setQuality: (quality: string) => Promise<boolean>;
    setCaptions: (enabled: boolean, langCode?: string) => Promise<boolean>;
    setEq: (eq: EqSettings) => Promise<boolean>;
    setNormalization: (enabled: boolean) => Promise<boolean>;
    setBounds: (bounds: { x: number; y: number; width: number; height: number; visible: boolean }) => Promise<void>;
    setFullscreen: (fullscreen: boolean) => Promise<boolean>;
    toggleFullscreen: () => Promise<boolean>;
    setChapters: (chapters: YtChapter[]) => Promise<boolean>;
    setAccentColor: (hex: string) => Promise<boolean>;
    setCustomSubtitles: (
      cues: YtDualCue[],
      opts: { enabled: boolean; fontSize: YtSubtitleFontSize; statusText?: string }
    ) => Promise<boolean>;
    setAudioCapture: (enabled: boolean) => Promise<boolean>;
    fetchCaptionTrackJson: (baseUrl: string, tlang?: string) => Promise<unknown>;
    translateBatch: (texts: string[], targetLang: string) => Promise<string[]>;
    getSavedState: () => Promise<YtPersistedState>;
    saveState: (state: YtPersistedState) => Promise<boolean>;
    togglePip: (title?: string) => Promise<boolean>;
    setPipMeta: (title: string) => Promise<void>;
    openWindow: () => Promise<boolean>;
    onTick: (cb: (tick: YtVideoTick) => void) => () => void;
    onEnded: (cb: (info: { videoId: string }) => void) => () => void;
    onPipClosed: (cb: () => void) => () => void;
    onPipReturn: (cb: () => void) => () => void;
    onFullscreenChanged: (cb: (fs: boolean) => void) => () => void;
    onRequestPip: (cb: () => void) => () => void;
    onVolumeChanged: (cb: (v: { volume: number; muted: boolean }) => void) => () => void;
    onAudioChunk: (
      cb: (chunk: { videoId: string; startMs: number; endMs: number; pcmBase64?: string; silentStream?: boolean }) => void
    ) => () => void;
    onCcToggle: (cb: () => void) => () => void;
    setSponsorSegments?: (segments: Array<{ uuid: string; startSec: number; endSec: number; category: string }>) => Promise<boolean>;
    setPodcastMode?: (opts: { voiceBoost: boolean; skipSilence: boolean }) => Promise<boolean>;
  };
  local?: {
    pickFolder: () => Promise<{ ok: boolean; path?: string }>;
    scanFolders: (folders: string[]) => Promise<Array<{
      folderIndex: number;
      relPath: string;
      title: string;
      artist: string;
      album: string;
      format: string;
      sizeBytes: number;
    }>>;
  };
  webPlayer?: {
    open: (service: 'spotify' | 'deezer') => Promise<boolean>;
    setBounds: (bounds: { x: number; y: number; width: number; height: number; visible: boolean }) => Promise<void>;
  };
  saveTextFile?: (content: string, suggestedName: string, filter?: string) => Promise<{ ok: boolean; filePath?: string }>;
  httpFetch?: (url: string, timeoutMs?: number) => Promise<{ ok: boolean; status: number; body: string }>;
  navidromeFetch?: (url: string, timeoutMs?: number) => Promise<{ ok: boolean; status: number; body: string }>;
  runtime?: 'electron' | 'webview2';
}

export interface SonoraMiniBridge {
  sendCommand: (type: string, value?: number | string) => void;
  setMode: (mode: 'artwork' | 'compact') => void;
  close: () => void;
  focusMain: () => void;
  onState: (cb: (payload: MiniPlayerSyncPayload) => void) => () => void;
}

declare global {
  interface Window {
    sonora?: SonoraBridge;
    sonoraMini?: SonoraMiniBridge;
    chrome?: {
      webview?: {
        postMessage: (msg: string) => void;
        addEventListener: (type: string, cb: (event: { data: unknown }) => void) => void;
        removeEventListener: (type: string, cb: (event: { data: unknown }) => void) => void;
      };
    };
  }
}

export {};

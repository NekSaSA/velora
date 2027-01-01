export type ThemeMode = 'dark' | 'light';
export type SurfaceTheme = 'dark' | 'oled' | 'light';
export type UiSkin = 'apple' | 'spotify';
export type PlayerPosition = 'auto' | 'top' | 'bottom' | 'floating';
export type UiDensity = 'compact' | 'comfortable' | 'spacious';
export type FontPreset = 'system' | 'geometric' | 'editorial';
export type RepeatMode = 'off' | 'all' | 'one';
export type MusicProvider = 'apple' | 'ytm';
export type AppleStorefront = 'auto' | 'de' | 'us' | 'gb' | 'kz' | 'tr' | 'ua' | 'pl' | 'fr' | 'jp';

export interface ProviderCapabilities {
  eq: boolean;
  vocalReduction: boolean;
  spatialAudio: boolean;
  video: boolean;
  liveVisualizer: boolean;
  mobileServer: boolean;
  radio: boolean;
}

export const APPLE_CAPABILITIES: ProviderCapabilities = {
  eq: false,
  vocalReduction: false,
  spatialAudio: false,
  video: false,
  liveVisualizer: false,
  mobileServer: true,
  radio: true,
};

export const YTM_CAPABILITIES: ProviderCapabilities = {
  eq: true,
  vocalReduction: true,
  spatialAudio: true,
  video: true,
  liveVisualizer: true,
  mobileServer: true,
  radio: true,
};

export const APPLE_STOREFRONT_LABELS: Record<AppleStorefront, string> = {
  auto: 'Auto (by account)',
  de: 'Germany (DE)',
  us: 'United States (US)',
  gb: 'United Kingdom (GB)',
  kz: 'Kazakhstan (KZ)',
  tr: 'Turkey (TR)',
  ua: 'Ukraine (UA)',
  pl: 'Poland (PL)',
  fr: 'France (FR)',
  jp: 'Japan (JP)',
};

export interface RadioStation {
  id: string;
  title: string;
  subtitle: string;
  thumbnail: string;
  isLive?: boolean;
  query?: string;
}

export interface CustomizationSettings {
  skin: UiSkin;
  playerPosition: PlayerPosition;
  accentColor: string;
  adaptiveAccent: boolean;
  surfaceTheme: SurfaceTheme;
  radiusPx: number;
  density: UiDensity;
  sidebarWidth: number;
  fontPreset: FontPreset;
  wallpaperDataUrl: string;
  wallpaperBlur: number;
  wallpaperDim: number;
  iconStyle?: 'thin' | 'regular' | 'bold';
}

export const DEFAULT_CUSTOM: CustomizationSettings = {
  skin: 'apple',
  playerPosition: 'auto',
  accentColor: '#FA243C',
  adaptiveAccent: true,
  surfaceTheme: 'dark',
  radiusPx: 10,
  density: 'comfortable',
  sidebarWidth: 248,
  fontPreset: 'system',
  wallpaperDataUrl: '',
  wallpaperBlur: 18,
  wallpaperDim: 70,
  iconStyle: 'regular',
};
export type AudioQuality = 'low' | 'medium' | 'high' | 'hd';
export type MediaMode = 'audio' | 'video';
export type WindowMaterial = 'none' | 'mica' | 'acrylic';
export type SmartPlaylistId = 'top' | 'night' | 'recent';
export type LikeStatus = 'LIKE' | 'DISLIKE' | 'INDIFFERENT';

export interface ArtistRef {
  name: string;
  id?: string;
}

export interface AlbumRef {
  name: string;
  id?: string;
}

export interface Track {
  videoId: string;
  title: string;
  artists: ArtistRef[];
  album?: AlbumRef;
  durationSec: number;
  durationText: string;
  thumbnail: string;
  isExplicit?: boolean;
  isVideo?: boolean;
  setVideoId?: string;
  playlistId?: string;
  likeStatus?: LikeStatus;
  plays?: string;
  provider?: MusicProvider;
  catalogId?: string;
  isLibrary?: boolean;
  previewUrl?: string;
  streamUrl?: string;
  source?: 'apple' | 'ytm' | 'local' | 'navidrome' | 'radio';
  format?: string;
}

export interface MediaCardItem {
  id: string;
  kind: 'track' | 'album' | 'playlist' | 'artist' | 'video';
  title: string;
  subtitle: string;
  thumbnail: string;
  videoId?: string;
  browseId?: string;
  playlistId?: string;
  artists?: ArtistRef[];
  artistId?: string;
  catalogId?: string;
  isLibrary?: boolean;
  previewUrl?: string;
  durationSec?: number;
  durationText?: string;
}

export interface Shelf {
  id: string;
  title: string;
  layout: 'carousel' | 'list' | 'hero';
  items: MediaCardItem[];
}

export interface HomeData {
  shelves: Shelf[];
  likedTracks: Track[];
  authenticated: boolean;
}

export interface PlaylistSummary {
  playlistId: string;
  browseId: string;
  title: string;
  subtitle: string;
  thumbnail: string;
  trackCount?: number;
  isEditable?: boolean;
}

export interface AlbumSummary {
  browseId: string;
  title: string;
  artist: string;
  artistId?: string;
  year?: string;
  thumbnail: string;
}

export interface ArtistSummary {
  browseId: string;
  name: string;
  subscribers?: string;
  thumbnail: string;
}

export interface SearchResults {
  query: string;
  topResult?: MediaCardItem;
  tracks: Track[];
  albums: AlbumSummary[];
  artists: ArtistSummary[];
  playlists: PlaylistSummary[];
  videos: Track[];
}

export interface AlbumDetail {
  browseId: string;
  title: string;
  artists: ArtistRef[];
  year?: string;
  description?: string;
  thumbnail: string;
  playlistId?: string;
  tracks: Track[];
}

export interface PlaylistDetail {
  playlistId: string;
  browseId: string;
  title: string;
  author: string;
  description?: string;
  thumbnail: string;
  trackCount?: number;
  isEditable: boolean;
  tracks: Track[];
}

export interface ArtistDetail {
  browseId: string;
  name: string;
  description?: string;
  subscribers?: string;
  thumbnail: string;
  topTracks: Track[];
  albums: AlbumSummary[];
  singles: AlbumSummary[];
  relatedArtists: ArtistSummary[];
}

export interface LyricWord {
  text: string;
  startTime: number;
  endTime: number;
}

export interface LyricLine {
  startTime: number;
  endTime: number;
  text: string;
  words: LyricWord[];
  isInstrumental?: boolean;
  translation?: string;
}

export interface LyricsResult {
  source: 'apple' | 'lrclib' | 'ytm' | 'none';
  synced: boolean;
  hasWordTimings: boolean;
  lines: LyricLine[];
  plainText: string;
}

export interface EqSettings {
  enabled: boolean;
  preset: string;
  preampDb: number;
  bands: number[]; // 10 bands: 32, 64, 125, 250, 500, 1k, 2k, 4k, 8k, 16k
}

export interface WindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

export interface AppSettings {
  theme: ThemeMode;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  autoplay: boolean;
  audioQuality: AudioQuality;
  normalization: boolean;
  crossfadeSec: number;
  eq: EqSettings;
  miniPlayerMode: 'artwork' | 'compact';
  mediaMode: MediaMode;
  discordRpc: boolean;
  windowMaterial: WindowMaterial;
  spatialAudio: boolean;
  vocalReduction: boolean;
  playbackRate: number;
  audioDeviceId: string;
  showLyricsTranslation: boolean;
  ambientIdle: boolean;
  lyricOffsets: Record<string, number>;
  custom: CustomizationSettings;
  provider: MusicProvider;
  onboardingDone: boolean;
  appleStorefront: AppleStorefront;
  language?: 'en' | 'ru' | 'de';
  localFolders?: string[];
  navidrome?: { url: string; username: string; password: string };
  sponsorBlock?: boolean;
  showRomanization?: boolean;
  windowBounds?: WindowBounds;
  miniBounds?: { x: number; y: number };
}

/* YouTube Video (Apple TV+ redesigned tab) */
export type YtHubTab = 'home' | 'subscriptions' | 'history' | 'watchLater' | 'playlists';

export interface YtVideoCard {
  videoId: string;
  title: string;
  channelName: string;
  channelId?: string;
  channelAvatar?: string;
  thumbnail: string;
  durationText?: string;
  viewCountText?: string;
  publishedText?: string;
  isLive?: boolean;
}

export interface YtChapter {
  title: string;
  startSec: number;
  timeText: string;
  thumbnail?: string;
}

export interface YtComment {
  id: string;
  author: string;
  avatar?: string;
  text: string;
  publishedText?: string;
  likeCount?: string;
  isHearted?: boolean;
}

export interface YtWatchDetails {
  videoId: string;
  title: string;
  channelName: string;
  channelId?: string;
  channelAvatar?: string;
  subscriberText?: string;
  viewCountText?: string;
  dateText?: string;
  likeCountText?: string;
  description: string;
  chapters: YtChapter[];
  related: YtVideoCard[];
  commentsContinuation?: string;
}

export interface YtChannelDetail {
  browseId: string;
  name: string;
  handle?: string;
  subscribers?: string;
  banner?: string;
  avatar?: string;
  description?: string;
  videos: YtVideoCard[];
}

export interface YtPlaylistItem {
  playlistId: string;
  title: string;
  subtitle?: string;
  thumbnail: string;
  videoCountText?: string;
}

export interface YtCaptionTrack {
  langCode: string;
  name: string;
  baseUrl?: string;
  kind?: string;
  isTranslatable?: boolean;
}

export interface YtSubtitleCue {
  startMs: number;
  endMs: number;
  text: string;
}

export interface YtDualCue {
  startMs: number;
  endMs: number;
  primary: string;
  secondary?: string;
}

export type YtSubtitleMode = 'off' | 'single' | 'dual';
export type YtSubtitleFontSize = 'sm' | 'md' | 'lg';

export interface YtSubtitlePrefs {
  mode: YtSubtitleMode;
  primaryLang: string;
  secondaryLang: string;
  fontSize: YtSubtitleFontSize;
  aiAutoFallback: boolean;
}

export const DEFAULT_YT_SUBTITLE_PREFS: YtSubtitlePrefs = {
  mode: 'off',
  primaryLang: 'auto',
  secondaryLang: 'ru',
  fontSize: 'md',
  aiAutoFallback: true,
};

export interface YtResumeEntry {
  card: YtVideoCard;
  currentTime: number;
  duration: number;
  audioOnly: boolean;
  updatedAt: number;
}

export interface YtBookmark {
  id: string;
  videoId: string;
  timeSec: number;
  note: string;
  createdAt: number;
}

export interface YtPersistedState {
  lastActive: (YtResumeEntry & { miniBarHidden: boolean }) | null;
  resumeHistory: YtResumeEntry[];
  subtitlePrefs: YtSubtitlePrefs;
  bookmarks?: Record<string, YtBookmark[]>;
  queue?: YtVideoCard[];
}

export interface YtVideoTick {
  currentTime: number;
  duration: number;
  paused: boolean;
  buffering: boolean;
  videoId: string;
  quality: string;
  availableQualities: string[];
  captionsEnabled: boolean;
  captionTracks: YtCaptionTrack[];
  activeCaptionLang: string;
  playbackRate: number;
  ended: boolean;
}

export interface AuthState {
  signedIn: boolean;
  accountName?: string;
  accountEmail?: string;
  avatarUrl?: string;
}

export interface EngineTick {
  currentTime: number;
  duration: number;
  paused: boolean;
  buffering: boolean;
  videoId: string;
  playbackQuality: string;
  ended: boolean;
}

export interface PlayEventRecord {
  videoId: string;
  title: string;
  artist: string;
  thumbnail: string;
  durationSec: number;
  listenedSec: number;
  playedAt: number;
}

export interface ListeningStats {
  totalPlays: number;
  totalSeconds: number;
  uniqueArtists: number;
  topTracks: Array<{
    videoId: string;
    title: string;
    artist: string;
    thumbnail: string;
    plays: number;
    seconds: number;
  }>;
  topArtists: Array<{
    artist: string;
    plays: number;
    seconds: number;
    thumbnail: string;
  }>;
  hourlyDistribution: number[]; // length 24
  recentPlays: PlayEventRecord[];
}

export interface MiniPlayerSyncPayload {
  track: Track | null;
  playing: boolean;
  buffering: boolean;
  currentTime: number;
  duration: number;
  accent: string;
  ambient1: string;
  ambient2: string;
  activeLyric: string;
  mode: 'artwork' | 'compact';
  theme: ThemeMode;
}

export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export const EQ_PRESETS: Record<string, number[]> = {
  'Flat': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Bass Boost': [6, 5.5, 4, 2, 0.5, 0, 0, 0, 0.5, 1],
  'Vocal': [-2, -1.5, -0.5, 1, 3.5, 4.5, 4, 2.5, 0.5, -1],
  'Electronic': [5, 4.5, 2, 0, -1, 0.5, 2.5, 4, 5, 4.5],
  'Late Night': [3, 2.5, 1.5, 0.5, -0.5, -1, -1.5, -2, -2.5, -3],
  'Rock': [4.5, 3.5, 2, 0, -1, -0.5, 1.5, 3, 4, 4.5],
  'Hip-Hop': [5.5, 5, 2.5, 0.5, -1, -0.5, 1, 2.5, 3.5, 4],
  'Classical': [3.5, 3, 1.5, 0.5, -0.5, -0.5, 0, 2, 3, 3.5],
  'R&B': [3.5, 5, 3, 0.5, -1.5, 0, 1.5, 2.5, 3.5, 4],
  'Studio Clarity': [1.5, 1, 0, -0.5, 0.5, 1.5, 2.5, 3, 3.5, 4],
};

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  volume: 80,
  muted: false,
  shuffle: false,
  repeat: 'off',
  autoplay: true,
  audioQuality: 'high',
  normalization: false,
  crossfadeSec: 0,
  eq: {
    enabled: false,
    preset: 'Flat',
    preampDb: 0,
    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  miniPlayerMode: 'artwork',
  mediaMode: 'audio',
  discordRpc: true,
  windowMaterial: 'none',
  spatialAudio: false,
  vocalReduction: false,
  playbackRate: 1,
  audioDeviceId: 'default',
  showLyricsTranslation: false,
  ambientIdle: true,
  lyricOffsets: {},
  custom: { ...DEFAULT_CUSTOM },
  provider: 'apple',
  onboardingDone: false,
  appleStorefront: 'de',
  language: 'en',
  localFolders: [],
  sponsorBlock: true,
  showRomanization: false,
};

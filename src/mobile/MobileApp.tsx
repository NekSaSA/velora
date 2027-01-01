import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Disc3,
  Download,
  FolderOpen,
  Heart,
  Home,
  Infinity as InfinityIcon,
  Languages,
  Library,
  ListMusic,
  Mic2,
  MicVocal,
  Music2,
  Pause,
  Play,
  Plus,
  Radio,
  Repeat,
  Repeat1,
  Search,
  Server,
  Settings,
  Share,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import type {
  AlbumDetail,
  AlbumSummary,
  ArtistDetail,
  ArtistRef,
  ArtistSummary,
  HomeData,
  LyricsResult,
  MediaCardItem,
  PlaylistDetail,
  PlaylistSummary,
  RepeatMode,
  SearchResults,
  Shelf,
  Track,
} from '../../electron/services/types';
import { formatTime } from '../utils/format';
import { romanizeLine } from '../providers/romanize';
import { buildSubsonicUrl } from '../providers/subsonicClient';
import {
  deleteLocalTrack,
  fetchItunesAlbumDetail,
  fetchItunesArtistDetail,
  fetchItunesHome,
  fetchNavidromeTracks,
  fetchStandaloneLyrics,
  fetchTopRadioStations,
  findYouTubeVideoId,
  importLocalAudioFiles,
  listLocalTracks,
  loadMobileState,
  normalizeBridgeUrl,
  probePcBridge,
  radioStationToTrack,
  resolveFullStream,
  saveMobileState,
  searchItunes,
  searchRadioStations,
  splitArtistNames,
  STOREFRONTS,
  testNavidromeConnection,
  type LocalPlaylist,
  type MobileAlbumSummary,
  type MobileLang,
  type MobileMediaCardItem,
  type RadioStationItem,
  type StandalonePersistedState,
  type StandaloneStorefront,
  type StreamSourceKind,
} from './standaloneProvider';

type Tab = 'home' | 'radio' | 'search' | 'library';
type SheetMode = 'art' | 'video' | 'lyrics' | 'queue';
type RunMode = 'standalone' | 'bridge';
type SubView =
  | { kind: 'root' }
  | { kind: 'liked' }
  | { kind: 'history' }
  | { kind: 'local' }
  | { kind: 'navidrome' }
  | { kind: 'playlists' }
  | { kind: 'localPlaylist'; id: string }
  | { kind: 'albums' }
  | { kind: 'artists' }
  | { kind: 'settings' }
  | { kind: 'album'; id: string }
  | { kind: 'playlist'; id: string }
  | { kind: 'artist'; id: string };

interface Palette {
  accent: string;
  bg: string;
  surface: string;
}

const DEFAULT_PALETTE: Palette = {
  accent: '#FA243C',
  bg: '#120D10',
  surface: '#1F181D',
};

const IGNORED_ARTISTS = new Set([
  '',
  '—',
  '-',
  'unknown artist',
  'неизвестный исполнитель',
  'исполнитель',
  'artist',
  'velora',
  'sonora',
  'local file',
  'internet radio',
]);

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h /= 6;
  }
  return [h * 360, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let [r, g, b] = [0, 0, 0];
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const hex = (v: number) =>
    Math.round(Math.max(0, Math.min(255, (v + m) * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

function deterministicPalette(seed: string): Palette {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
  }
  const h = Math.abs(hash) % 360;
  return {
    accent: hslToHex(h, 0.72, 0.56),
    bg: hslToHex(h, 0.28, 0.09),
    surface: hslToHex(h, 0.24, 0.14),
  };
}

async function extractMobilePalette(
  url: string | undefined,
  mode: RunMode,
  apiBase: string,
  seed = ''
): Promise<Palette> {
  // Apple artwork CDN does not send CORS headers; derive a clean solid palette in standalone mode
  if (mode !== 'bridge') {
    return seed || url ? deterministicPalette(seed || url || '') : DEFAULT_PALETTE;
  }
  if (!url || url.startsWith('blob:')) return DEFAULT_PALETTE;
  try {
    const src = url.startsWith('http') ? `${apiBase}/api/art?url=${encodeURIComponent(url)}` : url;
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const i = new Image();
      i.crossOrigin = 'anonymous';
      i.onload = () => resolve(i);
      i.onerror = () => resolve(null);
      i.src = src;
    });
    if (!img) return DEFAULT_PALETTE;
    const c = document.createElement('canvas');
    c.width = 32;
    c.height = 32;
    const ctx = c.getContext('2d');
    if (!ctx) return DEFAULT_PALETTE;
    ctx.drawImage(img, 0, 0, 32, 32);
    const { data } = ctx.getImageData(0, 0, 32, 32);
    let hSin = 0;
    let hCos = 0;
    let sSum = 0;
    let wSum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
      if (l < 0.08 || l > 0.94) continue;
      const w = 0.2 + s * 2.1;
      const rad = (h * Math.PI) / 180;
      hSin += Math.sin(rad) * w;
      hCos += Math.cos(rad) * w;
      sSum += s * w;
      wSum += w;
    }
    if (!wSum) return DEFAULT_PALETTE;
    const h = ((Math.atan2(hSin, hCos) * 180) / Math.PI + 360) % 360;
    const s = Math.max(0.35, Math.min(0.75, sSum / wSum));
    return {
      accent: hslToHex(h, Math.min(0.86, s + 0.08), 0.58),
      bg: hslToHex(h, Math.min(0.38, s * 0.6), 0.09),
      surface: hslToHex(h, Math.min(0.32, s * 0.5), 0.15),
    };
  } catch {
    return DEFAULT_PALETTE;
  }
}

function isRunningStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const mq = window.matchMedia?.('(display-mode: standalone)').matches;
  const ios = (window.navigator as { standalone?: boolean }).standalone === true;
  return Boolean(mq || ios);
}

function sourceLabel(kind: StreamSourceKind, lang: MobileLang, resolving: boolean): string {
  if (resolving) return lang === 'ru' ? 'Поиск потока…' : 'Resolving…';
  switch (kind) {
    case 'full':
      return lang === 'ru' ? 'Полный поток' : 'Full Stream';
    case 'radio':
      return lang === 'ru' ? 'Радио' : 'Radio';
    case 'local':
      return lang === 'ru' ? 'Локальный файл' : 'Local File';
    case 'navidrome':
      return 'Navidrome';
    case 'preview':
      return lang === 'ru' ? '30с превью' : '30s Preview';
    default:
      return '';
  }
}

function normalizeDisplayArtists(artists?: ArtistRef[], fallback?: string): ArtistRef[] {
  if (artists && artists.length > 0) {
    if (artists.length === 1 && !artists[0].id) {
      const split = splitArtistNames(artists[0].name);
      if (split.length > 1) return split.map((name) => ({ name }));
    }
    return artists;
  }
  const split = splitArtistNames(fallback);
  return split.map((name) => ({ name }));
}

function canOpenArtist(name?: string): boolean {
  if (!name) return false;
  return !IGNORED_ARTISTS.has(name.trim().toLowerCase());
}

interface ArtworkImgProps {
  src?: string;
  alt?: string;
  className?: string;
  loading?: 'lazy' | 'eager';
  fallbackKind?: 'music' | 'radio' | 'artist';
  iconSize?: number;
}

const ArtworkImg: React.FC<ArtworkImgProps> = ({
  src,
  alt = '',
  className,
  loading = 'lazy',
  fallbackKind = 'music',
  iconSize = 20,
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div className={className ? `${className} ios-art-fallback` : 'ios-art-fallback'}>
        {fallbackKind === 'radio' ? (
          <Radio size={iconSize} />
        ) : fallbackKind === 'artist' ? (
          <Mic2 size={iconSize} />
        ) : (
          <Music2 size={iconSize} />
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      className={className}
      loading={loading}
      onError={() => setFailed(true)}
    />
  );
};

export const MobileApp: React.FC = () => {
  const [persisted, setPersisted] = useState<StandalonePersistedState>(() => loadMobileState());
  const lang: MobileLang = persisted.lang;
  const ru = lang === 'ru';
  const storefront: StandaloneStorefront = persisted.storefront;

  const [mode, setMode] = useState<RunMode>('standalone');
  const [apiBase, setApiBase] = useState('');
  const [tab, setTab] = useState<Tab>('home');
  const [sub, setSub] = useState<SubView>({ kind: 'root' });
  const [home, setHome] = useState<HomeData | null>(null);
  const [homeFilter, setHomeFilter] = useState('');
  const [loading, setLoading] = useState(true);

  // Radio state
  const [radioStations, setRadioStations] = useState<RadioStationItem[]>([]);
  const [radioQuery, setRadioQuery] = useState('');
  const [radioLoading, setRadioLoading] = useState(false);

  // Library / Detail state
  const [localTracks, setLocalTracks] = useState<Track[]>([]);
  const [navTracks, setNavTracks] = useState<Track[]>([]);
  const [navQuery, setNavQuery] = useState('');
  const [navLoading, setNavLoading] = useState(false);
  const [navStatus, setNavStatus] = useState('');
  const [bridgePlaylists, setBridgePlaylists] = useState<PlaylistSummary[]>([]);
  const [bridgeAlbums, setBridgeAlbums] = useState<AlbumSummary[]>([]);
  const [bridgeArtists, setBridgeArtists] = useState<ArtistSummary[]>([]);
  const [bridgeLiked, setBridgeLiked] = useState<Track[]>([]);
  const [bridgeHistory, setBridgeHistory] = useState<Track[]>([]);
  const [albumDetail, setAlbumDetail] = useState<AlbumDetail | null>(null);
  const [playlistDetail, setPlaylistDetail] = useState<PlaylistDetail | null>(null);
  const [artistDetail, setArtistDetail] = useState<ArtistDetail | null>(null);
  const [subLoading, setSubLoading] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [playlistPickerOpen, setPlaylistPickerOpen] = useState(false);
  const [isInstalled] = useState(() => isRunningStandalonePwa());

  // Settings draft fields
  const [navUrlDraft, setNavUrlDraft] = useState(persisted.navidrome.url);
  const [navUserDraft, setNavUserDraft] = useState(persisted.navidrome.username);
  const [navPassDraft, setNavPassDraft] = useState(persisted.navidrome.password);
  const [bridgeDraft, setBridgeDraft] = useState(persisted.bridgeUrl);
  const [settingsNote, setSettingsNote] = useState('');

  // Search state
  const [query, setQuery] = useState('');
  const [searchFilter, setSearchFilter] = useState<string>('all');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);

  // Audio & video playback state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const playReqRef = useRef(0);
  const [queue, setQueue] = useState<Track[]>([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('off');
  const [autoplay, setAutoplay] = useState(true);
  const [streamKind, setStreamKind] = useState<StreamSourceKind>('none');
  const [streamResolving, setStreamResolving] = useState(false);
  const [streamError, setStreamError] = useState('');
  const [videoIdForEmbed, setVideoIdForEmbed] = useState<string | null>(null);
  const [videoLoading, setVideoLoading] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<SheetMode>('art');
  const [palette, setPalette] = useState<Palette>(DEFAULT_PALETTE);
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [smoothTime, setSmoothTime] = useState(0);

  const lyricsPaneRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const userScrolledAtRef = useRef(0);

  const currentTrack =
    currentIndex >= 0 && currentIndex < queue.length ? queue[currentIndex] : null;

  const likedTracks = mode === 'bridge' ? bridgeLiked : persisted.likedTracks;
  const historyTracks = mode === 'bridge' ? bridgeHistory : persisted.historyTracks;
  const likedIds = useMemo(
    () => new Set(likedTracks.map((t) => t.videoId)),
    [likedTracks]
  );

  const updatePersisted = useCallback(
    (updater: (prev: StandalonePersistedState) => StandalonePersistedState) => {
      setPersisted((prev) => {
        const next = updater(prev);
        saveMobileState(next);
        return next;
      });
    },
    []
  );

  const bridgeGet = useCallback(
    async <T,>(path: string): Promise<T> => {
      const r = await fetch(`${apiBase}${path}`);
      if (!r.ok) throw new Error(`${r.status}`);
      return (await r.json()) as T;
    },
    [apiBase]
  );

  // Adaptive solid palette
  useEffect(() => {
    const r = document.documentElement;
    r.style.setProperty('--accent', palette.accent);
    r.style.setProperty('--sheet-bg', palette.bg);
    r.style.setProperty('--sheet-surface', palette.surface);
  }, [palette]);

  // Initial mode detection + Home load (0ms standalone on github.io)
  const loadInitial = useCallback(
    async (sf: StandaloneStorefront, lng: MobileLang, bridgeUrl: string) => {
      setLoading(true);
      const bridgedHome = await probePcBridge(bridgeUrl, 1500);
      if (bridgedHome) {
        const base = normalizeBridgeUrl(bridgeUrl);
        setMode('bridge');
        setApiBase(base);
        setHome(bridgedHome);
        if (bridgedHome.authenticated) {
          setBridgeLiked(bridgedHome.likedTracks);
        }
        setLoading(false);
        return;
      }
      setMode('standalone');
      setApiBase('');
      try {
        const data = await fetchItunesHome(sf, lng);
        setHome(data);
      } catch {
        setHome({ shelves: [], likedTracks: [], authenticated: false });
      }
      setLoading(false);
    },
    []
  );

  useEffect(() => {
    void loadInitial(storefront, lang, persisted.bridgeUrl);
    void listLocalTracks().then(setLocalTracks);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load radio stations once on Radio tab open; debounce searches and restore top stations only when cleared
  const radioLoadedOnceRef = useRef(false);
  useEffect(() => {
    if (tab !== 'radio') return;
    const q = radioQuery.trim();
    if (!q && radioLoadedOnceRef.current && radioStations.length > 0) return;
    const timer = window.setTimeout(() => {
      setRadioLoading(true);
      const req = q ? searchRadioStations(q, 30) : fetchTopRadioStations(40);
      void req
        .then((list) => {
          setRadioStations(list);
          if (!q) radioLoadedOnceRef.current = true;
        })
        .finally(() => setRadioLoading(false));
    }, q ? 360 : 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [radioQuery, tab]);

  // Dedicated debounced Navidrome search so typing never unmounts the input / closes iOS keyboard
  useEffect(() => {
    if (sub.kind !== 'navidrome') return;
    const timer = window.setTimeout(() => {
      setNavLoading(true);
      void fetchNavidromeTracks(persisted.navidrome, navQuery)
        .then(setNavTracks)
        .finally(() => setNavLoading(false));
    }, navQuery.trim() ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [sub.kind, persisted.navidrome, navQuery]);

  // Subview data loader
  useEffect(() => {
    if (sub.kind === 'root' || sub.kind === 'settings' || sub.kind === 'localPlaylist' || sub.kind === 'navidrome') return;
    setSubLoading(true);
    const done = () => setSubLoading(false);

    if (sub.kind === 'local') {
      void listLocalTracks().then(setLocalTracks).finally(done);
      return;
    }
    if (mode === 'bridge') {
      if (sub.kind === 'liked') {
        void bridgeGet<Track[]>('/api/liked').then(setBridgeLiked).catch(() => setBridgeLiked([])).finally(done);
      } else if (sub.kind === 'history') {
        void bridgeGet<Track[]>('/api/history').then(setBridgeHistory).catch(() => setBridgeHistory([])).finally(done);
      } else if (sub.kind === 'playlists') {
        void bridgeGet<PlaylistSummary[]>('/api/playlists').then(setBridgePlaylists).catch(() => setBridgePlaylists([])).finally(done);
      } else if (sub.kind === 'albums') {
        void bridgeGet<AlbumSummary[]>('/api/albums').then(setBridgeAlbums).catch(() => setBridgeAlbums([])).finally(done);
      } else if (sub.kind === 'artists') {
        void bridgeGet<ArtistSummary[]>('/api/artists').then(setBridgeArtists).catch(() => setBridgeArtists([])).finally(done);
      } else if (sub.kind === 'album') {
        setAlbumDetail(null);
        void bridgeGet<AlbumDetail>(`/api/album/${encodeURIComponent(sub.id)}`).then(setAlbumDetail).catch(() => null).finally(done);
      } else if (sub.kind === 'playlist') {
        setPlaylistDetail(null);
        void bridgeGet<PlaylistDetail>(`/api/playlist/${encodeURIComponent(sub.id)}`).then(setPlaylistDetail).catch(() => null).finally(done);
      } else if (sub.kind === 'artist') {
        setArtistDetail(null);
        void bridgeGet<ArtistDetail>(`/api/artist/${encodeURIComponent(sub.id)}`).then(setArtistDetail).catch(() => null).finally(done);
      }
      return;
    }

    // Standalone mode subviews
    if (sub.kind === 'album') {
      setAlbumDetail(null);
      void fetchItunesAlbumDetail(sub.id, storefront).then(setAlbumDetail).catch(() => null).finally(done);
    } else if (sub.kind === 'artist') {
      setArtistDetail(null);
      void fetchItunesArtistDetail(sub.id, storefront).then(setArtistDetail).catch(() => null).finally(done);
    } else {
      done();
    }
  }, [sub, mode, storefront, bridgeGet]);

  // Search debounce
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setSearchLoading(true);
      if (mode === 'bridge') {
        const qs = new URLSearchParams({ q });
        if (searchFilter !== 'all') qs.set('filter', searchFilter);
        void bridgeGet<SearchResults>(`/api/search?${qs.toString()}`)
          .then(setSearchResults)
          .catch(() => setSearchResults(null))
          .finally(() => setSearchLoading(false));
      } else {
        void searchItunes(q, storefront, searchFilter)
          .then(setSearchResults)
          .catch(() => setSearchResults(null))
          .finally(() => setSearchLoading(false));
      }
    }, 320);
    return () => window.clearTimeout(timer);
  }, [query, searchFilter, mode, storefront, bridgeGet]);

  // Palette + Lyrics + MediaSession metadata on track change
  useEffect(() => {
    if (!currentTrack) {
      setPalette(DEFAULT_PALETTE);
      setLyrics(null);
      setVideoIdForEmbed(null);
      return;
    }
    let cancelled = false;
    void extractMobilePalette(
      currentTrack.thumbnail,
      mode,
      apiBase,
      `${currentTrack.title}|${currentTrack.artists[0]?.name || ''}`
    ).then((p) => {
      if (!cancelled) setPalette(p);
    });

    if (currentTrack.source !== 'radio') {
      setLyricsLoading(true);
      const loader =
        mode === 'bridge'
          ? bridgeGet<LyricsResult>(
              `/api/lyrics?${new URLSearchParams({
                videoId: currentTrack.videoId,
                title: currentTrack.title,
                artist: currentTrack.artists.map((a) => a.name).join(', '),
                duration: String(currentTrack.durationSec || 0),
              }).toString()}`
            )
          : fetchStandaloneLyrics(currentTrack);
      void loader
        .then((res) => {
          if (!cancelled) setLyrics(res);
        })
        .catch(() => {
          if (!cancelled) setLyrics(null);
        })
        .finally(() => {
          if (!cancelled) setLyricsLoading(false);
        });
    } else {
      setLyrics(null);
      setLyricsLoading(false);
    }

    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: currentTrack.title,
          artist: currentTrack.artists.map((a) => a.name).join(', ') || 'Velora',
          album: currentTrack.album?.name || 'Velora',
          artwork: currentTrack.thumbnail
            ? [{ src: currentTrack.thumbnail, sizes: '600x600', type: 'image/jpeg' }]
            : [],
        });
      } catch {
        // ignore
      }
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTrack?.videoId, mode, apiBase]);

  // Smooth clock for karaoke lyrics
  useEffect(() => {
    if (!sheetOpen || sheetMode !== 'lyrics') {
      setSmoothTime(currentTime);
      return;
    }
    let raf = 0;
    const loop = () => {
      setSmoothTime(audioRef.current?.currentTime ?? currentTime);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [sheetOpen, sheetMode, currentTime]);

  // Resolve YouTube embed ID when switching to Video mode
  useEffect(() => {
    if (!sheetOpen || sheetMode !== 'video' || !currentTrack) return;
    // Always pause <audio> BEFORE checking cached videoIdForEmbed so audio and iframe never overlap
    audioRef.current?.pause();
    if (videoIdForEmbed) return;
    let cancelled = false;
    setVideoLoading(true);
    void findYouTubeVideoId(currentTrack, 4000)
      .then((id) => {
        if (!cancelled) setVideoIdForEmbed(id);
      })
      .finally(() => {
        if (!cancelled) setVideoLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sheetOpen, sheetMode, currentTrack, videoIdForEmbed]);

  const recordHistory = useCallback(
    (track: Track) => {
      if (track.source === 'radio') return;
      updatePersisted((prev) => ({
        ...prev,
        historyTracks: [
          track,
          ...prev.historyTracks.filter((t) => t.videoId !== track.videoId),
        ].slice(0, 120),
      }));
    },
    [updatePersisted]
  );

  const startAudio = useCallback(
    async (track: Track) => {
      const audio = audioRef.current;
      if (!audio) return;
      const reqId = ++playReqRef.current;
      try {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      } catch {
        // ignore
      }
      setStreamError('');
      setVideoIdForEmbed(null);
      setCurrentTime(0);
      setDuration(track.durationSec || 0);
      recordHistory(track);

      // Bridge mode direct stream
      if (mode === 'bridge' && track.source !== 'local' && track.source !== 'radio' && track.source !== 'navidrome') {
        setStreamResolving(false);
        setStreamKind('full');
        audio.src = `${apiBase}/api/stream/${encodeURIComponent(track.videoId)}`;
        audio.currentTime = 0;
        void audio.play().catch(() => {});
        return;
      }

      // Immediate fast-path for local, radio, navidrome
      if (track.source === 'radio' && track.streamUrl) {
        setStreamResolving(false);
        setStreamKind('radio');
        audio.src = track.streamUrl;
        void audio.play().catch(() => {
          if (reqId !== playReqRef.current) return;
          setStreamError(ru ? 'Поток радио недоступен' : 'Radio stream unavailable');
        });
        return;
      }
      if (track.source === 'navidrome') {
        let streamSrc = track.streamUrl || '';
        if (!streamSrc && persisted.navidrome?.url && persisted.navidrome?.username && persisted.navidrome?.password) {
          try {
            const rawId = track.videoId.startsWith('nav:') ? track.videoId.slice(4) : track.videoId;
            streamSrc = buildSubsonicUrl(persisted.navidrome, 'stream.view', { id: rawId });
          } catch {
            streamSrc = '';
          }
        }
        setStreamResolving(false);
        if (!streamSrc) {
          setStreamKind('none');
          setStreamError(
            ru
              ? 'Введите пароль Navidrome в настройках, чтобы слушать этот трек'
              : 'Enter your Navidrome password in Settings to play this track'
          );
          return;
        }
        setStreamKind('navidrome');
        audio.src = streamSrc;
        void audio.play().catch(() => {
          if (reqId !== playReqRef.current) return;
          setStreamError(ru ? 'Не удалось открыть поток Navidrome' : 'Navidrome stream failed');
        });
        return;
      }

      setStreamResolving(true);
      setStreamKind('none');
      const resolved = await resolveFullStream(track, 3500);
      if (reqId !== playReqRef.current) return;
      setStreamResolving(false);
      if (resolved.youtubeVideoId) setVideoIdForEmbed(resolved.youtubeVideoId);

      if (!resolved.url) {
        setStreamKind('none');
        setStreamError(ru ? 'Аудиопоток недоступен — попробуйте видео' : 'Audio unavailable — try Video mode');
        return;
      }
      setStreamKind(resolved.source);
      audio.src = resolved.url;
      audio.currentTime = 0;
      void audio.play().catch(() => {
        if (reqId !== playReqRef.current) return;
        // Fallback once to preview if full proxy URL rejected by WebKit
        if (resolved.source === 'full' && track.previewUrl) {
          setStreamKind('preview');
          audio.src = track.previewUrl;
          void audio.play().catch(() => {
            if (reqId !== playReqRef.current) return;
            setStreamError(ru ? 'Нажмите Play для запуска' : 'Tap Play to start');
          });
        } else {
          setStreamError(ru ? 'Нажмите Play для запуска' : 'Tap Play to start');
        }
      });
    },
    [mode, apiBase, recordHistory, ru, persisted.navidrome]
  );

  const fetchRadioMore = useCallback(
    async (seedId: string) => {
      if (mode !== 'bridge') return;
      try {
        const radio = await bridgeGet<Track[]>(`/api/radio/${encodeURIComponent(seedId)}`);
        setQueue((prev) => {
          const seen = new Set(prev.map((t) => t.videoId));
          const fresh = radio.filter((t) => !seen.has(t.videoId));
          return fresh.length ? [...prev, ...fresh] : prev;
        });
      } catch {
        // ignore
      }
    },
    [mode, bridgeGet]
  );

  const playTrack = useCallback(
    (track: Track, list?: Track[], idx?: number, forceShuffle = false) => {
      if (list && list.length > 0) {
        if (shuffle || forceShuffle) {
          const rest = list
            .filter((t) => t.videoId !== track.videoId)
            .sort(() => Math.random() - 0.5);
          setQueue([track, ...rest]);
          setCurrentIndex(0);
        } else {
          setQueue(list);
          setCurrentIndex(
            idx !== undefined
              ? idx
              : Math.max(0, list.findIndex((t) => t.videoId === track.videoId))
          );
        }
      } else {
        setQueue([track]);
        setCurrentIndex(0);
      }
      if (sheetMode === 'video') setSheetMode('art');
      void startAudio(track);
      if ((!list || list.length <= 2) && autoplay && mode === 'bridge') {
        void fetchRadioMore(track.videoId);
      }
    },
    [shuffle, autoplay, mode, startAudio, fetchRadioMore, sheetMode]
  );

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    if (sheetOpen && sheetMode === 'video') {
      setSheetMode('art');
    }
    if (audio.paused) void audio.play().catch(() => {});
    else audio.pause();
  }, [currentTrack, sheetOpen, sheetMode]);

  const handleNext = useCallback(
    (fromEnd = false) => {
      if (!queue.length) return;
      if (fromEnd && repeat === 'one') {
        if (audioRef.current) {
          audioRef.current.currentTime = 0;
          void audioRef.current.play().catch(() => {});
        }
        return;
      }
      if (currentIndex + 1 < queue.length) {
        const ni = currentIndex + 1;
        setCurrentIndex(ni);
        void startAudio(queue[ni]);
        if (queue.length - ni <= 2 && autoplay && mode === 'bridge') {
          void fetchRadioMore(queue[ni].videoId);
        }
      } else if (repeat === 'all') {
        setCurrentIndex(0);
        void startAudio(queue[0]);
      } else if (autoplay && currentTrack && mode === 'bridge') {
        void fetchRadioMore(currentTrack.videoId);
      }
    },
    [queue, currentIndex, repeat, autoplay, currentTrack, mode, startAudio, fetchRadioMore]
  );

  const handlePrev = useCallback(() => {
    if (!queue.length) return;
    if ((audioRef.current?.currentTime ?? 0) > 3) {
      if (audioRef.current) audioRef.current.currentTime = 0;
      return;
    }
    const pi = currentIndex > 0 ? currentIndex - 1 : repeat === 'all' ? queue.length - 1 : 0;
    setCurrentIndex(pi);
    void startAudio(queue[pi]);
  }, [queue, currentIndex, repeat, startAudio]);

  const seek = useCallback((sec: number) => {
    if (audioRef.current) {
      audioRef.current.currentTime = Math.max(0, sec);
      setCurrentTime(Math.max(0, sec));
      setSmoothTime(Math.max(0, sec));
    }
  }, []);

  const toggleLike = useCallback(
    async (track?: Track) => {
      const t = track || currentTrack;
      if (!t || t.source === 'radio') return;
      if (mode === 'bridge') {
        const was = bridgeLiked.some((x) => x.videoId === t.videoId);
        setBridgeLiked((prev) =>
          was ? prev.filter((x) => x.videoId !== t.videoId) : [t, ...prev]
        );
        try {
          await fetch(`${apiBase}/api/like`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ videoId: t.videoId, rating: was ? 'INDIFFERENT' : 'LIKE' }),
          });
        } catch {
          // ignore
        }
        return;
      }
      updatePersisted((prev) => {
        const exists = prev.likedTracks.some((x) => x.videoId === t.videoId);
        return {
          ...prev,
          likedTracks: exists
            ? prev.likedTracks.filter((x) => x.videoId !== t.videoId)
            : [t, ...prev.likedTracks],
        };
      });
    },
    [currentTrack, mode, apiBase, bridgeLiked, updatePersisted]
  );

  const openArtist = useCallback((name: string, id?: string) => {
    const clean = name.trim();
    if (!canOpenArtist(clean)) return;
    setSheetOpen(false);
    const cleanId = (id || '').trim();
    setSub({ kind: 'artist', id: cleanId && !cleanId.startsWith('nav:') ? cleanId : `lookup:${clean}` });
  }, []);

  // Wire iOS Lock Screen & Dynamic Island controls
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler('play', togglePlay);
      navigator.mediaSession.setActionHandler('pause', togglePlay);
      navigator.mediaSession.setActionHandler('previoustrack', handlePrev);
      navigator.mediaSession.setActionHandler('nexttrack', () => handleNext(false));
      navigator.mediaSession.setActionHandler('seekto', (d) => {
        if (typeof d.seekTime === 'number') seek(d.seekTime);
      });
    } catch {
      // ignore
    }
  }, [togglePlay, handlePrev, handleNext, seek]);

  const activeLineIndex = useMemo(() => {
    if (!lyrics?.synced || !lyrics.lines.length) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.lines.length; i++) {
      if (smoothTime >= lyrics.lines[i].startTime - 0.08) idx = i;
      else break;
    }
    return idx;
  }, [lyrics, smoothTime]);

  useEffect(() => {
    if (!sheetOpen || sheetMode !== 'lyrics' || activeLineIndex < 0) return;
    if (Date.now() - userScrolledAtRef.current < 3800) return;
    const container = lyricsPaneRef.current;
    const el = lineRefs.current[activeLineIndex];
    if (!container || !el) return;
    container.scrollTo({
      top: Math.max(0, el.offsetTop - container.clientHeight * 0.34 + el.clientHeight / 2),
      behavior: 'smooth',
    });
  }, [activeLineIndex, sheetOpen, sheetMode]);

  // Derived standalone Albums / Artists from saved library
  const standaloneAlbums = useMemo<MobileAlbumSummary[]>(() => {
    const map = new Map<string, MobileAlbumSummary>();
    for (const t of [...persisted.likedTracks, ...persisted.historyTracks]) {
      if (!t.album?.id || !t.album.name) continue;
      if (map.has(t.album.id)) continue;
      map.set(t.album.id, {
        browseId: t.album.id,
        title: t.album.name,
        artist: t.artists[0]?.name || '',
        artistId: t.artists[0]?.id,
        thumbnail: t.thumbnail,
      });
    }
    return Array.from(map.values());
  }, [persisted.likedTracks, persisted.historyTracks]);

  const standaloneArtists = useMemo<ArtistSummary[]>(() => {
    const map = new Map<string, ArtistSummary>();
    for (const t of [...persisted.likedTracks, ...persisted.historyTracks]) {
      const ar = t.artists[0];
      if (!ar || !canOpenArtist(ar.name)) continue;
      const key = ar.id || `lookup:${encodeURIComponent(ar.name)}`;
      if (map.has(key)) continue;
      map.set(key, {
        browseId: key,
        name: ar.name,
        thumbnail: t.thumbnail,
      });
    }
    return Array.from(map.values());
  }, [persisted.likedTracks, persisted.historyTracks]);

  const renderArtistLinks = (artists?: ArtistRef[], fallback?: string, className = 'ios-artist-link') => {
    const list = normalizeDisplayArtists(artists, fallback);
    if (!list.length) return fallback || '';
    return list.map((ar, idx) => (
      <React.Fragment key={`${ar.name}-${idx}`}>
        {idx > 0 && ', '}
        {canOpenArtist(ar.name) ? (
          <button
            type="button"
            className={className}
            onClick={(e) => {
              e.stopPropagation();
              openArtist(ar.name, ar.id);
            }}
          >
            {ar.name}
          </button>
        ) : (
          <span>{ar.name}</span>
        )}
      </React.Fragment>
    ));
  };

  const openCard = (item: MobileMediaCardItem, shelfItems: MobileMediaCardItem[]) => {
    if (item.kind === 'track' || item.kind === 'video') {
      if (!item.videoId) return;
      const track: Track = {
        videoId: item.videoId,
        title: item.title,
        artists: item.artists ?? [{ name: item.subtitle || '' }],
        durationSec: item.durationSec ?? 0,
        durationText: item.durationText ?? '',
        thumbnail: item.thumbnail,
        previewUrl: item.previewUrl,
        streamUrl: item.streamUrl,
        source: item.source,
      };
      const ctx = shelfItems
        .filter((it) => it.videoId)
        .map((it) => ({
          videoId: it.videoId!,
          title: it.title,
          artists: it.artists ?? [{ name: it.subtitle || '' }],
          durationSec: it.durationSec ?? 0,
          durationText: it.durationText ?? '',
          thumbnail: it.thumbnail,
          previewUrl: it.previewUrl,
          streamUrl: it.streamUrl,
          source: it.source,
        }));
      playTrack(track, ctx);
    } else if (item.kind === 'album' && item.browseId) {
      setSub({ kind: 'album', id: item.browseId });
    } else if (item.kind === 'artist' && item.browseId) {
      setSub({ kind: 'artist', id: item.browseId });
    } else if (item.kind === 'playlist' && (item.browseId || item.playlistId)) {
      setSub({ kind: 'playlist', id: item.browseId || item.playlistId! });
    }
  };

  const handleImportFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || !files.length) return;
    setImportBusy(true);
    try {
      await importLocalAudioFiles(files);
      setLocalTracks(await listLocalTracks());
    } finally {
      setImportBusy(false);
      e.target.value = '';
    }
  };

  const handleDeleteLocal = async (videoId: string) => {
    await deleteLocalTrack(videoId);
    setLocalTracks((prev) => prev.filter((t) => t.videoId !== videoId));
  };

  const handleCreatePlaylist = () => {
    const title = newPlaylistName.trim();
    if (!title) return;
    const pl: LocalPlaylist = {
      id: `pl:${Date.now().toString(36)}`,
      title,
      tracks: [],
      createdAt: Date.now(),
    };
    updatePersisted((prev) => ({ ...prev, customPlaylists: [pl, ...prev.customPlaylists] }));
    setNewPlaylistName('');
  };

  const addTrackToPlaylist = (playlistId: string, track: Track) => {
    updatePersisted((prev) => ({
      ...prev,
      customPlaylists: prev.customPlaylists.map((pl) =>
        pl.id === playlistId && !pl.tracks.some((t) => t.videoId === track.videoId)
          ? { ...pl, tracks: [...pl.tracks, track] }
          : pl
      ),
    }));
    setPlaylistPickerOpen(false);
  };

  const handleStorefrontChange = async (sf: StandaloneStorefront) => {
    updatePersisted((prev) => ({ ...prev, storefront: sf }));
    if (mode === 'standalone') {
      setLoading(true);
      const data = await fetchItunesHome(sf, lang).catch(() => ({ shelves: [], likedTracks: [], authenticated: false }));
      setHome(data);
      setLoading(false);
    }
  };

  const handleSaveNavidrome = async () => {
    const cfg = {
      url: navUrlDraft.trim().replace(/\/+$/, ''),
      username: navUserDraft.trim(),
      password: navPassDraft,
    };
    updatePersisted((prev) => ({ ...prev, navidrome: cfg }));
    if (!cfg.url) {
      setNavStatus(ru ? 'Настройки очищены' : 'Settings cleared');
      return;
    }
    if (typeof window !== 'undefined' && window.location.protocol === 'https:' && /^http:\/\//i.test(cfg.url)) {
      setNavStatus(
        ru
          ? 'HTTPS-страница блокирует http:// — укажите https:// адрес Navidrome'
          : 'HTTPS page blocks http:// — use an https:// Navidrome URL'
      );
      return;
    }
    setNavStatus(ru ? 'Проверка…' : 'Testing…');
    const ok = await testNavidromeConnection(cfg);
    setNavStatus(
      ok
        ? ru ? 'Подключено' : 'Connected'
        : ru ? 'Ошибка подключения' : 'Connection failed'
    );
  };

  const handleApplyBridge = async () => {
    const clean = normalizeBridgeUrl(bridgeDraft);
    updatePersisted((prev) => ({ ...prev, bridgeUrl: clean }));
    setSettingsNote(ru ? 'Подключаемся…' : 'Connecting…');
    await loadInitial(storefront, lang, clean);
    setSettingsNote(
      clean
        ? ru ? 'Режим обновлён' : 'Mode updated'
        : ru ? 'Автономный облачный режим' : 'Standalone Cloud Mode'
    );
  };

  const renderTrackList = (
    tracks: Track[],
    options?: { removableLocal?: boolean; removeFromPlaylistId?: string; onSelectTrack?: (track: Track, index: number) => void }
  ) => (
    <div className="ios-track-list">
      {tracks.map((t, i) => {
        const isCurrent = currentTrack?.videoId === t.videoId;
        const isLiked = likedIds.has(t.videoId);
        return (
          <div
            key={`${t.videoId}-${i}`}
            className={`ios-track-row ${isCurrent ? 'active' : ''}`}
            onClick={() => {
              if (options?.onSelectTrack) options.onSelectTrack(t, i);
              else if (isCurrent) togglePlay();
              else playTrack(t, tracks, i);
            }}
          >
            <div className="ios-track-art-wrap">
              <ArtworkImg
                src={t.thumbnail}
                fallbackKind={t.source === 'radio' ? 'radio' : 'music'}
                iconSize={18}
              />
              {isCurrent && (
                <div className="ios-track-active-overlay">
                  <span className={`ios-eq-bars ${playing ? '' : 'paused'}`}>
                    <span />
                    <span />
                    <span />
                  </span>
                </div>
              )}
            </div>
            <div className="ios-track-meta">
              <div className="ios-track-title">{t.title}</div>
              <div className="ios-track-sub">
                {t.source === 'radio' || t.source === 'local'
                  ? t.artists[0]?.name || (t.source === 'local' ? (ru ? 'Локальный файл' : 'Local File') : 'Radio')
                  : renderArtistLinks(t.artists)}
              </div>
            </div>
            {options?.removableLocal ? (
              <button
                type="button"
                className="ios-icon-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleDeleteLocal(t.videoId);
                }}
                aria-label={ru ? 'Удалить' : 'Delete'}
              >
                <Trash2 size={17} />
              </button>
            ) : options?.removeFromPlaylistId ? (
              <button
                type="button"
                className="ios-icon-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  const pid = options.removeFromPlaylistId!;
                  updatePersisted((prev) => ({
                    ...prev,
                    customPlaylists: prev.customPlaylists.map((pl) =>
                      pl.id === pid
                        ? { ...pl, tracks: pl.tracks.filter((x) => x.videoId !== t.videoId) }
                        : pl
                    ),
                  }));
                }}
                aria-label={ru ? 'Убрать' : 'Remove'}
              >
                <X size={17} />
              </button>
            ) : t.source !== 'radio' ? (
              <button
                type="button"
                className={`ios-icon-btn ${isLiked ? 'liked' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  void toggleLike(t);
                }}
                aria-label={ru ? 'Лайк' : 'Like'}
              >
                <Heart size={17} fill={isLiked ? 'currentColor' : 'none'} />
              </button>
            ) : (
              <span className="ios-live-dot" aria-label="Live" />
            )}
          </div>
        );
      })}
    </div>
  );

  const renderShelf = (shelf: Shelf, hero = false) => (
    <section key={shelf.id} className="ios-section">
      <h2 className="ios-section-title">{shelf.title}</h2>
      <div className="ios-rail">
        {(shelf.items as MobileMediaCardItem[]).map((item) => (
          <div
            key={item.id}
            className={hero ? 'ios-hero-card' : 'ios-card'}
            onClick={() => openCard(item, shelf.items as MobileMediaCardItem[])}
          >
            <div className={`ios-card-art ${item.kind === 'artist' ? 'round' : ''}`}>
              <ArtworkImg
                src={item.thumbnail}
                fallbackKind={item.kind === 'artist' ? 'artist' : 'music'}
                iconSize={24}
              />
            </div>
            <div className="ios-card-title">{item.title}</div>
            <div className="ios-card-sub">
              {item.kind === 'artist'
                ? item.subtitle
                : renderArtistLinks(item.artists, item.subtitle)}
            </div>
          </div>
        ))}
      </div>
    </section>
  );

  const homeTracks = useMemo(() => {
    const list = home?.likedTracks ?? [];
    const q = homeFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artists.some((a) => a.name.toLowerCase().includes(q))
    );
  }, [home?.likedTracks, homeFilter]);

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const smoothPct = duration > 0 ? Math.min(100, (smoothTime / duration) * 100) : 0;
  const activeSourceText = sourceLabel(streamKind, lang, streamResolving);
  const currentLocalPlaylist =
    sub.kind === 'localPlaylist'
      ? persisted.customPlaylists.find((p) => p.id === sub.id) || null
      : null;

  return (
    <div className="ios-shell">
      <audio
        ref={audioRef}
        playsInline
        preload="auto"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            setDuration(e.currentTarget.duration);
          }
        }}
        onEnded={() => handleNext(true)}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.m4a,.flac,.wav,.ogg"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => void handleImportFiles(e)}
      />

      <main className="ios-scroll">
        {sub.kind !== 'root' ? (
          <div>
            <button
              type="button"
              className="ios-back-btn"
              onClick={() => setSub({ kind: 'root' })}
            >
              <ChevronLeft size={22} />
              <span>{ru ? 'Назад' : 'Back'}</span>
            </button>

            {subLoading ? (
              <div className="ios-skel" style={{ height: 240 }} />
            ) : sub.kind === 'liked' ? (
              <>
                <h1 className="ios-large-title" style={{ marginBottom: 16 }}>
                  {ru ? 'Любимые треки' : 'Liked Songs'}
                </h1>
                {likedTracks.length > 0 && (
                  <div className="ios-actions-row">
                    <button
                      type="button"
                      className="ios-btn-primary"
                      onClick={() => playTrack(likedTracks[0], likedTracks, 0)}
                    >
                      <Play size={16} fill="currentColor" /> {ru ? 'Слушать' : 'Play'}
                    </button>
                    <button
                      type="button"
                      className="ios-btn-secondary"
                      onClick={() => {
                        setShuffle(true);
                        const i = Math.floor(Math.random() * likedTracks.length);
                        playTrack(likedTracks[i], likedTracks, i, true);
                      }}
                    >
                      <Shuffle size={16} /> {ru ? 'Перемешать' : 'Shuffle'}
                    </button>
                  </div>
                )}
                {likedTracks.length ? renderTrackList(likedTracks) : (
                  <div className="ios-empty">
                    {ru ? 'Отметьте треки сердцем — они сохранятся на iPhone' : 'Tap the heart on any track to save it here'}
                  </div>
                )}
              </>
            ) : sub.kind === 'history' ? (
              <>
                <h1 className="ios-large-title" style={{ marginBottom: 16 }}>
                  {ru ? 'Недавние' : 'Recently Played'}
                </h1>
                {historyTracks.length ? renderTrackList(historyTracks) : (
                  <div className="ios-empty">{ru ? 'История прослушиваний пуста' : 'No listening history yet'}</div>
                )}
              </>
            ) : sub.kind === 'local' ? (
              <>
                <h1 className="ios-large-title" style={{ marginBottom: 14 }}>
                  {ru ? 'Файлы iPhone' : 'Offline Files'}
                </h1>
                <button
                  type="button"
                  className="ios-btn-primary"
                  style={{ width: '100%', marginBottom: 16 }}
                  onClick={() => fileInputRef.current?.click()}
                  disabled={importBusy}
                >
                  <FolderOpen size={17} />
                  {importBusy
                    ? ru ? 'Импорт…' : 'Importing…'
                    : ru ? 'Добавить аудио с iPhone (.mp3, .m4a, .flac)' : 'Import audio from Files (.mp3, .m4a, .flac)'}
                </button>
                {localTracks.length ? renderTrackList(localTracks, { removableLocal: true }) : (
                  <div className="ios-empty">
                    {ru
                      ? 'Файлы сохраняются в памяти браузера и играют без интернета и ПК'
                      : 'Imported tracks are stored offline on this iPhone with no PC needed'}
                  </div>
                )}
              </>
            ) : sub.kind === 'navidrome' ? (
              <>
                <h1 className="ios-large-title" style={{ marginBottom: 14 }}>Navidrome</h1>
                {!persisted.navidrome.url ? (
                  <div className="ios-empty">
                    <p>{ru ? 'Укажите HTTPS-адрес вашего Navidrome / Subsonic сервера в настройках' : 'Configure your HTTPS Navidrome / Subsonic server in Settings'}</p>
                    <button
                      type="button"
                      className="ios-btn-secondary"
                      style={{ width: '100%', marginTop: 12 }}
                      onClick={() => setSub({ kind: 'settings' })}
                    >
                      <Settings size={16} /> {ru ? 'Открыть настройки' : 'Open Settings'}
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="ios-search-wrap">
                      <Search size={16} />
                      <input
                        type="search"
                        className="ios-search-input"
                        placeholder={ru ? 'Поиск в Navidrome' : 'Search Navidrome'}
                        value={navQuery}
                        onChange={(e) => setNavQuery(e.target.value)}
                      />
                    </div>
                    {navLoading ? (
                      <div className="ios-skel" style={{ height: 200 }} />
                    ) : navTracks.length ? (
                      renderTrackList(navTracks)
                    ) : (
                      <div className="ios-empty">{ru ? 'Треки не найдены' : 'No tracks found'}</div>
                    )}
                  </>
                )}
              </>
            ) : sub.kind === 'playlists' ? (
              <>
                <h1 className="ios-large-title" style={{ marginBottom: 14 }}>
                  {ru ? 'Плейлисты' : 'Playlists'}
                </h1>
                {mode === 'bridge' && bridgePlaylists.length > 0 && (
                  <div className="ios-grid" style={{ marginBottom: 20 }}>
                    {bridgePlaylists.map((pl) => (
                      <div
                        key={pl.browseId}
                        className="ios-card"
                        onClick={() => setSub({ kind: 'playlist', id: pl.browseId })}
                      >
                        <div className="ios-card-art">
                          <ArtworkImg src={pl.thumbnail} iconSize={24} />
                        </div>
                        <div className="ios-card-title">{pl.title}</div>
                        <div className="ios-card-sub">{pl.subtitle}</div>
                      </div>
                    ))}
                  </div>
                )}
                <div className="ios-inline-form">
                  <input
                    type="text"
                    className="ios-text-input"
                    placeholder={ru ? 'Новый плейлист' : 'New playlist name'}
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleCreatePlaylist()}
                  />
                  <button
                    type="button"
                    className="ios-btn-primary ios-btn-compact"
                    onClick={handleCreatePlaylist}
                  >
                    <Plus size={18} />
                  </button>
                </div>
                {persisted.customPlaylists.length ? (
                  <div className="ios-menu-list">
                    {persisted.customPlaylists.map((pl) => (
                      <button
                        key={pl.id}
                        type="button"
                        className="ios-menu-item"
                        onClick={() => setSub({ kind: 'localPlaylist', id: pl.id })}
                      >
                        <span className="ios-menu-left">
                          <ListMusic size={19} />
                          <span>{pl.title}</span>
                        </span>
                        <span className="ios-menu-right">
                          {pl.tracks.length}
                          <ChevronRight size={17} />
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="ios-empty">
                    {ru ? 'Создайте плейлист и добавляйте треки прямо с плеера' : 'Create a playlist and add tracks from Now Playing'}
                  </div>
                )}
              </>
            ) : sub.kind === 'localPlaylist' && currentLocalPlaylist ? (
              <>
                <div className="ios-detail-row-head">
                  <h1 className="ios-large-title">{currentLocalPlaylist.title}</h1>
                  <button
                    type="button"
                    className="ios-icon-btn"
                    onClick={() => {
                      updatePersisted((prev) => ({
                        ...prev,
                        customPlaylists: prev.customPlaylists.filter((p) => p.id !== currentLocalPlaylist.id),
                      }));
                      setSub({ kind: 'playlists' });
                    }}
                    aria-label={ru ? 'Удалить плейлист' : 'Delete playlist'}
                  >
                    <Trash2 size={18} />
                  </button>
                </div>
                {currentLocalPlaylist.tracks.length > 0 && (
                  <div className="ios-actions-row">
                    <button
                      type="button"
                      className="ios-btn-primary"
                      onClick={() => playTrack(currentLocalPlaylist.tracks[0], currentLocalPlaylist.tracks, 0)}
                    >
                      <Play size={16} fill="currentColor" /> {ru ? 'Слушать' : 'Play'}
                    </button>
                    <button
                      type="button"
                      className="ios-btn-secondary"
                      onClick={() => {
                        setShuffle(true);
                        const i = Math.floor(Math.random() * currentLocalPlaylist.tracks.length);
                        playTrack(currentLocalPlaylist.tracks[i], currentLocalPlaylist.tracks, i, true);
                      }}
                    >
                      <Shuffle size={16} /> {ru ? 'Перемешать' : 'Shuffle'}
                    </button>
                  </div>
                )}
                {currentLocalPlaylist.tracks.length
                  ? renderTrackList(currentLocalPlaylist.tracks, { removeFromPlaylistId: currentLocalPlaylist.id })
                  : <div className="ios-empty">{ru ? 'В плейлисте пока нет треков' : 'No tracks in this playlist yet'}</div>}
              </>
            ) : sub.kind === 'albums' ? (
              <>
                <h1 className="ios-large-title" style={{ marginBottom: 16 }}>
                  {ru ? 'Альбомы' : 'Albums'}
                </h1>
                {(() => {
                  const list = mode === 'bridge' ? bridgeAlbums : standaloneAlbums;
                  return list.length ? (
                    <div className="ios-grid">
                      {(list as MobileAlbumSummary[]).map((al) => (
                        <div
                          key={al.browseId}
                          className="ios-card"
                          onClick={() => setSub({ kind: 'album', id: al.browseId })}
                        >
                          <div className="ios-card-art">
                            <ArtworkImg src={al.thumbnail} iconSize={24} />
                          </div>
                          <div className="ios-card-title">{al.title}</div>
                          <div className="ios-card-sub">
                            {renderArtistLinks(al.artist ? [{ name: al.artist, id: al.artistId }] : [], al.artist)}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="ios-empty">{ru ? 'Альбомы появятся после лайков и прослушиваний' : 'Albums appear here from your likes and history'}</div>
                  );
                })()}
              </>
            ) : sub.kind === 'artists' ? (
              <>
                <h1 className="ios-large-title" style={{ marginBottom: 16 }}>
                  {ru ? 'Исполнители' : 'Artists'}
                </h1>
                {(() => {
                  const list = mode === 'bridge' ? bridgeArtists : standaloneArtists;
                  return list.length ? (
                    <div className="ios-grid">
                      {list.map((ar) => (
                        <div
                          key={ar.browseId}
                          className="ios-card"
                          onClick={() => setSub({ kind: 'artist', id: ar.browseId })}
                        >
                          <div className="ios-card-art round">
                            <ArtworkImg src={ar.thumbnail} fallbackKind="artist" iconSize={24} />
                          </div>
                          <div className="ios-card-title" style={{ textAlign: 'center' }}>
                            {ar.name}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="ios-empty">{ru ? 'Исполнители появятся из ваших треков' : 'Artists appear here from your tracks'}</div>
                  );
                })()}
              </>
            ) : sub.kind === 'settings' ? (
              <>
                <h1 className="ios-large-title" style={{ marginBottom: 16 }}>
                  {ru ? 'Настройки' : 'Settings'}
                </h1>

                <section className="ios-settings-group">
                  <h2 className="ios-section-title">{ru ? 'Приложение' : 'App'}</h2>
                  <div className="ios-menu-list">
                    <div className="ios-setting-row">
                      <span>{ru ? 'Язык' : 'Language'}</span>
                      <div className="ios-seg">
                        <button
                          type="button"
                          className={lang === 'ru' ? 'active' : ''}
                          onClick={() => updatePersisted((p) => ({ ...p, lang: 'ru' }))}
                        >
                          RU
                        </button>
                        <button
                          type="button"
                          className={lang === 'en' ? 'active' : ''}
                          onClick={() => updatePersisted((p) => ({ ...p, lang: 'en' }))}
                        >
                          EN
                        </button>
                      </div>
                    </div>
                    <div className="ios-setting-row">
                      <span>{ru ? 'Каталог (страна)' : 'Storefront'}</span>
                      <select
                        className="ios-select"
                        value={storefront}
                        onChange={(e) => void handleStorefrontChange(e.target.value as StandaloneStorefront)}
                      >
                        {STOREFRONTS.map((sf) => (
                          <option key={sf.code} value={sf.code}>{sf.label}</option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      className="ios-menu-item"
                      onClick={() => updatePersisted((p) => ({ ...p, showRomanization: !p.showRomanization }))}
                    >
                      <span>{ru ? 'Транслитерация текста' : 'Lyric romanization'}</span>
                      <span className={persisted.showRomanization ? 'ios-accent-text' : 'ios-muted-text'}>
                        {persisted.showRomanization ? (ru ? 'Вкл' : 'On') : (ru ? 'Выкл' : 'Off')}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="ios-menu-item"
                      onClick={() => setInstallOpen(true)}
                    >
                      <span className="ios-menu-left">
                        <Download size={18} />
                        <span>{ru ? 'Установить на iPhone' : 'Install on iPhone'}</span>
                      </span>
                      <ChevronRight size={17} />
                    </button>
                  </div>
                </section>

                <section className="ios-settings-group">
                  <h2 className="ios-section-title">Navidrome / Subsonic</h2>
                  <div className="ios-form-card">
                    <input
                      type="url"
                      className="ios-text-input"
                      placeholder="https://music.example.com"
                      value={navUrlDraft}
                      onChange={(e) => setNavUrlDraft(e.target.value)}
                    />
                    <input
                      type="text"
                      className="ios-text-input"
                      placeholder={ru ? 'Логин' : 'Username'}
                      value={navUserDraft}
                      onChange={(e) => setNavUserDraft(e.target.value)}
                    />
                    <input
                      type="password"
                      className="ios-text-input"
                      placeholder={ru ? 'Пароль' : 'Password'}
                      value={navPassDraft}
                      onChange={(e) => setNavPassDraft(e.target.value)}
                    />
                    <button
                      type="button"
                      className="ios-btn-secondary"
                      style={{ width: '100%' }}
                      onClick={() => void handleSaveNavidrome()}
                    >
                      {ru ? 'Сохранить и проверить' : 'Save & Test'}
                    </button>
                    {navStatus && <div className="ios-form-note">{navStatus}</div>}
                  </div>
                </section>

                <section className="ios-settings-group">
                  <h2 className="ios-section-title">{ru ? 'Мост к ПК (необязательно)' : 'PC Bridge (optional)'}</h2>
                  <div className="ios-form-card">
                    <div className="ios-form-note" style={{ textAlign: 'left' }}>
                      {mode === 'bridge'
                        ? (ru ? `Подключён ПК: ${apiBase || 'локальный сервер'}` : `Connected to PC: ${apiBase || 'local server'}`)
                        : (ru ? 'Активен автономный облачный режим (ПК не нужен)' : 'Standalone Cloud Mode active (no PC required)')}
                    </div>
                    <input
                      type="url"
                      className="ios-text-input"
                      placeholder="http://192.168.1.10:3456"
                      value={bridgeDraft}
                      onChange={(e) => setBridgeDraft(e.target.value)}
                    />
                    <button
                      type="button"
                      className="ios-btn-secondary"
                      style={{ width: '100%' }}
                      onClick={() => void handleApplyBridge()}
                    >
                      {ru ? 'Применить' : 'Apply'}
                    </button>
                    {settingsNote && <div className="ios-form-note">{settingsNote}</div>}
                  </div>
                </section>
              </>
            ) : sub.kind === 'album' && albumDetail ? (
              <>
                <div className="ios-detail-head">
                  <ArtworkImg src={albumDetail.thumbnail} className="ios-detail-cover" loading="eager" iconSize={44} />
                  <h1 className="ios-detail-title">{albumDetail.title}</h1>
                  <div className="ios-detail-sub">
                    {renderArtistLinks(albumDetail.artists)}
                    {albumDetail.year ? ` · ${albumDetail.year}` : ''}
                  </div>
                </div>
                <div className="ios-actions-row">
                  <button
                    type="button"
                    className="ios-btn-primary"
                    onClick={() =>
                      albumDetail.tracks[0] &&
                      playTrack(albumDetail.tracks[0], albumDetail.tracks, 0)
                    }
                  >
                    <Play size={16} fill="currentColor" /> {ru ? 'Слушать' : 'Play'}
                  </button>
                  <button
                    type="button"
                    className="ios-btn-secondary"
                    onClick={() => {
                      setShuffle(true);
                      if (albumDetail.tracks.length) {
                        const i = Math.floor(Math.random() * albumDetail.tracks.length);
                        playTrack(albumDetail.tracks[i], albumDetail.tracks, i, true);
                      }
                    }}
                  >
                    <Shuffle size={16} /> {ru ? 'Перемешать' : 'Shuffle'}
                  </button>
                </div>
                {renderTrackList(albumDetail.tracks)}
              </>
            ) : sub.kind === 'playlist' && playlistDetail ? (
              <>
                <div className="ios-detail-head">
                  <ArtworkImg src={playlistDetail.thumbnail} className="ios-detail-cover" loading="eager" iconSize={44} />
                  <h1 className="ios-detail-title">{playlistDetail.title}</h1>
                  <div className="ios-detail-sub">
                    {playlistDetail.author} · {playlistDetail.tracks.length}
                  </div>
                </div>
                <div className="ios-actions-row">
                  <button
                    type="button"
                    className="ios-btn-primary"
                    onClick={() =>
                      playlistDetail.tracks[0] &&
                      playTrack(playlistDetail.tracks[0], playlistDetail.tracks, 0)
                    }
                  >
                    <Play size={16} fill="currentColor" /> {ru ? 'Слушать' : 'Play'}
                  </button>
                  <button
                    type="button"
                    className="ios-btn-secondary"
                    onClick={() => {
                      setShuffle(true);
                      if (playlistDetail.tracks.length) {
                        const i = Math.floor(Math.random() * playlistDetail.tracks.length);
                        playTrack(playlistDetail.tracks[i], playlistDetail.tracks, i, true);
                      }
                    }}
                  >
                    <Shuffle size={16} /> {ru ? 'Перемешать' : 'Shuffle'}
                  </button>
                </div>
                {renderTrackList(playlistDetail.tracks)}
              </>
            ) : sub.kind === 'artist' && artistDetail ? (
              <>
                <div className="ios-detail-head">
                  <ArtworkImg
                    src={artistDetail.thumbnail}
                    className="ios-detail-cover round"
                    loading="eager"
                    fallbackKind="artist"
                    iconSize={44}
                  />
                  <h1 className="ios-detail-title">{artistDetail.name}</h1>
                  {artistDetail.subscribers && (
                    <div className="ios-detail-sub">{artistDetail.subscribers}</div>
                  )}
                </div>
                {artistDetail.topTracks.length > 0 && (
                  <section className="ios-section">
                    <h2 className="ios-section-title">{ru ? 'Популярные треки' : 'Top Songs'}</h2>
                    {renderTrackList(artistDetail.topTracks.slice(0, 12))}
                  </section>
                )}
                {artistDetail.albums.length > 0 && (
                  <section className="ios-section">
                    <h2 className="ios-section-title">{ru ? 'Альбомы' : 'Albums'}</h2>
                    <div className="ios-rail">
                      {artistDetail.albums.map((al) => (
                        <div
                          key={al.browseId}
                          className="ios-card"
                          onClick={() => setSub({ kind: 'album', id: al.browseId })}
                        >
                          <div className="ios-card-art">
                            <ArtworkImg src={al.thumbnail} iconSize={24} />
                          </div>
                          <div className="ios-card-title">{al.title}</div>
                          <div className="ios-card-sub">{al.year || (ru ? 'Альбом' : 'Album')}</div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </>
            ) : (
              <div className="ios-empty">{ru ? 'Не удалось загрузить раздел' : 'Could not load this page'}</div>
            )}
          </div>
        ) : tab === 'home' ? (
          <>
            <div className="ios-header">
              <h1 className="ios-large-title">{ru ? 'Слушать сейчас' : 'Listen Now'}</h1>
              {!isInstalled && (
                <button
                  type="button"
                  className="ios-header-btn"
                  onClick={() => setInstallOpen(true)}
                  aria-label={ru ? 'Установить на iPhone' : 'Install on iPhone'}
                >
                  <Download size={18} />
                </button>
              )}
            </div>
            {loading ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="ios-skel" style={{ height: 220 }} />
                <div className="ios-skel" style={{ height: 180 }} />
              </div>
            ) : (
              <>
                {home?.shelves.slice(0, 5).map((shelf, i) => renderShelf(shelf, i === 0))}
                {homeTracks.length > 0 && (
                  <section className="ios-section">
                    <h2 className="ios-section-title">
                      {home?.authenticated
                        ? ru ? 'Ваши треки и лайки' : 'Your Likes'
                        : ru ? 'Треки дня' : 'Top Picks'}
                    </h2>
                    <div className="ios-search-wrap">
                      <Search size={16} />
                      <input
                        type="search"
                        className="ios-search-input"
                        placeholder={ru ? 'Фильтр по трекам' : 'Filter tracks'}
                        value={homeFilter}
                        onChange={(e) => setHomeFilter(e.target.value)}
                      />
                    </div>
                    <div className="ios-actions-row">
                      <button
                        type="button"
                        className="ios-btn-primary"
                        onClick={() => homeTracks[0] && playTrack(homeTracks[0], homeTracks, 0)}
                      >
                        <Play size={16} fill="currentColor" /> {ru ? 'Слушать' : 'Play'}
                      </button>
                      <button
                        type="button"
                        className="ios-btn-secondary"
                        onClick={() => {
                          setShuffle(true);
                          const i = Math.floor(Math.random() * homeTracks.length);
                          playTrack(homeTracks[i], homeTracks, i, true);
                        }}
                      >
                        <Shuffle size={16} /> {ru ? 'Перемешать' : 'Shuffle'}
                      </button>
                    </div>
                    {renderTrackList(homeTracks)}
                  </section>
                )}
              </>
            )}
          </>
        ) : tab === 'radio' ? (
          <>
            <div className="ios-header">
              <h1 className="ios-large-title">{ru ? 'Радио' : 'Radio'}</h1>
            </div>
            <div className="ios-search-wrap">
              <Search size={16} />
              <input
                type="search"
                className="ios-search-input"
                placeholder={ru ? 'Поиск станции по названию' : 'Search radio stations'}
                value={radioQuery}
                onChange={(e) => setRadioQuery(e.target.value)}
              />
            </div>
            {radioLoading ? (
              <div className="ios-skel" style={{ height: 260 }} />
            ) : radioStations.length ? (
              renderTrackList(radioStations.map(radioStationToTrack))
            ) : (
              <div className="ios-empty">{ru ? 'Станции не найдены' : 'No stations found'}</div>
            )}
          </>
        ) : tab === 'search' ? (
          <>
            <div className="ios-header">
              <h1 className="ios-large-title">{ru ? 'Поиск' : 'Search'}</h1>
            </div>
            <div className="ios-search-wrap">
              <Search size={16} />
              <input
                type="search"
                className="ios-search-input"
                placeholder={ru ? 'Исполнитель, трек или альбом' : 'Artist, song, or album'}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div className="ios-chips">
              {(
                [
                  ['all', ru ? 'Все' : 'All'],
                  ['songs', ru ? 'Треки' : 'Songs'],
                  ['albums', ru ? 'Альбомы' : 'Albums'],
                  ['artists', ru ? 'Артисты' : 'Artists'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`ios-chip ${searchFilter === id ? 'active' : ''}`}
                  onClick={() => setSearchFilter(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            {searchLoading ? (
              <div className="ios-skel" style={{ height: 220 }} />
            ) : !searchResults ? (
              <div className="ios-empty">
                {ru ? 'Введите запрос для поиска' : 'Search songs, albums, and artists'}
              </div>
            ) : (
              <>
                {searchResults.tracks.length > 0 && (
                  <section className="ios-section">
                    <h2 className="ios-section-title">{ru ? 'Треки' : 'Songs'}</h2>
                    {renderTrackList(searchResults.tracks)}
                  </section>
                )}
                {searchResults.albums.length > 0 && (
                  <section className="ios-section">
                    <h2 className="ios-section-title">{ru ? 'Альбомы' : 'Albums'}</h2>
                    <div className="ios-grid">
                      {(searchResults.albums as MobileAlbumSummary[]).slice(0, 8).map((al) => (
                        <div
                          key={al.browseId}
                          className="ios-card"
                          onClick={() => setSub({ kind: 'album', id: al.browseId })}
                        >
                          <div className="ios-card-art">
                            <ArtworkImg src={al.thumbnail} iconSize={24} />
                          </div>
                          <div className="ios-card-title">{al.title}</div>
                          <div className="ios-card-sub">
                            {renderArtistLinks(al.artist ? [{ name: al.artist, id: al.artistId }] : [], al.artist)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
                {searchResults.artists.length > 0 && (
                  <section className="ios-section">
                    <h2 className="ios-section-title">{ru ? 'Исполнители' : 'Artists'}</h2>
                    <div className="ios-grid">
                      {searchResults.artists.slice(0, 8).map((ar) => (
                        <div
                          key={ar.browseId}
                          className="ios-card"
                          onClick={() => setSub({ kind: 'artist', id: ar.browseId })}
                        >
                          <div className="ios-card-art round">
                            <ArtworkImg src={ar.thumbnail} fallbackKind="artist" iconSize={24} />
                          </div>
                          <div className="ios-card-title" style={{ textAlign: 'center' }}>
                            {ar.name}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <div className="ios-header">
              <h1 className="ios-large-title">{ru ? 'Медиатека' : 'Library'}</h1>
              <button
                type="button"
                className="ios-header-btn"
                onClick={() => setSub({ kind: 'settings' })}
                aria-label={ru ? 'Настройки' : 'Settings'}
              >
                <Settings size={18} />
              </button>
            </div>
            <div className="ios-menu-list">
              <button type="button" className="ios-menu-item" onClick={() => setSub({ kind: 'liked' })}>
                <span className="ios-menu-left"><Heart size={19} /> <span>{ru ? 'Любимые треки' : 'Liked Songs'}</span></span>
                <span className="ios-menu-right">{likedTracks.length || ''}<ChevronRight size={17} /></span>
              </button>
              <button type="button" className="ios-menu-item" onClick={() => setSub({ kind: 'history' })}>
                <span className="ios-menu-left"><Clock size={19} /> <span>{ru ? 'Недавние' : 'Recently Played'}</span></span>
                <ChevronRight size={17} />
              </button>
              <button type="button" className="ios-menu-item" onClick={() => setSub({ kind: 'local' })}>
                <span className="ios-menu-left"><FolderOpen size={19} /> <span>{ru ? 'Файлы iPhone' : 'Offline Files'}</span></span>
                <span className="ios-menu-right">{localTracks.length || ''}<ChevronRight size={17} /></span>
              </button>
              <button type="button" className="ios-menu-item" onClick={() => setSub({ kind: 'playlists' })}>
                <span className="ios-menu-left"><ListMusic size={19} /> <span>{ru ? 'Плейлисты' : 'Playlists'}</span></span>
                <ChevronRight size={17} />
              </button>
              <button type="button" className="ios-menu-item" onClick={() => setSub({ kind: 'albums' })}>
                <span className="ios-menu-left"><Disc3 size={19} /> <span>{ru ? 'Альбомы' : 'Albums'}</span></span>
                <ChevronRight size={17} />
              </button>
              <button type="button" className="ios-menu-item" onClick={() => setSub({ kind: 'artists' })}>
                <span className="ios-menu-left"><Mic2 size={19} /> <span>{ru ? 'Исполнители' : 'Artists'}</span></span>
                <ChevronRight size={17} />
              </button>
              <button type="button" className="ios-menu-item" onClick={() => setSub({ kind: 'navidrome' })}>
                <span className="ios-menu-left"><Server size={19} /> <span>Navidrome</span></span>
                <ChevronRight size={17} />
              </button>
              <button type="button" className="ios-menu-item" onClick={() => setSub({ kind: 'settings' })}>
                <span className="ios-menu-left"><Settings size={19} /> <span>{ru ? 'Настройки и установка' : 'Settings & Install'}</span></span>
                <ChevronRight size={17} />
              </button>
            </div>
          </>
        )}
      </main>

      {/* Solid Mini-Player */}
      {currentTrack && (
        <div className="ios-mini-player" onClick={() => setSheetOpen(true)}>
          <ArtworkImg
            src={currentTrack.thumbnail}
            className="ios-mini-art"
            loading="eager"
            fallbackKind={currentTrack.source === 'radio' ? 'radio' : 'music'}
            iconSize={18}
          />
          <div className="ios-mini-meta">
            <div className="ios-mini-title">{currentTrack.title}</div>
            <div className="ios-mini-sub">
              {currentTrack.artists.map((a) => a.name).join(', ')}
            </div>
          </div>
          <div className="ios-mini-btns" onClick={(e) => e.stopPropagation()}>
            <button type="button" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>
              {playing ? (
                <Pause size={21} fill="currentColor" />
              ) : (
                <Play size={21} fill="currentColor" style={{ marginLeft: 2 }} />
              )}
            </button>
            <button type="button" onClick={() => handleNext(false)} aria-label="Next">
              <SkipForward size={20} fill="currentColor" />
            </button>
          </div>
          <div className="ios-mini-progress">
            <div className="ios-mini-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        </div>
      )}

      {/* Solid Bottom Tab Bar: Home, Radio, Search, Library */}
      <nav className="ios-tabbar" aria-label={ru ? 'Вкладки' : 'Tabs'}>
        {(
          [
            ['home', ru ? 'Главная' : 'Home', Home],
            ['radio', ru ? 'Радио' : 'Radio', Radio],
            ['search', ru ? 'Поиск' : 'Search', Search],
            ['library', ru ? 'Медиатека' : 'Library', Library],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            className={`ios-tab-btn ${tab === id && sub.kind === 'root' ? 'active' : ''}`}
            onClick={() => {
              setTab(id);
              setSub({ kind: 'root' });
            }}
          >
            <Icon size={22} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {/* Install on iPhone Guide Modal */}
      {installOpen && (
        <div className="ios-modal-backdrop" onClick={() => setInstallOpen(false)}>
          <div className="ios-modal" role="dialog" aria-label="Install on iPhone" onClick={(e) => e.stopPropagation()}>
            <div className="ios-modal-head">
              <h2 className="ios-modal-title">{ru ? 'Velora на iPhone' : 'Install Velora on iPhone'}</h2>
              <button type="button" className="ios-icon-btn" onClick={() => setInstallOpen(false)} aria-label="Close">
                <X size={20} />
              </button>
            </div>
            <div className="ios-install-steps">
              <div className="ios-install-step">
                <span className="ios-step-icon"><Share size={18} /></span>
                <span>{ru ? 'Нажмите кнопку «Поделиться» внизу Safari' : 'Tap the Share button at the bottom of Safari'}</span>
              </div>
              <div className="ios-install-step">
                <span className="ios-step-icon"><Plus size={18} /></span>
                <span>{ru ? 'Выберите «На экран «Домой»»' : 'Select “Add to Home Screen”'}</span>
              </div>
            </div>
            <button type="button" className="ios-btn-primary" style={{ width: '100%' }} onClick={() => setInstallOpen(false)}>
              {ru ? 'Понятно' : 'Got it'}
            </button>
          </div>
        </div>
      )}

      {/* Add to Playlist Modal */}
      {playlistPickerOpen && currentTrack && (
        <div className="ios-modal-backdrop" onClick={() => setPlaylistPickerOpen(false)}>
          <div className="ios-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ios-modal-head">
              <h2 className="ios-modal-title">{ru ? 'Добавить в плейлист' : 'Add to playlist'}</h2>
              <button type="button" className="ios-icon-btn" onClick={() => setPlaylistPickerOpen(false)}>
                <X size={20} />
              </button>
            </div>
            <div className="ios-inline-form">
              <input
                type="text"
                className="ios-text-input"
                placeholder={ru ? 'Новый плейлист' : 'New playlist'}
                value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
              />
              <button
                type="button"
                className="ios-btn-primary ios-btn-compact"
                onClick={() => {
                  const title = newPlaylistName.trim();
                  if (!title) return;
                  const pl: LocalPlaylist = {
                    id: `pl:${Date.now().toString(36)}`,
                    title,
                    tracks: [currentTrack],
                    createdAt: Date.now(),
                  };
                  updatePersisted((prev) => ({ ...prev, customPlaylists: [pl, ...prev.customPlaylists] }));
                  setNewPlaylistName('');
                  setPlaylistPickerOpen(false);
                }}
              >
                <Plus size={18} />
              </button>
            </div>
            {persisted.customPlaylists.length > 0 && (
              <div className="ios-menu-list" style={{ marginBottom: 0 }}>
                {persisted.customPlaylists.map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    className="ios-menu-item"
                    onClick={() => addTrackToPlaylist(pl.id, currentTrack)}
                  >
                    <span>{pl.title}</span>
                    <Plus size={17} />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Fullscreen Now Playing Sheet (solid intentional backdrop) */}
      {sheetOpen && currentTrack && (
        <div className="ios-player-sheet" role="dialog" aria-label={ru ? 'Плеер' : 'Now Playing'}>
          <div className="ios-sheet-grabber" onClick={() => setSheetOpen(false)} />
          <div className="ios-sheet-topbar">
            <button
              type="button"
              className="ios-sheet-btn"
              onClick={() => setSheetOpen(false)}
              aria-label={ru ? 'Свернуть' : 'Close'}
            >
              <ChevronDown size={22} />
            </button>
            {activeSourceText && (
              <span className="ios-source-label">{activeSourceText}</span>
            )}
            <button
              type="button"
              className="ios-sheet-btn"
              onClick={() => setPlaylistPickerOpen(true)}
              aria-label={ru ? 'В плейлист' : 'Add to playlist'}
            >
              <Plus size={18} />
            </button>
          </div>

          <div className="ios-sheet-body">
            {sheetMode === 'art' ? (
              <div className="ios-sheet-art-stage">
                <div className={`ios-sheet-art ${playing ? '' : 'paused'}`}>
                  <ArtworkImg
                    src={currentTrack.thumbnail}
                    alt={currentTrack.title}
                    loading="eager"
                    fallbackKind={currentTrack.source === 'radio' ? 'radio' : 'music'}
                    iconSize={56}
                  />
                </div>
                {streamError && <div className="ios-stream-error">{streamError}</div>}
              </div>
            ) : sheetMode === 'video' ? (
              <div className="ios-sheet-video-stage">
                {videoLoading ? (
                  <div className="ios-empty">{ru ? 'Поиск видео…' : 'Finding video…'}</div>
                ) : videoIdForEmbed ? (
                  <iframe
                    className="ios-yt-embed"
                    src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoIdForEmbed)}?playsinline=1&autoplay=1&rel=0`}
                    title={currentTrack.title}
                    allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                    allowFullScreen
                  />
                ) : (
                  <div className="ios-empty">{ru ? 'Видео для этого трека не найдено' : 'No video found for this track'}</div>
                )}
              </div>
            ) : sheetMode === 'lyrics' ? (
              <div className="ios-lyrics-wrap">
                <div className="ios-lyrics-toolbar">
                  <button
                    type="button"
                    className={`ios-rom-toggle ${persisted.showRomanization ? 'active' : ''}`}
                    onClick={() => updatePersisted((p) => ({ ...p, showRomanization: !p.showRomanization }))}
                  >
                    <Languages size={15} />
                    <span>{ru ? 'Транслит' : 'Romanize'}</span>
                  </button>
                </div>
                <div
                  ref={lyricsPaneRef}
                  className="ios-lyrics-pane"
                  onTouchMove={() => {
                    userScrolledAtRef.current = Date.now();
                  }}
                >
                  {lyricsLoading ? (
                    <div className="ios-empty">{ru ? 'Загрузка текста…' : 'Loading lyrics…'}</div>
                  ) : !lyrics || !lyrics.lines.length ? (
                    <div className="ios-empty">{ru ? 'Текст не найден' : 'Lyrics unavailable'}</div>
                  ) : lyrics.synced ? (
                    lyrics.lines.map((line, i) => {
                      if (line.isInstrumental) return null;
                      const isActive = i === activeLineIndex;
                      const isPast = activeLineIndex >= 0 && i < activeLineIndex;
                      const rom = persisted.showRomanization ? romanizeLine(line.text) : null;
                      return (
                        <button
                          key={`${line.startTime}-${i}`}
                          ref={(el) => {
                            lineRefs.current[i] = el;
                          }}
                          type="button"
                          className={`ios-lyric-line ${isActive ? 'active' : isPast ? 'past' : 'upcoming'}`}
                          onClick={() => {
                            userScrolledAtRef.current = 0;
                            seek(line.startTime);
                          }}
                        >
                          <span className="ios-lyric-text">
                            {isActive && line.words.length > 0
                              ? line.words.map((w, wi) => (
                                  <span
                                    key={wi}
                                    className={`ios-lyric-word ${smoothTime >= w.startTime ? 'sung' : ''}`}
                                  >
                                    {w.text}
                                  </span>
                                ))
                              : line.text}
                          </span>
                          {rom && <span className="ios-lyric-rom">{rom}</span>}
                        </button>
                      );
                    })
                  ) : (
                    lyrics.lines.map((line, i) => {
                      const rom = persisted.showRomanization ? romanizeLine(line.text) : null;
                      return (
                        <div key={i} className="ios-lyric-line plain">
                          <span className="ios-lyric-text">{line.text}</span>
                          {rom && <span className="ios-lyric-rom">{rom}</span>}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
              <div className="ios-queue-pane">
                <div className="ios-queue-head">
                  <span>{ru ? 'Далее в очереди' : 'Up Next'}</span>
                  <button
                    type="button"
                    className={`ios-mode-btn ${autoplay ? 'active' : ''}`}
                    style={{ width: 'auto', padding: '0 10px', gap: 5, fontSize: 13 }}
                    onClick={() => setAutoplay(!autoplay)}
                  >
                    <InfinityIcon size={16} /> {ru ? 'Авто' : 'Auto'}
                  </button>
                </div>
                {renderTrackList(queue.slice(currentIndex + 1), {
                  onSelectTrack: (t, i) => {
                    const targetIdx = currentIndex + 1 + i;
                    setCurrentIndex(targetIdx);
                    void startAudio(t);
                  },
                })}
              </div>
            )}

            <div>
              <div className="ios-sheet-meta">
                <div style={{ minWidth: 0 }}>
                  <h2 className="ios-sheet-title">{currentTrack.title}</h2>
                  <div className="ios-sheet-artist">
                    {currentTrack.source === 'radio' || currentTrack.source === 'local'
                      ? currentTrack.artists.map((a) => a.name).join(', ')
                      : renderArtistLinks(currentTrack.artists, undefined, 'ios-sheet-artist-link')}
                  </div>
                </div>
                {currentTrack.source !== 'radio' && (
                  <button
                    type="button"
                    className="ios-sheet-btn"
                    style={likedIds.has(currentTrack.videoId) ? { color: '#FA243C' } : undefined}
                    onClick={() => void toggleLike()}
                    aria-label={ru ? 'Лайк' : 'Like'}
                  >
                    <Heart
                      size={20}
                      fill={likedIds.has(currentTrack.videoId) ? 'currentColor' : 'none'}
                    />
                  </button>
                )}
              </div>

              {sheetMode !== 'video' && (
                <>
                  <div
                    className="ios-scrubber"
                    onClick={(e) => {
                      if (!duration) return;
                      const r = e.currentTarget.getBoundingClientRect();
                      seek(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration);
                    }}
                  >
                    <div className="ios-scrubber-rail">
                      <div className="ios-scrubber-fill" style={{ width: `${smoothPct}%` }} />
                    </div>
                  </div>
                  <div className="ios-times">
                    <span>{currentTrack.source === 'radio' ? 'LIVE' : formatTime(smoothTime)}</span>
                    <span>
                      {currentTrack.source === 'radio'
                        ? ''
                        : `-${formatTime(Math.max(0, duration - smoothTime))}`}
                    </span>
                  </div>

                  <div className="ios-transport">
                    <button
                      type="button"
                      onClick={() => setShuffle(!shuffle)}
                      style={{ color: shuffle ? '#FA243C' : '#A1A1AA' }}
                      aria-label={ru ? 'Перемешать' : 'Shuffle'}
                    >
                      <Shuffle size={21} />
                    </button>
                    <button type="button" onClick={handlePrev} aria-label={ru ? 'Предыдущий' : 'Previous'}>
                      <SkipBack size={30} fill="currentColor" />
                    </button>
                    <button
                      type="button"
                      className="play"
                      onClick={togglePlay}
                      aria-label={playing ? 'Pause' : 'Play'}
                    >
                      {playing ? (
                        <Pause size={30} fill="currentColor" />
                      ) : (
                        <Play size={30} fill="currentColor" style={{ marginLeft: 3 }} />
                      )}
                    </button>
                    <button type="button" onClick={() => handleNext(false)} aria-label={ru ? 'Следующий' : 'Next'}>
                      <SkipForward size={30} fill="currentColor" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
                      }
                      style={{ color: repeat !== 'off' ? '#FA243C' : '#A1A1AA' }}
                      aria-label={ru ? 'Повтор' : 'Repeat'}
                    >
                      {repeat === 'one' ? <Repeat1 size={21} /> : <Repeat size={21} />}
                    </button>
                  </div>
                </>
              )}

              <div className="ios-sheet-modes">
                <button
                  type="button"
                  className={`ios-mode-btn ${sheetMode === 'art' ? 'active' : ''}`}
                  onClick={() => setSheetMode('art')}
                  aria-label={ru ? 'Обложка' : 'Artwork'}
                >
                  <Music2 size={20} />
                </button>
                {currentTrack.source !== 'radio' && currentTrack.source !== 'local' && (
                  <button
                    type="button"
                    className={`ios-mode-btn ${sheetMode === 'video' ? 'active' : ''}`}
                    onClick={() => {
                      audioRef.current?.pause();
                      setSheetMode('video');
                    }}
                    aria-label={ru ? 'Видео' : 'Video'}
                  >
                    <Tv size={20} />
                  </button>
                )}
                {currentTrack.source !== 'radio' && (
                  <button
                    type="button"
                    className={`ios-mode-btn ${sheetMode === 'lyrics' ? 'active' : ''}`}
                    onClick={() => setSheetMode('lyrics')}
                    aria-label={ru ? 'Текст' : 'Lyrics'}
                  >
                    <MicVocal size={20} />
                  </button>
                )}
                <button
                  type="button"
                  className={`ios-mode-btn ${sheetMode === 'queue' ? 'active' : ''}`}
                  onClick={() => setSheetMode('queue')}
                  aria-label={ru ? 'Очередь' : 'Queue'}
                >
                  <ListMusic size={20} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

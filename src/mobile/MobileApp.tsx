import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Disc3,
  Heart,
  Home,
  Infinity as InfinityIcon,
  Library,
  ListMusic,
  Mic2,
  MicVocal,
  Music2,
  Pause,
  Play,
  Radio,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import type {
  AlbumDetail,
  AlbumSummary,
  ArtistDetail,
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
import { artistText, formatTime } from '../utils/format';

type Tab = 'home' | 'explore' | 'library' | 'search';
type SheetMode = 'art' | 'lyrics' | 'queue';
type SubView =
  | { kind: 'root' }
  | { kind: 'liked' }
  | { kind: 'history' }
  | { kind: 'playlists' }
  | { kind: 'albums' }
  | { kind: 'artists' }
  | { kind: 'album'; id: string }
  | { kind: 'playlist'; id: string }
  | { kind: 'artist'; id: string };

interface Palette {
  accent: string;
  amb1: string;
  amb2: string;
  amb3: string;
}

const DEFAULT_PALETTE: Palette = {
  accent: '#FA243C',
  amb1: '#521A2A',
  amb2: '#1D1830',
  amb3: '#0D0D10',
};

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

async function extractMobilePalette(url?: string): Promise<Palette> {
  if (!url) return DEFAULT_PALETTE;
  try {
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const i = new Image();
      i.crossOrigin = 'anonymous';
      i.onload = () => resolve(i);
      i.onerror = () => resolve(null);
      i.src = `/api/art?url=${encodeURIComponent(url)}`;
    });
    if (!img) return DEFAULT_PALETTE;
    const c = document.createElement('canvas');
    c.width = 36;
    c.height = 36;
    const ctx = c.getContext('2d');
    if (!ctx) return DEFAULT_PALETTE;
    ctx.drawImage(img, 0, 0, 36, 36);
    const { data } = ctx.getImageData(0, 0, 36, 36);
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
    const s = Math.max(0.42, Math.min(0.86, sSum / wSum));
    return {
      accent: hslToHex(h, Math.min(0.92, s + 0.08), 0.6),
      amb1: hslToHex(h, Math.min(0.75, s), 0.32),
      amb2: hslToHex((h + 44) % 360, 0.56, 0.2),
      amb3: hslToHex(h, 0.28, 0.08),
    };
  } catch {
    return DEFAULT_PALETTE;
  }
}

async function apiGet<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status}`);
  return (await r.json()) as T;
}

export const MobileApp: React.FC = () => {
  const [tab, setTab] = useState<Tab>('home');
  const [sub, setSub] = useState<SubView>({ kind: 'root' });
  const [home, setHome] = useState<HomeData | null>(null);
  const [explore, setExplore] = useState<Shelf[]>([]);
  const [homeFilter, setHomeFilter] = useState('');
  const [loading, setLoading] = useState(true);

  // Library / Detail state
  const [likedTracks, setLikedTracks] = useState<Track[]>([]);
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [historyTracks, setHistoryTracks] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [albums, setAlbums] = useState<AlbumSummary[]>([]);
  const [artists, setArtists] = useState<ArtistSummary[]>([]);
  const [albumDetail, setAlbumDetail] = useState<AlbumDetail | null>(null);
  const [playlistDetail, setPlaylistDetail] = useState<PlaylistDetail | null>(null);
  const [artistDetail, setArtistDetail] = useState<ArtistDetail | null>(null);
  const [subLoading, setSubLoading] = useState(false);

  // Search state
  const [query, setQuery] = useState('');
  const [searchFilter, setSearchFilter] = useState<string>('all');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);

  // Audio playback state (real HTMLAudioElement for iOS native AAC + Lock Screen!)
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [queue, setQueue] = useState<Track[]>([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('off');
  const [autoplay, setAutoplay] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<SheetMode>('art');
  const [palette, setPalette] = useState<Palette>(DEFAULT_PALETTE);
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [smoothTime, setSmoothTime] = useState(0);

  const lyricsPaneRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const userScrolledAtRef = useRef(0);

  const currentTrack = currentIndex >= 0 && currentIndex < queue.length ? queue[currentIndex] : null;

  // Apply adaptive palette tokens
  useEffect(() => {
    const r = document.documentElement;
    r.style.setProperty('--accent', palette.accent);
    r.style.setProperty('--amb-1', palette.amb1);
    r.style.setProperty('--amb-2', palette.amb2);
    r.style.setProperty('--amb-3', palette.amb3);
  }, [palette]);

  // Initial data fetch
  useEffect(() => {
    setLoading(true);
    void Promise.allSettled([
      apiGet<HomeData>('/api/home'),
      apiGet<Shelf[]>('/api/explore'),
    ]).then(([h, e]) => {
      if (h.status === 'fulfilled') {
        setHome(h.value);
        if (h.value.authenticated) {
          setLikedIds(new Set(h.value.likedTracks.map((t) => t.videoId)));
        }
      }
      if (e.status === 'fulfilled') setExplore(e.value);
      setLoading(false);
    });
  }, []);

  // Load subview data
  useEffect(() => {
    if (sub.kind === 'root') return;
    setSubLoading(true);
    const done = () => setSubLoading(false);
    if (sub.kind === 'liked') {
      void apiGet<Track[]>('/api/liked')
        .then((list) => {
          setLikedTracks(list);
          setLikedIds(new Set(list.map((t) => t.videoId)));
        })
        .catch(() => setLikedTracks([]))
        .finally(done);
    } else if (sub.kind === 'history') {
      void apiGet<Track[]>('/api/history').then(setHistoryTracks).catch(() => setHistoryTracks([])).finally(done);
    } else if (sub.kind === 'playlists') {
      void apiGet<PlaylistSummary[]>('/api/playlists').then(setPlaylists).catch(() => setPlaylists([])).finally(done);
    } else if (sub.kind === 'albums') {
      void apiGet<AlbumSummary[]>('/api/albums').then(setAlbums).catch(() => setAlbums([])).finally(done);
    } else if (sub.kind === 'artists') {
      void apiGet<ArtistSummary[]>('/api/artists').then(setArtists).catch(() => setArtists([])).finally(done);
    } else if (sub.kind === 'album') {
      setAlbumDetail(null);
      void apiGet<AlbumDetail>(`/api/album/${encodeURIComponent(sub.id)}`).then(setAlbumDetail).catch(() => null).finally(done);
    } else if (sub.kind === 'playlist') {
      setPlaylistDetail(null);
      void apiGet<PlaylistDetail>(`/api/playlist/${encodeURIComponent(sub.id)}`).then(setPlaylistDetail).catch(() => null).finally(done);
    } else if (sub.kind === 'artist') {
      setArtistDetail(null);
      void apiGet<ArtistDetail>(`/api/artist/${encodeURIComponent(sub.id)}`).then(setArtistDetail).catch(() => null).finally(done);
    }
  }, [sub]);

  // Search debounce
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setSearchLoading(true);
      const qs = new URLSearchParams({ q });
      if (searchFilter !== 'all') qs.set('filter', searchFilter);
      void apiGet<SearchResults>(`/api/search?${qs}`)
        .then(setSearchResults)
        .catch(() => setSearchResults(null))
        .finally(() => setSearchLoading(false));
    }, 320);
    return () => window.clearTimeout(timer);
  }, [query, searchFilter]);

  // Palette + Lyrics when current track changes
  useEffect(() => {
    if (!currentTrack) {
      setPalette(DEFAULT_PALETTE);
      setLyrics(null);
      return;
    }
    let cancelled = false;
    void extractMobilePalette(currentTrack.thumbnail).then((p) => {
      if (!cancelled) setPalette(p);
    });
    setLyricsLoading(true);
    const qs = new URLSearchParams({
      videoId: currentTrack.videoId,
      title: currentTrack.title,
      artist: artistText(currentTrack.artists),
      duration: String(currentTrack.durationSec || 0),
    });
    void apiGet<LyricsResult>(`/api/lyrics?${qs}`)
      .then((res) => {
        if (!cancelled) setLyrics(res);
      })
      .catch(() => {
        if (!cancelled) setLyrics(null);
      })
      .finally(() => {
        if (!cancelled) setLyricsLoading(false);
      });

    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: currentTrack.title,
          artist: artistText(currentTrack.artists),
          album: currentTrack.album?.name || 'Sonora',
          artwork: currentTrack.thumbnail
            ? [{ src: currentTrack.thumbnail, sizes: '544x544', type: 'image/jpeg' }]
            : [],
        });
      } catch {
        // ignore
      }
    }
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.videoId]);

  // 60fps smooth clock for mobile karaoke word sweep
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

  const startAudio = useCallback((track: Track) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.src = `/api/stream/${encodeURIComponent(track.videoId)}`;
    audio.currentTime = 0;
    setCurrentTime(0);
    setDuration(track.durationSec || 0);
    void audio.play().catch(() => {});
  }, []);

  const fetchRadioMore = useCallback(async (seedId: string) => {
    try {
      const radio = await apiGet<Track[]>(`/api/radio/${encodeURIComponent(seedId)}`);
      setQueue((prev) => {
        const seen = new Set(prev.map((t) => t.videoId));
        const fresh = radio.filter((t) => !seen.has(t.videoId));
        return fresh.length ? [...prev, ...fresh] : prev;
      });
    } catch {
      // ignore
    }
  }, []);

  const playTrack = useCallback(
    (track: Track, list?: Track[], idx?: number) => {
      if (list && list.length > 0) {
        if (shuffle) {
          const rest = list.filter((t) => t.videoId !== track.videoId).sort(() => Math.random() - 0.5);
          setQueue([track, ...rest]);
          setCurrentIndex(0);
        } else {
          setQueue(list);
          setCurrentIndex(idx !== undefined ? idx : Math.max(0, list.findIndex((t) => t.videoId === track.videoId)));
        }
      } else {
        setQueue([track]);
        setCurrentIndex(0);
      }
      startAudio(track);
      if ((!list || list.length <= 2) && autoplay) {
        void fetchRadioMore(track.videoId);
      }
    },
    [shuffle, autoplay, startAudio, fetchRadioMore]
  );

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    if (audio.paused) void audio.play().catch(() => {});
    else audio.pause();
  }, [currentTrack]);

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
        startAudio(queue[ni]);
        if (queue.length - ni <= 2 && autoplay) void fetchRadioMore(queue[ni].videoId);
      } else if (repeat === 'all') {
        setCurrentIndex(0);
        startAudio(queue[0]);
      } else if (autoplay && currentTrack) {
        void fetchRadioMore(currentTrack.videoId);
      }
    },
    [queue, currentIndex, repeat, autoplay, currentTrack, startAudio, fetchRadioMore]
  );

  const handlePrev = useCallback(() => {
    if (!queue.length) return;
    if ((audioRef.current?.currentTime ?? 0) > 3) {
      if (audioRef.current) audioRef.current.currentTime = 0;
      return;
    }
    const pi = currentIndex > 0 ? currentIndex - 1 : repeat === 'all' ? queue.length - 1 : 0;
    setCurrentIndex(pi);
    startAudio(queue[pi]);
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
      if (!t) return;
      const was = likedIds.has(t.videoId);
      setLikedIds((prev) => {
        const n = new Set(prev);
        if (was) n.delete(t.videoId);
        else n.add(t.videoId);
        return n;
      });
      try {
        await fetch('/api/like', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ videoId: t.videoId, rating: was ? 'INDIFFERENT' : 'LIKE' }),
        });
      } catch {
        // ignore if unauthenticated
      }
    },
    [currentTrack, likedIds]
  );

  // Wire iOS Lock Screen & Dynamic Island MediaSession handlers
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

  const openCard = (item: MediaCardItem, shelfItems: MediaCardItem[]) => {
    if (item.kind === 'track' || item.kind === 'video') {
      if (!item.videoId) return;
      const track: Track = {
        videoId: item.videoId,
        title: item.title,
        artists: item.artists ?? [{ name: item.subtitle || 'Исполнитель' }],
        durationSec: item.durationSec ?? 0,
        durationText: item.durationText ?? '',
        thumbnail: item.thumbnail,
      };
      const ctx = shelfItems
        .filter((it) => it.videoId)
        .map((it) => ({
          videoId: it.videoId!,
          title: it.title,
          artists: it.artists ?? [{ name: it.subtitle || 'Исполнитель' }],
          durationSec: it.durationSec ?? 0,
          durationText: it.durationText ?? '',
          thumbnail: it.thumbnail,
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

  const renderTrackList = (tracks: Track[]) => (
    <div className="ios-track-list">
      {tracks.map((t, i) => {
        const isCurrent = currentTrack?.videoId === t.videoId;
        const isLiked = likedIds.has(t.videoId);
        return (
          <div
            key={`${t.videoId}-${i}`}
            className={`ios-track-row ${isCurrent ? 'active' : ''}`}
            onClick={() => (isCurrent ? togglePlay() : playTrack(t, tracks, i))}
          >
            <div className="ios-track-art-wrap">
              <img
                src={t.thumbnail || `https://i.ytimg.com/vi/${t.videoId}/hqdefault.jpg`}
                alt=""
                loading="lazy"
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
              <div className="ios-track-sub">{artistText(t.artists)}</div>
            </div>
            <button
              type="button"
              className={`ios-icon-btn ${isLiked ? 'liked' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                void toggleLike(t);
              }}
              aria-label="Лайк"
            >
              <Heart size={17} fill={isLiked ? 'currentColor' : 'none'} />
            </button>
          </div>
        );
      })}
    </div>
  );

  const renderShelf = (shelf: Shelf, hero = false) => (
    <section key={shelf.id} className="ios-section">
      <h2 className="ios-section-title">{shelf.title}</h2>
      <div className="ios-rail">
        {shelf.items.map((item) => (
          <div
            key={item.id}
            className={hero ? 'ios-hero-card' : 'ios-card'}
            onClick={() => openCard(item, shelf.items)}
          >
            <div className={`ios-card-art ${item.kind === 'artist' ? 'round' : ''}`}>
              <img src={item.thumbnail} alt="" loading="lazy" />
            </div>
            <div className="ios-card-title">{item.title}</div>
            <div className="ios-card-sub">{item.subtitle}</div>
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

      <main className="ios-scroll">
        {sub.kind !== 'root' ? (
          <div>
            <button
              type="button"
              className="ios-back-btn"
              onClick={() => setSub({ kind: 'root' })}
            >
              <ChevronLeft size={22} />
              <span>Назад</span>
            </button>

            {subLoading ? (
              <div className="ios-skel" style={{ height: 260 }} />
            ) : sub.kind === 'liked' ? (
              <>
                <h1 className="ios-large-title" style={{ marginBottom: 16 }}>
                  Любимые треки
                </h1>
                <div className="ios-actions-row">
                  <button
                    type="button"
                    className="ios-btn-primary"
                    onClick={() => likedTracks[0] && playTrack(likedTracks[0], likedTracks, 0)}
                  >
                    <Play size={16} fill="currentColor" /> Слушать
                  </button>
                  <button
                    type="button"
                    className="ios-btn-secondary"
                    onClick={() => {
                      setShuffle(true);
                      if (likedTracks.length) {
                        const i = Math.floor(Math.random() * likedTracks.length);
                        playTrack(likedTracks[i], likedTracks, i);
                      }
                    }}
                  >
                    <Shuffle size={16} /> Перемешать
                  </button>
                </div>
                {renderTrackList(likedTracks)}
              </>
            ) : sub.kind === 'history' ? (
              <>
                <h1 className="ios-large-title" style={{ marginBottom: 16 }}>
                  Недавние
                </h1>
                {renderTrackList(historyTracks)}
              </>
            ) : sub.kind === 'playlists' ? (
              <>
                <h1 className="ios-large-title" style={{ marginBottom: 16 }}>
                  Плейлисты
                </h1>
                <div className="ios-grid">
                  {playlists.map((pl) => (
                    <div
                      key={pl.browseId}
                      className="ios-card"
                      onClick={() => setSub({ kind: 'playlist', id: pl.browseId })}
                    >
                      <div className="ios-card-art">
                        <img src={pl.thumbnail} alt="" loading="lazy" />
                      </div>
                      <div className="ios-card-title">{pl.title}</div>
                      <div className="ios-card-sub">{pl.subtitle}</div>
                    </div>
                  ))}
                </div>
              </>
            ) : sub.kind === 'albums' ? (
              <>
                <h1 className="ios-large-title" style={{ marginBottom: 16 }}>
                  Альбомы
                </h1>
                <div className="ios-grid">
                  {albums.map((al) => (
                    <div
                      key={al.browseId}
                      className="ios-card"
                      onClick={() => setSub({ kind: 'album', id: al.browseId })}
                    >
                      <div className="ios-card-art">
                        <img src={al.thumbnail} alt="" loading="lazy" />
                      </div>
                      <div className="ios-card-title">{al.title}</div>
                      <div className="ios-card-sub">{al.artist}</div>
                    </div>
                  ))}
                </div>
              </>
            ) : sub.kind === 'artists' ? (
              <>
                <h1 className="ios-large-title" style={{ marginBottom: 16 }}>
                  Исполнители
                </h1>
                <div className="ios-grid">
                  {artists.map((ar) => (
                    <div
                      key={ar.browseId}
                      className="ios-card"
                      onClick={() => setSub({ kind: 'artist', id: ar.browseId })}
                    >
                      <div className="ios-card-art round">
                        <img src={ar.thumbnail} alt="" loading="lazy" />
                      </div>
                      <div className="ios-card-title" style={{ textAlign: 'center' }}>
                        {ar.name}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            ) : sub.kind === 'album' && albumDetail ? (
              <>
                <div className="ios-detail-head">
                  <img src={albumDetail.thumbnail} alt="" className="ios-detail-cover" />
                  <h1 className="ios-detail-title">{albumDetail.title}</h1>
                  <div className="ios-detail-sub">
                    {artistText(albumDetail.artists)}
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
                    <Play size={16} fill="currentColor" /> Слушать
                  </button>
                  <button
                    type="button"
                    className="ios-btn-secondary"
                    onClick={() => {
                      setShuffle(true);
                      if (albumDetail.tracks.length) {
                        const i = Math.floor(Math.random() * albumDetail.tracks.length);
                        playTrack(albumDetail.tracks[i], albumDetail.tracks, i);
                      }
                    }}
                  >
                    <Shuffle size={16} /> Перемешать
                  </button>
                </div>
                {renderTrackList(albumDetail.tracks)}
              </>
            ) : sub.kind === 'playlist' && playlistDetail ? (
              <>
                <div className="ios-detail-head">
                  <img src={playlistDetail.thumbnail} alt="" className="ios-detail-cover" />
                  <h1 className="ios-detail-title">{playlistDetail.title}</h1>
                  <div className="ios-detail-sub">
                    {playlistDetail.author} · {playlistDetail.tracks.length} треков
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
                    <Play size={16} fill="currentColor" /> Слушать
                  </button>
                  <button
                    type="button"
                    className="ios-btn-secondary"
                    onClick={() => {
                      setShuffle(true);
                      if (playlistDetail.tracks.length) {
                        const i = Math.floor(Math.random() * playlistDetail.tracks.length);
                        playTrack(playlistDetail.tracks[i], playlistDetail.tracks, i);
                      }
                    }}
                  >
                    <Shuffle size={16} /> Перемешать
                  </button>
                </div>
                {renderTrackList(playlistDetail.tracks)}
              </>
            ) : sub.kind === 'artist' && artistDetail ? (
              <>
                <div className="ios-detail-head">
                  <img src={artistDetail.thumbnail} alt="" className="ios-detail-cover round" />
                  <h1 className="ios-detail-title">{artistDetail.name}</h1>
                  {artistDetail.subscribers && (
                    <div className="ios-detail-sub">{artistDetail.subscribers}</div>
                  )}
                </div>
                {artistDetail.topTracks.length > 0 && (
                  <section className="ios-section">
                    <h2 className="ios-section-title">Популярные треки</h2>
                    {renderTrackList(artistDetail.topTracks.slice(0, 8))}
                  </section>
                )}
                {artistDetail.albums.length > 0 && (
                  <section className="ios-section">
                    <h2 className="ios-section-title">Альбомы</h2>
                    <div className="ios-rail">
                      {artistDetail.albums.map((al) => (
                        <div
                          key={al.browseId}
                          className="ios-card"
                          onClick={() => setSub({ kind: 'album', id: al.browseId })}
                        >
                          <div className="ios-card-art">
                            <img src={al.thumbnail} alt="" loading="lazy" />
                          </div>
                          <div className="ios-card-title">{al.title}</div>
                          <div className="ios-card-sub">{al.year || 'Альбом'}</div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </>
            ) : (
              <div className="ios-empty">Не удалось загрузить раздел</div>
            )}
          </div>
        ) : tab === 'home' ? (
          <>
            <div className="ios-header">
              <h1 className="ios-large-title">Слушать сейчас</h1>
            </div>
            {loading ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="ios-skel" style={{ height: 220 }} />
                <div className="ios-skel" style={{ height: 180 }} />
              </div>
            ) : (
              <>
                {home?.shelves.slice(0, 5).map((shelf, i) => renderShelf(shelf, i === 0))}
                <section className="ios-section">
                  <h2 className="ios-section-title">
                    {home?.authenticated ? 'Ваши треки и лайки' : 'Популярные треки'}
                  </h2>
                  <div className="ios-search-wrap">
                    <Search size={16} />
                    <input
                      type="search"
                      className="ios-search-input"
                      placeholder="Фильтр по трекам"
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
                      <Play size={16} fill="currentColor" /> Слушать
                    </button>
                    <button
                      type="button"
                      className="ios-btn-secondary"
                      onClick={() => {
                        setShuffle(true);
                        if (homeTracks.length) {
                          const i = Math.floor(Math.random() * homeTracks.length);
                          playTrack(homeTracks[i], homeTracks, i);
                        }
                      }}
                    >
                      <Shuffle size={16} /> Перемешать
                    </button>
                  </div>
                  {renderTrackList(homeTracks)}
                </section>
              </>
            )}
          </>
        ) : tab === 'explore' ? (
          <>
            <div className="ios-header">
              <h1 className="ios-large-title">Обзор</h1>
            </div>
            {explore.map((shelf) => renderShelf(shelf))}
          </>
        ) : tab === 'library' ? (
          <>
            <div className="ios-header">
              <h1 className="ios-large-title">Медиатека</h1>
            </div>
            <div className="ios-menu-list">
              <button
                type="button"
                className="ios-menu-item"
                onClick={() => setSub({ kind: 'liked' })}
              >
                <span className="ios-menu-left">
                  <Heart size={20} /> <span>Любимые треки</span>
                </span>
                <ChevronRight size={18} opacity={0.45} />
              </button>
              <button
                type="button"
                className="ios-menu-item"
                onClick={() => setSub({ kind: 'history' })}
              >
                <span className="ios-menu-left">
                  <Clock size={20} /> <span>Недавние</span>
                </span>
                <ChevronRight size={18} opacity={0.45} />
              </button>
              <button
                type="button"
                className="ios-menu-item"
                onClick={() => setSub({ kind: 'playlists' })}
              >
                <span className="ios-menu-left">
                  <ListMusic size={20} /> <span>Плейлисты</span>
                </span>
                <ChevronRight size={18} opacity={0.45} />
              </button>
              <button
                type="button"
                className="ios-menu-item"
                onClick={() => setSub({ kind: 'albums' })}
              >
                <span className="ios-menu-left">
                  <Disc3 size={20} /> <span>Альбомы</span>
                </span>
                <ChevronRight size={18} opacity={0.45} />
              </button>
              <button
                type="button"
                className="ios-menu-item"
                onClick={() => setSub({ kind: 'artists' })}
              >
                <span className="ios-menu-left">
                  <Mic2 size={20} /> <span>Исполнители</span>
                </span>
                <ChevronRight size={18} opacity={0.45} />
              </button>
            </div>
            {!home?.authenticated && (
              <div className="ios-empty">
                Подключите аккаунт YouTube Music в десктопном приложении Sonora — медиатека сразу появится и на iPhone.
              </div>
            )}
          </>
        ) : (
          <>
            <div className="ios-header">
              <h1 className="ios-large-title">Поиск</h1>
            </div>
            <div className="ios-search-wrap">
              <Search size={16} />
              <input
                type="search"
                className="ios-search-input"
                placeholder="Исполнитель, трек или альбом"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div className="ios-chips">
              {[
                ['all', 'Все'],
                ['songs', 'Треки'],
                ['albums', 'Альбомы'],
                ['artists', 'Артисты'],
                ['playlists', 'Плейлисты'],
              ].map(([id, label]) => (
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
              <div className="ios-empty">Введите запрос для поиска по YouTube Music</div>
            ) : (
              <>
                {searchResults.tracks.length > 0 && (
                  <section className="ios-section">
                    <h2 className="ios-section-title">Треки</h2>
                    {renderTrackList(searchResults.tracks)}
                  </section>
                )}
                {searchResults.albums.length > 0 && (
                  <section className="ios-section">
                    <h2 className="ios-section-title">Альбомы</h2>
                    <div className="ios-grid">
                      {searchResults.albums.slice(0, 6).map((al) => (
                        <div
                          key={al.browseId}
                          className="ios-card"
                          onClick={() => setSub({ kind: 'album', id: al.browseId })}
                        >
                          <div className="ios-card-art">
                            <img src={al.thumbnail} alt="" loading="lazy" />
                          </div>
                          <div className="ios-card-title">{al.title}</div>
                          <div className="ios-card-sub">{al.artist}</div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
                {searchResults.artists.length > 0 && (
                  <section className="ios-section">
                    <h2 className="ios-section-title">Исполнители</h2>
                    <div className="ios-grid">
                      {searchResults.artists.slice(0, 6).map((ar) => (
                        <div
                          key={ar.browseId}
                          className="ios-card"
                          onClick={() => setSub({ kind: 'artist', id: ar.browseId })}
                        >
                          <div className="ios-card-art round">
                            <img src={ar.thumbnail} alt="" loading="lazy" />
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
        )}
      </main>

      {/* Floating iOS Frosted Mini-Player */}
      {currentTrack && (
        <div className="ios-mini-player" onClick={() => setSheetOpen(true)}>
          <img src={currentTrack.thumbnail} alt="" className="ios-mini-art" />
          <div className="ios-mini-meta">
            <div className="ios-mini-title">{currentTrack.title}</div>
            <div className="ios-mini-sub">{artistText(currentTrack.artists)}</div>
          </div>
          <div className="ios-mini-btns" onClick={(e) => e.stopPropagation()}>
            <button type="button" onClick={togglePlay} aria-label={playing ? 'Пауза' : 'Играть'}>
              {playing ? (
                <Pause size={21} fill="currentColor" />
              ) : (
                <Play size={21} fill="currentColor" style={{ marginLeft: 2 }} />
              )}
            </button>
            <button type="button" onClick={() => handleNext(false)} aria-label="Далее">
              <SkipForward size={20} fill="currentColor" />
            </button>
          </div>
          <div className="ios-mini-progress">
            <div className="ios-mini-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        </div>
      )}

      {/* iOS Bottom Tab Bar */}
      <nav className="ios-tabbar" aria-label="Вкладки">
        {(
          [
            ['home', 'Главная', Home],
            ['explore', 'Обзор', Compass],
            ['library', 'Медиатека', Library],
            ['search', 'Поиск', Search],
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

      {/* Fullscreen Apple Music iOS Now Playing + Karaoke Sheet */}
      {sheetOpen && currentTrack && (
        <div className="ios-player-sheet" role="dialog" aria-label="Плеер и караоке">
          <div className="ios-ambient">
            <div className="ios-blob b1" />
            <div className="ios-blob b2" />
            <div className="ios-blob b3" />
          </div>
          <div className="ios-scrim" />

          <div className="ios-sheet-grabber" onClick={() => setSheetOpen(false)} />
          <div className="ios-sheet-topbar">
            <button
              type="button"
              className="ios-sheet-btn"
              onClick={() => setSheetOpen(false)}
              aria-label="Свернуть"
            >
              <ChevronDown size={22} />
            </button>
            <button
              type="button"
              className="ios-sheet-btn"
              onClick={() => void fetchRadioMore(currentTrack.videoId)}
              aria-label="Запустить радио"
              title="Добавить похожие треки"
            >
              <Radio size={18} />
            </button>
          </div>

          <div className="ios-sheet-body">
            {sheetMode === 'art' ? (
              <div className="ios-sheet-art-stage">
                <div className={`ios-sheet-art ${playing ? '' : 'paused'}`}>
                  <img src={currentTrack.thumbnail} alt={currentTrack.title} />
                </div>
              </div>
            ) : sheetMode === 'lyrics' ? (
              <div
                ref={lyricsPaneRef}
                className="ios-lyrics-pane"
                onTouchMove={() => {
                  userScrolledAtRef.current = Date.now();
                }}
              >
                {lyricsLoading ? (
                  <div className="ios-empty">Загружаем караоке-текст…</div>
                ) : !lyrics || !lyrics.lines.length ? (
                  <div className="ios-empty">Текст для этого трека не найден</div>
                ) : lyrics.synced ? (
                  lyrics.lines.map((line, i) => {
                    const isActive = i === activeLineIndex;
                    const isPast = activeLineIndex >= 0 && i < activeLineIndex;
                    const dist = activeLineIndex < 0 ? 1 : Math.abs(i - activeLineIndex);
                    const cls = isActive ? 'active' : isPast ? 'past' : dist === 1 ? 'near' : 'far';
                    if (line.isInstrumental) return null;
                    return (
                      <button
                        key={`${line.startTime}-${i}`}
                        ref={(el) => {
                          lineRefs.current[i] = el;
                        }}
                        type="button"
                        className={`ios-lyric-line ${cls}`}
                        onClick={() => {
                          userScrolledAtRef.current = 0;
                          seek(line.startTime);
                        }}
                      >
                        {isActive && line.words.length > 0
                          ? line.words.map((w, wi) => {
                              const d = Math.max(0.06, w.endTime - w.startTime);
                              const wp = Math.max(0, Math.min(100, ((smoothTime - w.startTime) / d) * 100));
                              return (
                                <span
                                  key={wi}
                                  className="ios-lyric-word"
                                  style={{ ['--wp' as string]: `${wp.toFixed(1)}%` }}
                                >
                                  {w.text}
                                </span>
                              );
                            })
                          : line.text}
                      </button>
                    );
                  })
                ) : (
                  lyrics.lines.map((line, i) => (
                    <div key={i} className="ios-lyric-line plain">
                      {line.text}
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="ios-queue-pane">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <span style={{ fontWeight: 700, fontSize: 16 }}>Далее в очереди</span>
                  <button
                    type="button"
                    className={`ios-mode-btn ${autoplay ? 'active' : ''}`}
                    style={{ width: 'auto', padding: '0 10px', gap: 5, fontSize: 13 }}
                    onClick={() => setAutoplay(!autoplay)}
                  >
                    <InfinityIcon size={16} /> Авто
                  </button>
                </div>
                {renderTrackList(queue.slice(currentIndex + 1))}
              </div>
            )}

            <div>
              <div className="ios-sheet-meta">
                <div style={{ minWidth: 0 }}>
                  <h2 className="ios-sheet-title">{currentTrack.title}</h2>
                  <div className="ios-sheet-artist">{artistText(currentTrack.artists)}</div>
                </div>
                <button
                  type="button"
                  className="ios-sheet-btn"
                  style={likedIds.has(currentTrack.videoId) ? { color: '#FA243C' } : undefined}
                  onClick={() => void toggleLike()}
                  aria-label="Лайк"
                >
                  <Heart
                    size={20}
                    fill={likedIds.has(currentTrack.videoId) ? 'currentColor' : 'none'}
                  />
                </button>
              </div>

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
                <span>{formatTime(smoothTime)}</span>
                <span>-{formatTime(Math.max(0, duration - smoothTime))}</span>
              </div>

              <div className="ios-transport">
                <button
                  type="button"
                  onClick={() => setShuffle(!shuffle)}
                  style={{ opacity: shuffle ? 1 : 0.55, color: shuffle ? '#FA243C' : '#FFF' }}
                  aria-label="Перемешать"
                >
                  <Shuffle size={21} />
                </button>
                <button type="button" onClick={handlePrev} aria-label="Предыдущий">
                  <SkipBack size={30} fill="currentColor" />
                </button>
                <button
                  type="button"
                  className="play"
                  onClick={togglePlay}
                  aria-label={playing ? 'Пауза' : 'Играть'}
                >
                  {playing ? (
                    <Pause size={30} fill="currentColor" />
                  ) : (
                    <Play size={30} fill="currentColor" style={{ marginLeft: 3 }} />
                  )}
                </button>
                <button type="button" onClick={() => handleNext(false)} aria-label="Следующий">
                  <SkipForward size={30} fill="currentColor" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
                  }
                  style={{
                    opacity: repeat !== 'off' ? 1 : 0.55,
                    color: repeat !== 'off' ? '#FA243C' : '#FFF',
                  }}
                  aria-label="Повтор"
                >
                  {repeat === 'one' ? <Repeat1 size={21} /> : <Repeat size={21} />}
                </button>
              </div>

              <div className="ios-sheet-modes">
                <button
                  type="button"
                  className={`ios-mode-btn ${sheetMode === 'art' ? 'active' : ''}`}
                  onClick={() => setSheetMode('art')}
                  aria-label="Обложка"
                >
                  <Music2 size={20} />
                </button>
                <button
                  type="button"
                  className={`ios-mode-btn ${sheetMode === 'lyrics' ? 'active' : ''}`}
                  onClick={() => setSheetMode('lyrics')}
                  aria-label="Караоке-текст"
                >
                  <MicVocal size={20} />
                </button>
                <button
                  type="button"
                  className={`ios-mode-btn ${sheetMode === 'queue' ? 'active' : ''}`}
                  onClick={() => setSheetMode('queue')}
                  aria-label="Очередь"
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

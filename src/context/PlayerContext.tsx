import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  LyricsResult,
  MediaMode,
  RepeatMode,
  Track,
} from '../../electron/services/types';
import { extractPaletteFromArtwork, ExtractedPalette } from '../utils/colorExtract';
import { artistText } from '../utils/format';
import { LocalAudioEngine } from '../providers/localAudioEngine';
import { useApp } from './AppContext';

export interface PlayerContextValue {
  queue: Track[];
  currentIndex: number;
  currentTrack: Track | null;
  playing: boolean;
  buffering: boolean;
  currentTime: number;
  duration: number;
  palette: ExtractedPalette;
  lyrics: LyricsResult | null;
  lyricsVideoId: string | null;
  lyricsLoading: boolean;
  stageOpen: boolean;
  setStageOpen: (v: boolean) => void;
  queueOpen: boolean;
  setQueueOpen: (v: boolean) => void;
  mediaMode: MediaMode;
  setMediaMode: (m: MediaMode) => void;
  sleepTimerEnd: number | null;
  sleepAfterTrack: boolean;
  setSleepTimerMinutes: (mins: number | 'track' | null) => void;
  playTrack: (track: Track, contextList?: Track[], startIndex?: number) => Promise<void>;
  togglePlay: () => void;
  next: () => void;
  prev: () => void;
  seek: (seconds: number) => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  toggleAutoplay: () => void;
  toggleLike: (track?: Track) => Promise<void>;
  playNextInQueue: (track: Track) => void;
  addToQueue: (track: Track) => void;
  removeFromQueue: (index: number) => void;
  moveQueueItem: (from: number, to: number) => void;
  clearUpcomingQueue: () => void;
  startRadio: (track: Track) => Promise<void>;
  jumpToQueueIndex: (index: number) => void;
  toggleMiniPlayer: () => void;
  startMoodMix: (query: string, label: string) => Promise<void>;
  setLyricOffset: (videoId: string, delta: number | 'reset') => void;
  getInterpolatedTime: () => number;
}

const DEFAULT_PALETTE: ExtractedPalette = {
  accent: '#FA243C',
  ambient1: '#4A1C2A',
  ambient2: '#1E1A2E',
  ambient3: '#141418',
};

const PlayerContext = createContext<PlayerContextValue | null>(null);

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export const PlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { settings, updateSettings, likedIds, markLiked, showToast, auth, route, provider } = useApp();

  const [queue, setQueue] = useState<Track[]>([]);
  const [originalQueue, setOriginalQueue] = useState<Track[]>([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [palette, setPalette] = useState<ExtractedPalette>(DEFAULT_PALETTE);
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [lyricsVideoId, setLyricsVideoId] = useState<string | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [stageOpen, setStageOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [sleepTimerEnd, setSleepTimerEnd] = useState<number | null>(null);
  const [sleepAfterTrack, setSleepAfterTrack] = useState(false);

  const currentTrack = currentIndex >= 0 && currentIndex < queue.length ? queue[currentIndex] : null;

  // High-resolution local clock anchor for 60fps karaoke word interpolation
  const timeAnchorRef = useRef({ time: 0, stamp: performance.now(), playing: false });
  const statsSessionRef = useRef<{ track: Track | null; listenedSec: number; lastTick: number; recorded: boolean }>({
    track: null,
    listenedSec: 0,
    lastTick: performance.now(),
    recorded: false,
  });
  const autoplayFetchingRef = useRef(false);
  const currentTrackRef = useRef<Track | null>(null);
  const queueRef = useRef<Track[]>([]);
  const indexRef = useRef(-1);
  const settingsRef = useRef(settings);
  const localEngineRef = useRef<LocalAudioEngine | null>(null);
  const activeStreamModeRef = useRef(false);
  const loadGenRef = useRef(0);
  const durationRef = useRef(0);
  const flushStatsRef = useRef<() => void>(() => {});
  const advanceTrackRef = useRef<(fromNaturalEnd?: boolean) => void>(() => {});

  currentTrackRef.current = currentTrack;
  queueRef.current = queue;
  indexRef.current = currentIndex;
  settingsRef.current = settings;
  durationRef.current = duration;

  const getInterpolatedTime = useCallback(() => {
    const a = timeAnchorRef.current;
    if (!a.playing) return a.time;
    const rate = Math.max(0.5, Math.min(2, settingsRef.current.playbackRate || 1));
    const elapsed = ((performance.now() - a.stamp) / 1000) * rate;
    return Math.min(duration > 0 ? duration : Number.POSITIVE_INFINITY, a.time + Math.max(0, Math.min(elapsed, 0.8)));
  }, [duration]);

  // Apply dynamic cover-art color tokens (or locked user accent when adaptiveAccent=false)
  useEffect(() => {
    const root = document.documentElement;
    const useAdaptive = settings.custom?.adaptiveAccent ?? true;
    const accent = useAdaptive ? palette.accent : settings.custom?.accentColor || '#FA243C';
    root.style.setProperty('--player-accent', accent);
    root.style.setProperty('--ambient-1', palette.ambient1);
    root.style.setProperty('--ambient-2', palette.ambient2);
    root.style.setProperty('--ambient-3', palette.ambient3);
  }, [palette, settings.custom?.adaptiveAccent, settings.custom?.accentColor]);

  // Flush stats for previous track
  const flushStats = useCallback(() => {
    const s = statsSessionRef.current;
    const listened = Number.isFinite(s.listenedSec) ? s.listenedSec : 0;
    if (s.track && !s.recorded && listened >= 20 && window.sonora) {
      s.recorded = true;
      const liveDur = Number.isFinite(durationRef.current) && durationRef.current > 0
        ? durationRef.current
        : (Number.isFinite(s.track.durationSec) ? s.track.durationSec : 0);
      void window.sonora.stats.recordPlay({
        videoId: s.track.videoId,
        title: s.track.title,
        artist: artistText(s.track.artists),
        thumbnail: s.track.thumbnail,
        durationSec: liveDur,
        listenedSec: listened,
        playedAt: Date.now(),
      });
    }
  }, []);

  // Load palette + lyrics whenever current track changes
  useEffect(() => {
    if (!currentTrack) {
      setPalette(DEFAULT_PALETTE);
      setLyrics(null);
      setLyricsVideoId(null);
      return;
    }

    let cancelled = false;
    void extractPaletteFromArtwork(currentTrack.thumbnail).then((p) => {
      if (!cancelled) setPalette(p);
    });

    setLyricsLoading(true);
    setLyrics(null);
    setLyricsVideoId(null);
    if (window.sonora && currentTrack.source !== 'radio') {
      void window.sonora.lyrics
        .get({
          videoId: currentTrack.videoId,
          title: currentTrack.title,
          artist: artistText(currentTrack.artists),
          durationSec: currentTrack.durationSec,
        })
        .then((res) => {
          if (!cancelled) {
            setLyrics(res);
            setLyricsVideoId(currentTrack.videoId);
            setLyricsLoading(false);
          }
        })
        .catch(() => {
          if (!cancelled) setLyricsLoading(false);
        });
    } else {
      setLyricsLoading(false);
    }

    // Update Windows SMTC via native Media Session API
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: currentTrack.title,
          artist: artistText(currentTrack.artists),
          album: currentTrack.album?.name || 'Velora',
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

  const startEngineTrack = useCallback(
    async (track: Track) => {
      const myGen = ++loadGenRef.current;
      flushStats();
      statsSessionRef.current = {
        track,
        listenedSec: 0,
        lastTick: performance.now(),
        recorded: false,
      };
      setCurrentTime(0);
      setDuration(track.durationSec || 0);
      setPlaying(true);
      setBuffering(true);
      timeAnchorRef.current = { time: 0, stamp: performance.now(), playing: true };

      if (track.streamUrl) {
        activeStreamModeRef.current = true;
        if (window.sonora) {
          await window.sonora.player.pause().catch(() => {});
          if (myGen !== loadGenRef.current) return;
        }
        if (localEngineRef.current) {
          localEngineRef.current.setCrossfadeSec(settingsRef.current.crossfadeSec || 0);
          localEngineRef.current.setPlaybackRate(settingsRef.current.playbackRate || 1);
          localEngineRef.current.setNormalization(Boolean(settingsRef.current.normalization));
          localEngineRef.current.setEq(settingsRef.current.eq);
          localEngineRef.current.setVolume(settingsRef.current.muted ? 0 : settingsRef.current.volume);
          await localEngineRef.current.loadAndPlay(track.streamUrl);
        }
      } else {
        activeStreamModeRef.current = false;
        localEngineRef.current?.stop();
        if (window.sonora) {
          const ok = await window.sonora.player
            .load(track.videoId, {
              quality: settingsRef.current.audioQuality,
              crossfadeSec: settingsRef.current.crossfadeSec,
            })
            .catch(() => false);
          if (!ok && myGen === loadGenRef.current) {
            setPlaying(false);
            setBuffering(false);
            showToast('Не удалось воспроизвести трек — проверьте вход в аккаунт или подключение');
          }
        }
      }
    },
    [flushStats]
  );

  const fetchAutoplayMore = useCallback(
    async (seedVideoId: string, autoPlayNext = false) => {
      if (activeStreamModeRef.current) {
        if (autoPlayNext) setPlaying(false);
        return;
      }
      if (!window.sonora || autoplayFetchingRef.current) return;
      autoplayFetchingRef.current = true;
      try {
        const radio = await window.sonora.ytm.getRadioQueue(seedVideoId);
        const existing = new Set(queueRef.current.map((t) => t.videoId));
        const fresh = radio.filter((t) => !existing.has(t.videoId));
        if (fresh.length > 0) {
          let nextIdx = -1;
          let firstTrack: Track | null = null;
          setQueue((prev) => {
            const seen = new Set(prev.map((t) => t.videoId));
            const unique = fresh.filter((t) => !seen.has(t.videoId));
            if (unique.length === 0) return prev;
            nextIdx = prev.length;
            firstTrack = unique[0];
            return [...prev, ...unique];
          });
          if (autoPlayNext && firstTrack && nextIdx >= 0) {
            setCurrentIndex(nextIdx);
            void startEngineTrack(firstTrack);
          } else if (autoPlayNext) {
            setPlaying(false);
          }
        } else if (autoPlayNext) {
          setPlaying(false);
        }
      } catch {
        if (autoPlayNext) setPlaying(false);
      } finally {
        autoplayFetchingRef.current = false;
      }
    },
    [startEngineTrack]
  );

  const playTrack = useCallback(
    async (track: Track, contextList?: Track[], startIndex?: number) => {
      if (contextList && contextList.length > 0) {
        setOriginalQueue(contextList);
        if (settingsRef.current.shuffle) {
          const rest = contextList.filter((t) => t.videoId !== track.videoId);
          const nextQ = [track, ...shuffleArray(rest)];
          setQueue(nextQ);
          setCurrentIndex(0);
        } else {
          setQueue(contextList);
          const idx =
            startIndex !== undefined
              ? startIndex
              : Math.max(0, contextList.findIndex((t) => t.videoId === track.videoId));
          setCurrentIndex(idx);
        }
      } else {
        setOriginalQueue([track]);
        setQueue([track]);
        setCurrentIndex(0);
      }

      await startEngineTrack(track);

      // Warm up radio queue if only a single track was clicked and autoplay is on
      if ((!contextList || contextList.length <= 2) && settingsRef.current.autoplay) {
        void fetchAutoplayMore(track.videoId);
      }
    },
    [startEngineTrack, fetchAutoplayMore]
  );

  const togglePlay = useCallback(() => {
    if (!currentTrackRef.current) return;
    setPlaying((prev) => {
      const next = !prev;
      timeAnchorRef.current = {
        time: timeAnchorRef.current.time,
        stamp: performance.now(),
        playing: next,
      };
      if (activeStreamModeRef.current && localEngineRef.current) {
        if (next) localEngineRef.current.play();
        else localEngineRef.current.pause();
      } else if (window.sonora) {
        if (next) void window.sonora.player.play();
        else void window.sonora.player.pause();
      }
      return next;
    });
  }, []);

  const seek = useCallback((seconds: number) => {
    const clamped = Math.max(0, seconds);
    setCurrentTime(clamped);
    timeAnchorRef.current = {
      time: clamped,
      stamp: performance.now(),
      playing: timeAnchorRef.current.playing,
    };
    if (activeStreamModeRef.current && localEngineRef.current) {
      localEngineRef.current.seek(clamped);
    } else if (window.sonora) {
      void window.sonora.player.seek(clamped);
    }
  }, []);

  const advanceTrack = useCallback(
    (fromNaturalEnd = false) => {
      const q = queueRef.current;
      const idx = indexRef.current;
      if (q.length === 0) return;

      if (fromNaturalEnd && sleepAfterTrack) {
        setSleepAfterTrack(false);
        setPlaying(false);
        if (activeStreamModeRef.current) localEngineRef.current?.pause();
        else void window.sonora?.player.pause();
        showToast('Sleep timer stopped playback');
        return;
      }

      if (fromNaturalEnd && settingsRef.current.repeat === 'one') {
        seek(0);
        if (activeStreamModeRef.current) localEngineRef.current?.play();
        else void window.sonora?.player.play();
        return;
      }

      if (idx + 1 < q.length) {
        const nextIdx = idx + 1;
        setCurrentIndex(nextIdx);
        void startEngineTrack(q[nextIdx]);
        if (q.length - nextIdx <= 3 && settingsRef.current.autoplay) {
          void fetchAutoplayMore(q[nextIdx].videoId);
        }
      } else if (settingsRef.current.repeat === 'all') {
        setCurrentIndex(0);
        void startEngineTrack(q[0]);
      } else if (settingsRef.current.autoplay) {
        void fetchAutoplayMore(q[idx].videoId, true);
      } else {
        setPlaying(false);
      }
    },
    [seek, startEngineTrack, fetchAutoplayMore, sleepAfterTrack, showToast]
  );

  const next = useCallback(() => advanceTrack(false), [advanceTrack]);

  const prev = useCallback(() => {
    const q = queueRef.current;
    const idx = indexRef.current;
    if (q.length === 0) return;
    if (timeAnchorRef.current.time > 3) {
      seek(0);
      return;
    }
    const prevIdx = idx > 0 ? idx - 1 : settingsRef.current.repeat === 'all' ? q.length - 1 : 0;
    setCurrentIndex(prevIdx);
    void startEngineTrack(q[prevIdx]);
  }, [seek, startEngineTrack]);

  const setVolume = useCallback(
    (vol: number) => {
      const v = Math.max(0, Math.min(100, Math.round(vol)));
      void updateSettings({ volume: v, muted: v === 0 });
    },
    [updateSettings]
  );

  const toggleMute = useCallback(() => {
    void updateSettings({ muted: !settingsRef.current.muted });
  }, [updateSettings]);

  const toggleShuffle = useCallback(() => {
    const nextShuffle = !settingsRef.current.shuffle;
    void updateSettings({ shuffle: nextShuffle });
    const cur = currentTrackRef.current;
    if (!cur) return;
    if (nextShuffle) {
      const rest = queueRef.current.filter((t) => t.videoId !== cur.videoId);
      setQueue([cur, ...shuffleArray(rest)]);
      setCurrentIndex(0);
    } else if (originalQueue.length > 0) {
      setQueue(originalQueue);
      const idx = Math.max(0, originalQueue.findIndex((t) => t.videoId === cur.videoId));
      setCurrentIndex(idx);
    }
  }, [updateSettings, originalQueue]);

  const cycleRepeat = useCallback(() => {
    const order: RepeatMode[] = ['off', 'all', 'one'];
    const nextMode = order[(order.indexOf(settingsRef.current.repeat) + 1) % order.length];
    void updateSettings({ repeat: nextMode });
  }, [updateSettings]);

  const toggleAutoplay = useCallback(() => {
    void updateSettings({ autoplay: !settingsRef.current.autoplay });
  }, [updateSettings]);

  const toggleLike = useCallback(
    async (target?: Track) => {
      const t = target || currentTrackRef.current;
      if (!t) return;
      const wasLiked = likedIds.has(t.videoId);
      markLiked(t.videoId, !wasLiked);
      if (t.streamUrl) {
        showToast(wasLiked ? 'Removed from favorites (local)' : 'Saved to favorites (local)');
        return;
      }
      if (auth.signedIn && window.sonora) {
        try {
          await window.sonora.ytm.rateTrack(t.videoId, wasLiked ? 'INDIFFERENT' : 'LIKE');
          showToast(wasLiked ? 'Удалено из «Любимых»' : 'Добавлено в «Любимые»');
        } catch {
          markLiked(t.videoId, wasLiked);
          showToast('Не удалось сохранить лайк');
        }
      } else {
        showToast(wasLiked ? 'Убрано из избранного (локально)' : 'Войдите, чтобы синхронизировать лайки');
      }
    },
    [likedIds, markLiked, auth.signedIn, showToast]
  );

  const playNextInQueue = useCallback(
    (track: Track) => {
      const prev = queueRef.current;
      if (prev.length === 0) {
        setQueue([track]);
        setCurrentIndex(0);
        void startEngineTrack(track);
      } else {
        const copy = [...prev];
        copy.splice(indexRef.current + 1, 0, track);
        setQueue(copy);
      }
      showToast('Playing next');
    },
    [startEngineTrack, showToast]
  );

  const addToQueue = useCallback(
    (track: Track) => {
      const prev = queueRef.current;
      if (prev.length === 0) {
        setQueue([track]);
        setCurrentIndex(0);
        void startEngineTrack(track);
      } else {
        setQueue([...prev, track]);
      }
      showToast('Added to queue');
    },
    [startEngineTrack, showToast]
  );

  const removeFromQueue = useCallback((idx: number) => {
    const prevQ = queueRef.current;
    if (idx < 0 || idx >= prevQ.length) return;
    const nextQ = prevQ.filter((_, i) => i !== idx);
    setQueue(nextQ);
    if (idx < indexRef.current) {
      setCurrentIndex((c) => Math.max(0, c - 1));
    } else if (idx === indexRef.current) {
      if (nextQ.length === 0) {
        setCurrentIndex(-1);
        setPlaying(false);
        if (activeStreamModeRef.current) localEngineRef.current?.stop();
        else void window.sonora?.player.pause();
      } else {
        const nextIdx = Math.min(idx, nextQ.length - 1);
        setCurrentIndex(nextIdx);
        void startEngineTrack(nextQ[nextIdx]);
      }
    }
  }, [startEngineTrack]);

  const moveQueueItem = useCallback((from: number, to: number) => {
    if (from === to) return;
    setQueue((prev) => {
      const nextQ = [...prev];
      const [moved] = nextQ.splice(from, 1);
      nextQ.splice(to, 0, moved);
      const curIdx = indexRef.current;
      if (curIdx === from) setCurrentIndex(to);
      else if (from < curIdx && to >= curIdx) setCurrentIndex(curIdx - 1);
      else if (from > curIdx && to <= curIdx) setCurrentIndex(curIdx + 1);
      return nextQ;
    });
  }, []);

  const clearUpcomingQueue = useCallback(() => {
    setQueue((prev) => {
      const cur = prev[indexRef.current];
      if (!cur) return [];
      setCurrentIndex(0);
      return [cur];
    });
    showToast('Очередь очищена');
  }, [showToast]);

  const startRadio = useCallback(
    async (track: Track) => {
      if (!window.sonora) return;
      showToast('Запускаем радио по треку…');
      try {
        const radio = await window.sonora.ytm.getRadioQueue(track.videoId);
        const list = radio.length > 0 ? radio : [track];
        const first = list[0];
        setOriginalQueue(list);
        setQueue(list);
        setCurrentIndex(0);
        await startEngineTrack(first);
      } catch {
        showToast('Не удалось загрузить радио');
      }
    },
    [startEngineTrack, showToast]
  );

  const jumpToQueueIndex = useCallback(
    (idx: number) => {
      const q = queueRef.current;
      if (idx < 0 || idx >= q.length) return;
      setCurrentIndex(idx);
      void startEngineTrack(q[idx]);
    },
    [startEngineTrack]
  );

  const setMediaMode = useCallback(
    (m: MediaMode) => {
      void updateSettings({ mediaMode: m });
    },
    [updateSettings]
  );

  const setSleepTimerMinutes = useCallback(
    (mins: number | 'track' | null) => {
      if (mins === null) {
        setSleepTimerEnd(null);
        setSleepAfterTrack(false);
        showToast('Таймер сна отключён');
      } else if (mins === 'track') {
        setSleepTimerEnd(null);
        setSleepAfterTrack(true);
        showToast('Пауза в конце текущего трека');
      } else {
        setSleepAfterTrack(false);
        setSleepTimerEnd(Date.now() + mins * 60_000);
        showToast(`Таймер сна: ${mins} мин`);
      }
    },
    [showToast]
  );

  const toggleMiniPlayer = useCallback(() => {
    void window.sonora?.mini.toggle();
  }, []);

  const startMoodMix = useCallback(
    async (moodQuery: string, label: string) => {
      if (!window.sonora) return;
      showToast(`Подбираем настроение: ${label}…`);
      try {
        const res = await window.sonora.ytm.search(moodQuery, 'songs');
        if (res.tracks.length > 0) {
          setOriginalQueue(res.tracks);
          setQueue(res.tracks);
          setCurrentIndex(0);
          await startEngineTrack(res.tracks[0]);
        } else {
          showToast('Не удалось подобрать треки для этого настроения');
        }
      } catch {
        showToast('Ошибка загрузки настроения');
      }
    },
    [startEngineTrack, showToast]
  );

  const setLyricOffset = useCallback(
    (videoId: string, delta: number | 'reset') => {
      const current = settingsRef.current.lyricOffsets?.[videoId] ?? 0;
      const nextVal = delta === 'reset' ? 0 : Number((current + delta).toFixed(1));
      const clamped = Math.max(-10, Math.min(10, nextVal));
      const nextMap = { ...(settingsRef.current.lyricOffsets ?? {}) };
      if (clamped === 0) delete nextMap[videoId];
      else nextMap[videoId] = clamped;
      void updateSettings({ lyricOffsets: nextMap });
    },
    [updateSettings]
  );

  // Sync Discord Rich Presence whenever track/playing/toggle changes
  useEffect(() => {
    if (!window.sonora) return;
    if (!settings.discordRpc || !currentTrack) {
      window.sonora.discord.update({ enabled: false });
      return;
    }
    window.sonora.discord.update({
      enabled: true,
      title: currentTrack.title,
      artist: artistText(currentTrack.artists),
      thumbnail: currentTrack.thumbnail,
      durationSec: duration || currentTrack.durationSec,
      currentTime: timeAnchorRef.current.time,
      playing,
    });
  }, [settings.discordRpc, currentTrack?.videoId, playing, duration]);

  // Keep refs updated for LocalAudioEngine callbacks
  flushStatsRef.current = flushStats;
  advanceTrackRef.current = advanceTrack;

  // Initialize LocalAudioEngine for Local FLAC/MP3, Navidrome, and Radio Browser streams
  useEffect(() => {
    const engine = new LocalAudioEngine({
      onTick: (tick) => {
        if (!activeStreamModeRef.current) return;
        setCurrentTime(tick.currentTime);
        if (tick.duration > 0) setDuration(tick.duration);
        setBuffering(tick.buffering);
        setPlaying(!tick.paused);
        timeAnchorRef.current = {
          time: tick.currentTime,
          stamp: performance.now(),
          playing: !tick.paused && !tick.buffering,
        };
        if (!tick.paused && !tick.buffering) {
          const now = performance.now();
          const dt = Math.min(0.5, (now - statsSessionRef.current.lastTick) / 1000);
          statsSessionRef.current.lastTick = now;
          statsSessionRef.current.listenedSec += dt;
        } else {
          statsSessionRef.current.lastTick = performance.now();
        }
      },
      onEnded: () => {
        if (!activeStreamModeRef.current) return;
        flushStatsRef.current();
        advanceTrackRef.current(true);
      },
    });
    localEngineRef.current = engine;
    return () => {
      engine.dispose();
      localEngineRef.current = null;
    };
  }, []);

  // Flush listening stats on window close
  useEffect(() => {
    const onUnload = () => flushStatsRef.current();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, []);

  // Sync DSP & volume settings to LocalAudioEngine
  useEffect(() => {
    const engine = localEngineRef.current;
    if (!engine) return;
    engine.setVolume(settings.muted ? 0 : settings.volume);
    engine.setEq(settings.eq);
    engine.setNormalization(Boolean(settings.normalization));
    engine.setPlaybackRate(settings.playbackRate || 1);
    engine.setCrossfadeSec(settings.crossfadeSec || 0);
  }, [settings.volume, settings.muted, settings.eq, settings.normalization, settings.playbackRate, settings.crossfadeSec]);

  // Sleep timer fade-out monitor (respects live mute/volume)
  useEffect(() => {
    if (!sleepTimerEnd) return;
    const timer = window.setInterval(() => {
      const remMs = sleepTimerEnd - Date.now();
      const targetVol = settingsRef.current.muted ? 0 : settingsRef.current.volume;
      if (remMs <= 0) {
        setSleepTimerEnd(null);
        setPlaying(false);
        if (activeStreamModeRef.current) {
          localEngineRef.current?.pause();
          localEngineRef.current?.setVolume(targetVol);
        } else {
          void window.sonora?.player.pause();
          void window.sonora?.player.setVolume(targetVol);
        }
        showToast('Sleep timer stopped playback');
      } else if (remMs <= 10_000 && playing && targetVol > 0) {
        const factor = Math.max(0.05, remMs / 10_000);
        const faded = Math.round(targetVol * factor);
        if (activeStreamModeRef.current) localEngineRef.current?.setVolume(faded);
        else void window.sonora?.player.setVolume(faded);
      }
    }, 500);
    return () => {
      window.clearInterval(timer);
      const restore = settingsRef.current.muted ? 0 : settingsRef.current.volume;
      localEngineRef.current?.setVolume(restore);
      if (window.sonora) {
        void window.sonora.player.setVolume(restore);
      }
    };
  }, [sleepTimerEnd, playing, showToast]);

  // Listen to native engine ticks & track end (stable subscription, no playing dep)
  useEffect(() => {
    if (!window.sonora) return;
    const offTick = window.sonora.player.onTick((tick) => {
      if (activeStreamModeRef.current) return;
      // Ignore stale ticks emitted by the previous track during fast track switching
      if (tick.videoId && currentTrackRef.current && tick.videoId !== currentTrackRef.current.videoId) {
        return;
      }
      setCurrentTime(tick.currentTime);
      if (tick.duration > 0) setDuration(tick.duration);
      setBuffering(tick.buffering);
      if (!tick.buffering && tick.duration > 0) {
        setPlaying(!tick.paused);
      }
      timeAnchorRef.current = {
        time: tick.currentTime,
        stamp: performance.now(),
        playing: !tick.paused && !tick.buffering,
      };
      if (!tick.paused && !tick.buffering) {
        const now = performance.now();
        const dt = Math.min(0.5, (now - statsSessionRef.current.lastTick) / 1000);
        statsSessionRef.current.lastTick = now;
        statsSessionRef.current.listenedSec += dt;
      } else {
        statsSessionRef.current.lastTick = performance.now();
      }
    });

    const offEnded = window.sonora.player.onEnded(() => {
      if (activeStreamModeRef.current) return;
      flushStats();
      advanceTrack(true);
    });

    return () => {
      offTick();
      offEnded();
    };
  }, [advanceTrack, flushStats]);

  // Wire Media Session API for Windows SMTC & keyboard media keys
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      ['play', () => togglePlay()],
      ['pause', () => togglePlay()],
      ['previoustrack', () => prev()],
      ['nexttrack', () => next()],
      [
        'seekto',
        (d) => {
          if (typeof d.seekTime === 'number') seek(d.seekTime);
        },
      ],
    ];
    for (const [action, fn] of handlers) {
      try {
        navigator.mediaSession.setActionHandler(action, fn);
      } catch {
        // ignore unsupported
      }
    }
  }, [togglePlay, prev, next, seek]);

  // Compute active lyric line for Mini-Player sync
  const activeLyric = useMemo(() => {
    if (!lyrics?.synced || lyrics.lines.length === 0) return '';
    for (let i = lyrics.lines.length - 1; i >= 0; i--) {
      if (currentTime >= lyrics.lines[i].startTime) {
        return lyrics.lines[i].text || '';
      }
    }
    return '';
  }, [lyrics, currentTime]);

  // Sync live state to Always-on-Top Mini-Player
  useEffect(() => {
    if (!window.sonora) return;
    window.sonora.mini.syncState({
      track: currentTrack,
      playing,
      buffering,
      currentTime,
      duration,
      accent: palette.accent,
      ambient1: palette.ambient1,
      ambient2: palette.ambient2,
      activeLyric,
      mode: settings.miniPlayerMode,
      theme: settings.theme,
    });
  }, [
    currentTrack,
    playing,
    buffering,
    currentTime,
    duration,
    palette,
    activeLyric,
    settings.miniPlayerMode,
    settings.theme,
  ]);

  // Handle commands sent back from Mini-Player
  useEffect(() => {
    if (!window.sonora) return;
    return window.sonora.mini.onCommand((cmd) => {
      if (cmd.type === 'togglePlay') togglePlay();
      else if (cmd.type === 'next') next();
      else if (cmd.type === 'prev') prev();
      else if (cmd.type === 'like') void toggleLike();
      else if (cmd.type === 'seek' && typeof cmd.value === 'number') seek(cmd.value);
      else if (cmd.type === 'openStage') setStageOpen(true);
    });
  }, [togglePlay, next, prev, toggleLike, seek]);

  const prevProviderRef = useRef(provider);
  useEffect(() => {
    if (prevProviderRef.current !== provider) {
      prevProviderRef.current = provider;
      // Preserve active local/navidrome/radio stream when switching Apple <-> YTM
      if (activeStreamModeRef.current) return;
      setQueue([]);
      setOriginalQueue([]);
      setCurrentIndex(-1);
      setPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      setStageOpen(false);
    }
  }, [provider]);

  // Keyboard shortcuts (Space, Left/Right, L, Q, Esc)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (e.code === 'Space' && route.page === 'yt-watch') return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowRight' && e.ctrlKey) {
        next();
      } else if (e.code === 'ArrowLeft' && e.ctrlKey) {
        prev();
      } else if (e.key === 'Escape' && stageOpen) {
        setStageOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, next, prev, stageOpen, route.page]);

  return (
    <PlayerContext.Provider
      value={{
        queue,
        currentIndex,
        currentTrack,
        playing,
        buffering,
        currentTime,
        duration,
        palette,
        lyrics,
        lyricsVideoId,
        lyricsLoading,
        stageOpen,
        setStageOpen,
        queueOpen,
        setQueueOpen,
        mediaMode: settings.mediaMode,
        setMediaMode,
        sleepTimerEnd,
        sleepAfterTrack,
        setSleepTimerMinutes,
        playTrack,
        togglePlay,
        next,
        prev,
        seek,
        setVolume,
        toggleMute,
        toggleShuffle,
        cycleRepeat,
        toggleAutoplay,
        toggleLike,
        playNextInQueue,
        addToQueue,
        removeFromQueue,
        moveQueueItem,
        clearUpcomingQueue,
        startRadio,
        jumpToQueueIndex,
        toggleMiniPlayer,
        startMoodMix,
        setLyricOffset,
        getInterpolatedTime,
      }}
    >
      {children}
    </PlayerContext.Provider>
  );
};

export function usePlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error('usePlayer must be used inside PlayerProvider');
  return ctx;
}

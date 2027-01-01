import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { DEFAULT_YT_SUBTITLE_PREFS } from '../../electron/services/types';
import type {
  YtBookmark,
  YtCaptionTrack,
  YtDualCue,
  YtPersistedState,
  YtResumeEntry,
  YtSubtitlePrefs,
  YtVideoCard,
  YtVideoTick,
  YtWatchDetails,
} from '../../electron/services/types';
import {
  alignDualCues,
  formatCuesToSrt,
  mergeLiveAiCue,
  parseJson3Captions,
  parseSrtOrVtt,
} from '../providers/ytSubtitles';
import {
  findActiveSponsorSegment,
  parseSponsorSegments,
  SPONSOR_CATEGORY_LABELS,
  type YtSponsorSegment,
} from '../providers/sponsorBlock';
import { useApp } from './AppContext';
import { usePlayer } from './PlayerContext';

const EMPTY_TICK: YtVideoTick = {
  currentTime: 0,
  duration: 0,
  paused: true,
  buffering: false,
  videoId: '',
  quality: 'auto',
  availableQualities: [],
  captionsEnabled: false,
  captionTracks: [],
  activeCaptionLang: '',
  playbackRate: 1,
  ended: false,
};

function base64ToFloat32(b64: string): Float32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const i16 = new Int16Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 2));
  const f32 = new Float32Array(i16.length);
  for (let i = 0; i < i16.length; i++) {
    f32[i] = i16[i] < 0 ? i16[i] / 0x8000 : i16[i] / 0x7fff;
  }
  return f32;
}

function upsertResumeHistory(history: YtResumeEntry[], entry: YtResumeEntry): YtResumeEntry[] {
  const filtered = history.filter((h) => h.card.videoId !== entry.card.videoId);
  return [entry, ...filtered].slice(0, 18);
}

function pickPrimaryTrack(tracks: YtCaptionTrack[], preferredLang: string): YtCaptionTrack | null {
  if (!tracks.length) return null;
  if (preferredLang && preferredLang !== 'auto') {
    const exact = tracks.find((t) => t.langCode === preferredLang && !t.kind);
    if (exact) return exact;
    const anyExact = tracks.find((t) => t.langCode === preferredLang);
    if (anyExact) return anyExact;
    const prefix = tracks.find((t) => t.langCode.startsWith(preferredLang));
    if (prefix) return prefix;
  }
  // Prefer human-made track over ASR when auto
  return tracks.find((t) => t.kind !== 'asr' && t.baseUrl) || tracks.find((t) => t.baseUrl) || tracks[0];
}

function findMatchingTrack(tracks: YtCaptionTrack[], lang: string): YtCaptionTrack | null {
  if (!lang || lang === 'auto') return null;
  return (
    tracks.find((t) => t.langCode === lang && t.kind !== 'asr' && t.baseUrl) ||
    tracks.find((t) => t.langCode === lang && t.baseUrl) ||
    tracks.find((t) => t.langCode.startsWith(lang) && t.baseUrl) ||
    null
  );
}

export type YtSubtitleSource = 'none' | 'youtube' | 'ai' | 'file';

interface YouTubeContextValue {
  activeVideo: YtVideoCard | null;
  watchDetails: YtWatchDetails | null;
  tick: YtVideoTick;
  audioOnly: boolean;
  setAudioOnly: (v: boolean) => void;
  pipOpen: boolean;
  togglePip: () => Promise<void>;
  fullscreen: boolean;
  toggleFullscreen: () => Promise<void>;
  setFullscreen: (fs: boolean) => Promise<void>;
  sidePanel: 'none' | 'comments' | 'related' | 'queue';
  setSidePanel: (p: 'none' | 'comments' | 'related' | 'queue') => void;
  miniBarHidden: boolean;
  dismissMiniBar: () => Promise<void>;
  resumeHistory: YtResumeEntry[];
  removeResumeEntry: (videoId: string) => void;
  videoQueue: YtVideoCard[];
  addToVideoQueue: (card: YtVideoCard) => void;
  removeFromVideoQueue: (videoId: string) => void;
  clearVideoQueue: () => void;
  ytAutoplay: boolean;
  setYtAutoplay: (v: boolean) => void;
  sponsorSegments: YtSponsorSegment[];
  lastSkippedSponsor: { label: string; backSec: number; uuid: string } | null;
  undoLastSponsorSkip: () => void;
  dismissSponsorUndo: () => void;
  bookmarks: YtBookmark[];
  addBookmark: (note: string) => void;
  removeBookmark: (id: string) => void;
  exportSubtitlesSrt: () => Promise<void>;
  podcastVoiceBoost: boolean;
  setPodcastVoiceBoost: (v: boolean) => void;
  podcastSkipSilence: boolean;
  setPodcastSkipSilence: (v: boolean) => void;
  openVideo: (
    card: YtVideoCard,
    opts?: { audioOnly?: boolean; navigateToWatch?: boolean; startSec?: number }
  ) => Promise<void>;
  closeVideo: () => Promise<void>;
  togglePlayPause: () => void;
  seek: (sec: number) => void;
  setQuality: (q: string) => void;
  setRate: (r: number) => void;
  setCaptions: (enabled: boolean, langCode?: string) => void;
  isBackgroundPlaying: boolean;
  subtitlePrefs: YtSubtitlePrefs;
  updateSubtitlePrefs: (partial: Partial<YtSubtitlePrefs>) => void;
  subtitleSource: YtSubtitleSource;
  aiStatus: string;
  aiBusy: boolean;
  startAiSubtitles: () => Promise<void>;
  stopAiSubtitles: () => void;
  loadCustomSrtFile: (rawText: string) => Promise<void>;
  clearCustomSubtitles: () => void;
}

const YouTubeContext = createContext<YouTubeContextValue | null>(null);

export const YouTubeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { navigate, settings, updateSettings, showToast } = useApp();
  const { playing: musicPlaying, togglePlay: toggleMusicPlay } = usePlayer();

  const [activeVideo, setActiveVideo] = useState<YtVideoCard | null>(null);
  const [watchDetails, setWatchDetails] = useState<YtWatchDetails | null>(null);
  const [tick, setTick] = useState<YtVideoTick>(EMPTY_TICK);
  const [audioOnly, setAudioOnlyState] = useState(false);
  const [pipOpen, setPipOpen] = useState(false);
  const [fullscreen, setFullscreenState] = useState(false);
  const [sidePanel, setSidePanel] = useState<'none' | 'comments' | 'related' | 'queue'>('related');
  const [miniBarHidden, setMiniBarHidden] = useState(false);
  const [resumeHistory, setResumeHistory] = useState<YtResumeEntry[]>([]);
  const [videoQueue, setVideoQueue] = useState<YtVideoCard[]>([]);
  const [ytAutoplay, setYtAutoplay] = useState(true);
  const [sponsorSegments, setSponsorSegments] = useState<YtSponsorSegment[]>([]);
  const [lastSkippedSponsor, setLastSkippedSponsor] = useState<{ label: string; backSec: number; uuid: string } | null>(null);
  const [bookmarksByVideo, setBookmarksByVideo] = useState<Record<string, YtBookmark[]>>({});
  const [podcastVoiceBoost, setPodcastVoiceBoost] = useState(false);
  const [podcastSkipSilence, setPodcastSkipSilence] = useState(false);
  const [subtitlePrefs, setSubtitlePrefs] = useState<YtSubtitlePrefs>({ ...DEFAULT_YT_SUBTITLE_PREFS });
  const [subtitleSource, setSubtitleSource] = useState<YtSubtitleSource>('none');
  const [aiStatus, setAiStatus] = useState('');
  const [aiBusy, setAiBusy] = useState(false);

  // Refs for clean async callbacks & persistence without stale closures
  const stateHydratedRef = useRef(false);
  const loadedVideoIdRef = useRef<string | null>(null);
  const activeVideoRef = useRef<YtVideoCard | null>(null);
  const tickRef = useRef<YtVideoTick>(EMPTY_TICK);
  const audioOnlyRef = useRef(false);
  const miniBarHiddenRef = useRef(false);
  const resumeHistoryRef = useRef<YtResumeEntry[]>([]);
  const videoQueueRef = useRef<YtVideoCard[]>([]);
  const bookmarksByVideoRef = useRef<Record<string, YtBookmark[]>>({});
  const watchDetailsRef = useRef<YtWatchDetails | null>(null);
  const ytAutoplayRef = useRef(true);
  const sponsorSegmentsRef = useRef<YtSponsorSegment[]>([]);
  const skippedUuidsRef = useRef<Set<string>>(new Set());
  const sponsorEnabledRef = useRef(true);
  const openVideoRef = useRef<(card: YtVideoCard, opts?: { audioOnly?: boolean; navigateToWatch?: boolean; startSec?: number }) => Promise<void>>(async () => {});
  const autoAdvancedForRef = useRef<string>('');
  const subtitlePrefsRef = useRef<YtSubtitlePrefs>({ ...DEFAULT_YT_SUBTITLE_PREFS });
  const subtitleSourceRef = useRef<YtSubtitleSource>('none');
  const lastSavedAtRef = useRef(0);
  const lastCustomCuesRef = useRef<YtDualCue[]>([]);
  const loadedSubsKeyRef = useRef('');
  const aiWorkerRef = useRef<Worker | null>(null);
  const aiActiveRef = useRef(false);
  const aiChunkSeqRef = useRef(0);
  const aiAutoTriedForRef = useRef('');
  const userForcedModeRef = useRef<Record<string, 'file' | 'ai'>>({});

  activeVideoRef.current = activeVideo;
  tickRef.current = tick;
  audioOnlyRef.current = audioOnly;
  miniBarHiddenRef.current = miniBarHidden;
  resumeHistoryRef.current = resumeHistory;
  videoQueueRef.current = videoQueue;
  bookmarksByVideoRef.current = bookmarksByVideo;
  watchDetailsRef.current = watchDetails;
  ytAutoplayRef.current = ytAutoplay;
  sponsorSegmentsRef.current = sponsorSegments;
  sponsorEnabledRef.current = settings.sponsorBlock !== false;
  subtitlePrefsRef.current = subtitlePrefs;
  subtitleSourceRef.current = subtitleSource;

  const persistNow = useCallback(
    (overrides?: {
      lastActive?: (YtResumeEntry & { miniBarHidden: boolean }) | null;
      resumeHistory?: YtResumeEntry[];
      subtitlePrefs?: YtSubtitlePrefs;
      miniBarHidden?: boolean;
      bookmarks?: Record<string, YtBookmark[]>;
      queue?: YtVideoCard[];
    }) => {
      const yt = window.sonora?.youtube;
      if (!yt || !stateHydratedRef.current) return;

      const curCard = activeVideoRef.current;
      const curTick = tickRef.current;
      const curHidden = overrides?.miniBarHidden ?? miniBarHiddenRef.current;
      let nextHistory = overrides?.resumeHistory ?? resumeHistoryRef.current;
      let nextLast: (YtResumeEntry & { miniBarHidden: boolean }) | null = null;

      if (overrides && 'lastActive' in overrides) {
        nextLast = overrides.lastActive ?? null;
      } else if (curCard) {
        const entry: YtResumeEntry = {
          card: curCard,
          currentTime: Math.max(0, curTick.currentTime || 0),
          duration: Math.max(0, curTick.duration || 0),
          audioOnly: audioOnlyRef.current,
          updatedAt: Date.now(),
        };
        nextLast = { ...entry, miniBarHidden: curHidden };
        if (entry.currentTime > 1 || entry.duration > 0) {
          nextHistory = upsertResumeHistory(nextHistory, entry);
          resumeHistoryRef.current = nextHistory;
          setResumeHistory(nextHistory);
        }
      }

      const payload: YtPersistedState = {
        lastActive: nextLast,
        resumeHistory: nextHistory,
        subtitlePrefs: overrides?.subtitlePrefs ?? subtitlePrefsRef.current,
        bookmarks: overrides?.bookmarks ?? bookmarksByVideoRef.current,
        queue: overrides?.queue ?? videoQueueRef.current,
      };
      lastSavedAtRef.current = Date.now();
      void yt.saveState(payload);
    },
    []
  );

  // Hydrate persisted state once on mount — preserve any mutations made before hydration completed
  useEffect(() => {
    const yt = window.sonora?.youtube;
    if (!yt) return;
    let cancelled = false;
    void yt.getSavedState().then((saved) => {
      if (cancelled) return;
      stateHydratedRef.current = true;
      setSubtitlePrefs({ ...DEFAULT_YT_SUBTITLE_PREFS, ...(saved.subtitlePrefs || {}) });
      const hist = Array.isArray(saved.resumeHistory) ? saved.resumeHistory : [];
      if (resumeHistoryRef.current.length === 0) {
        setResumeHistory(hist);
        resumeHistoryRef.current = hist;
      }
      if (saved.bookmarks && typeof saved.bookmarks === 'object') {
        const mergedBm = { ...saved.bookmarks, ...bookmarksByVideoRef.current };
        setBookmarksByVideo(mergedBm);
        bookmarksByVideoRef.current = mergedBm;
      }
      if (Array.isArray(saved.queue) && videoQueueRef.current.length === 0) {
        setVideoQueue(saved.queue);
        videoQueueRef.current = saved.queue;
      }

      if (!activeVideoRef.current && saved.lastActive && saved.lastActive.card?.videoId) {
        const la = saved.lastActive;
        setActiveVideo(la.card);
        setAudioOnlyState(Boolean(la.audioOnly));
        setMiniBarHidden(Boolean(la.miniBarHidden));
        setTick({
          ...EMPTY_TICK,
          videoId: la.card.videoId,
          currentTime: Math.max(0, la.currentTime || 0),
          duration: Math.max(0, la.duration || 0),
          paused: true,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Save state on window close / tab hide
  useEffect(() => {
    const flush = () => persistNow();
    const onVis = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('beforeunload', flush);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [persistNow]);

  // Sync Sonora accent color to the in-video HUD scrubber
  useEffect(() => {
    const accent = settings.custom?.accentColor || '#FA243C';
    void window.sonora?.youtube?.setAccentColor(accent);
  }, [settings.custom?.accentColor]);

  // Sync chapters to the in-video HUD scrubber
  useEffect(() => {
    if (!watchDetails) return;
    void window.sonora?.youtube?.setChapters(watchDetails.chapters || []);
  }, [watchDetails?.videoId, watchDetails?.chapters?.length]);

  // Sync Podcast DSP mode (Voice Boost + Silence Skipper) to video engine
  useEffect(() => {
    void window.sonora?.youtube?.setPodcastMode?.({
      voiceBoost: podcastVoiceBoost,
      skipSilence: podcastSkipSilence,
    });
  }, [podcastVoiceBoost, podcastSkipSilence, activeVideo?.videoId]);

  // Fetch SponsorBlock segments when active video changes
  useEffect(() => {
    const vid = activeVideo?.videoId;
    const yt = window.sonora?.youtube;
    const fetcher = window.sonora?.httpFetch;
    skippedUuidsRef.current = new Set();
    setLastSkippedSponsor(null);
    if (!vid || !fetcher) {
      setSponsorSegments([]);
      sponsorSegmentsRef.current = [];
      void yt?.setSponsorSegments?.([]);
      return;
    }
    let cancelled = false;
    const url =
      'https://sponsor.ajay.app/api/skipSegments?videoID=' +
      encodeURIComponent(vid) +
      '&categories=%5B%22sponsor%22%2C%22intro%22%2C%22outro%22%2C%22selfpromo%22%2C%22interaction%22%5D';
    void fetcher(url, 8000)
      .then((res) => {
        if (cancelled) return;
        const parsed = res.ok && res.body ? parseSponsorSegments(JSON.parse(res.body)) : [];
        setSponsorSegments(parsed);
        sponsorSegmentsRef.current = parsed;
        void yt?.setSponsorSegments?.(sponsorEnabledRef.current ? parsed : []);
      })
      .catch(() => {
        if (!cancelled) {
          setSponsorSegments([]);
          sponsorSegmentsRef.current = [];
          void yt?.setSponsorSegments?.([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeVideo?.videoId]);

  const stopAiSubtitles = useCallback(() => {
    aiActiveRef.current = false;
    setAiBusy(false);
    setAiStatus('');
    void window.sonora?.youtube?.setAudioCapture(false);
  }, []);

  const pushSubsToPlayer = useCallback(
    (cues: YtDualCue[], enabled: boolean, statusText?: string) => {
      lastCustomCuesRef.current = cues;
      void window.sonora?.youtube?.setCustomSubtitles(cues, {
        enabled,
        fontSize: subtitlePrefsRef.current.fontSize,
        statusText,
      });
    },
    []
  );

  const ensureAiWorker = useCallback(() => {
    if (aiWorkerRef.current) return aiWorkerRef.current;
    const worker = new Worker(new URL('../workers/whisperWorker.ts', import.meta.url), {
      type: 'module',
    });
    worker.addEventListener('message', (ev: MessageEvent) => {
      const msg = ev.data as {
        type: string;
        percent?: number;
        status?: string;
        message?: string;
        videoId?: string;
        startMs?: number;
        endMs?: number;
        text?: string;
      };
      if (!msg) return;
      if (msg.type === 'progress') {
        setAiStatus(msg.status || `Загрузка AI-модели ${msg.percent ?? 0}%…`);
      } else if (msg.type === 'ready') {
        setAiStatus('AI-субтитры активны');
        setAiBusy(false);
        pushSubsToPlayer(lastCustomCuesRef.current, true, 'AI-субтитры активны');
      } else if (msg.type === 'error') {
        setAiBusy(false);
        setAiStatus(`Ошибка AI: ${msg.message || 'не удалось загрузить модель'}`);
        showToast('Не удалось запустить AI-субтитры — проверьте интернет');
      } else if (msg.type === 'result' && msg.text) {
        const curVid = activeVideoRef.current?.videoId;
        if (!curVid || msg.videoId !== curVid || !aiActiveRef.current) return;
        const prefs = subtitlePrefsRef.current;
        if (prefs.mode === 'off') return;
        const startMs = msg.startMs ?? 0;
        const endMs = msg.endMs ?? startMs + 3200;
        const baseText = msg.text.trim();
        if (!baseText) return;

        const applyCue = (secondary?: string) => {
          const merged = mergeLiveAiCue(lastCustomCuesRef.current, {
            startMs,
            endMs,
            primary: baseText,
            secondary,
          });
          lastCustomCuesRef.current = merged;
          setSubtitleSource('ai');
          pushSubsToPlayer(merged, true);
        };

        if (prefs.mode === 'dual' && prefs.secondaryLang && window.sonora?.youtube) {
          void window.sonora.youtube
            .translateBatch([baseText], prefs.secondaryLang)
            .then(([tr]) => {
              if (!aiActiveRef.current || activeVideoRef.current?.videoId !== curVid) return;
              applyCue(tr && tr !== baseText ? tr : undefined);
            })
            .catch(() => {
              if (!aiActiveRef.current || activeVideoRef.current?.videoId !== curVid) return;
              applyCue();
            });
        } else {
          applyCue();
        }
      }
    });
    aiWorkerRef.current = worker;
    return worker;
  }, [pushSubsToPlayer, showToast]);

  const startAiSubtitles = useCallback(async () => {
    const yt = window.sonora?.youtube;
    const vid = activeVideoRef.current?.videoId;
    if (!yt || !vid) return;

    userForcedModeRef.current[vid] = 'ai';
    if (subtitlePrefsRef.current.mode === 'off') {
      const nextPrefs: YtSubtitlePrefs = { ...subtitlePrefsRef.current, mode: 'dual' };
      setSubtitlePrefs(nextPrefs);
      subtitlePrefsRef.current = nextPrefs;
      persistNow({ subtitlePrefs: nextPrefs });
    }

    aiActiveRef.current = true;
    setAiBusy(true);
    setSubtitleSource('ai');
    setAiStatus('Инициализация Whisper AI…');
    lastCustomCuesRef.current = [];
    pushSubsToPlayer([], true, 'Запуск AI-субтитров…');

    const worker = ensureAiWorker();
    worker.postMessage({ type: 'init' });
    await yt.setAudioCapture(true);
  }, [ensureAiWorker, persistNow, pushSubsToPlayer]);

  // Terminate AI Whisper worker on unmount
  useEffect(() => {
    return () => {
      if (aiWorkerRef.current) {
        aiWorkerRef.current.terminate();
        aiWorkerRef.current = null;
      }
    };
  }, []);

  const clearCustomSubtitles = useCallback(() => {
    stopAiSubtitles();
    const vid = activeVideoRef.current?.videoId;
    if (vid) delete userForcedModeRef.current[vid];
    loadedSubsKeyRef.current = '';
    setSubtitleSource('none');
    lastCustomCuesRef.current = [];
    pushSubsToPlayer([], false);
  }, [stopAiSubtitles, pushSubsToPlayer]);

  const updateSubtitlePrefs = useCallback(
    (partial: Partial<YtSubtitlePrefs>) => {
      const next: YtSubtitlePrefs = { ...subtitlePrefsRef.current, ...partial };
      subtitlePrefsRef.current = next;
      setSubtitlePrefs(next);
      persistNow({ subtitlePrefs: next });
      if (next.mode === 'off') {
        stopAiSubtitles();
        loadedSubsKeyRef.current = '';
        setSubtitleSource('none');
        pushSubsToPlayer([], false);
      } else if (subtitleSourceRef.current === 'file' || subtitleSourceRef.current === 'ai') {
        pushSubsToPlayer(lastCustomCuesRef.current, true);
      } else {
        // Force reload of YouTube tracks for new lang/mode
        loadedSubsKeyRef.current = '';
      }
    },
    [persistNow, pushSubsToPlayer, stopAiSubtitles]
  );

  const loadCustomSrtFile = useCallback(
    async (rawText: string) => {
      const yt = window.sonora?.youtube;
      const vid = activeVideoRef.current?.videoId || '__file__';
      const parsed = parseSrtOrVtt(rawText);
      if (!parsed.length) {
        showToast('В файле не найдены субтитры SRT/VTT');
        return;
      }
      stopAiSubtitles();
      userForcedModeRef.current[vid] = 'file';
      const prefs = subtitlePrefsRef.current;
      const nextMode = prefs.mode === 'off' ? 'single' : prefs.mode;
      if (prefs.mode === 'off') {
        const nextPrefs = { ...prefs, mode: nextMode };
        setSubtitlePrefs(nextPrefs);
        subtitlePrefsRef.current = nextPrefs;
        persistNow({ subtitlePrefs: nextPrefs });
      }
      let dual: YtDualCue[] = alignDualCues(parsed, []);
      if (nextMode === 'dual' && prefs.secondaryLang && yt) {
        setAiStatus('Translating subtitles…');
        try {
          const tr = await yt.translateBatch(parsed.map((c) => c.text), prefs.secondaryLang);
          if ((activeVideoRef.current?.videoId || '__file__') !== vid) return;
          dual = parsed.map((c, idx) => ({
            startMs: c.startMs,
            endMs: c.endMs,
            primary: c.text,
            secondary: tr[idx] && tr[idx] !== c.text ? tr[idx] : undefined,
          }));
        } catch {
          showToast('Subtitle translation failed — loaded original cues');
        } finally {
          setAiStatus('');
        }
      }
      setSubtitleSource('file');
      pushSubsToPlayer(dual, true, `Loaded subtitle file (${dual.length})`);
      showToast(`Loaded ${dual.length} subtitle lines`);
    },
    [persistNow, pushSubsToPlayer, showToast, stopAiSubtitles]
  );

  // Orchestrate built-in YouTube dual subtitles + Whisper AI fallback
  useEffect(() => {
    const yt = window.sonora?.youtube;
    const vid = activeVideo?.videoId;
    if (!yt || !vid || subtitlePrefs.mode === 'off') return;
    if (loadedVideoIdRef.current !== vid) return;
    if (userForcedModeRef.current[vid] === 'file' || userForcedModeRef.current[vid] === 'ai') return;

    const tracks = tick.captionTracks || [];
    if (tracks.length > 0) {
      const key = `${vid}|${subtitlePrefs.mode}|${subtitlePrefs.primaryLang}|${subtitlePrefs.secondaryLang}|${tracks.map((t) => t.langCode + (t.kind || '')).join(',')}`;
      if (loadedSubsKeyRef.current === key) return;

      stopAiSubtitles();
      let cancelled = false;
      void (async () => {
        const primaryTrack = pickPrimaryTrack(tracks, subtitlePrefs.primaryLang);
        if (!primaryTrack?.baseUrl) return;
        const pJson = await yt.fetchCaptionTrackJson(primaryTrack.baseUrl);
        if (cancelled) return;
        const primaryCues = parseJson3Captions(pJson);
        if (!primaryCues.length) return;
        loadedSubsKeyRef.current = key;

        let dual: YtDualCue[] = alignDualCues(primaryCues, []);
        if (
          subtitlePrefs.mode === 'dual' &&
          subtitlePrefs.secondaryLang &&
          !primaryTrack.langCode.startsWith(subtitlePrefs.secondaryLang)
        ) {
          const secTrack = findMatchingTrack(tracks, subtitlePrefs.secondaryLang);
          let secondaryCues = [] as ReturnType<typeof parseJson3Captions>;
          if (secTrack?.baseUrl) {
            const sJson = await yt.fetchCaptionTrackJson(secTrack.baseUrl);
            secondaryCues = parseJson3Captions(sJson);
          } else if (primaryTrack.isTranslatable !== false) {
            const sJson = await yt.fetchCaptionTrackJson(primaryTrack.baseUrl, subtitlePrefs.secondaryLang);
            secondaryCues = parseJson3Captions(sJson);
          }
          if (cancelled) return;
          if (secondaryCues.length) {
            dual = alignDualCues(primaryCues, secondaryCues);
          } else {
            const translated = await yt.translateBatch(
              primaryCues.map((c) => c.text),
              subtitlePrefs.secondaryLang
            );
            if (cancelled) return;
            dual = primaryCues.map((c, idx) => ({
              startMs: c.startMs,
              endMs: c.endMs,
              primary: c.text,
              secondary: translated[idx] && translated[idx] !== c.text ? translated[idx] : undefined,
            }));
          }
        }
        if (cancelled) return;
        setSubtitleSource('youtube');
        setAiStatus('');
        pushSubsToPlayer(dual, true);
      })();
      return () => {
        cancelled = true;
      };
    }

    // No built-in tracks: wait ~2.2s after playback starts, then launch AI auto-fallback if enabled
    if (
      subtitlePrefs.aiAutoFallback &&
      !tick.paused &&
      tick.duration > 0 &&
      aiAutoTriedForRef.current !== vid &&
      !aiActiveRef.current
    ) {
      const timer = window.setTimeout(() => {
        if (
          activeVideoRef.current?.videoId === vid &&
          (tickRef.current.captionTracks || []).length === 0 &&
          subtitlePrefsRef.current.mode !== 'off' &&
          subtitlePrefsRef.current.aiAutoFallback &&
          !userForcedModeRef.current[vid]
        ) {
          aiAutoTriedForRef.current = vid;
          void startAiSubtitles();
        }
      }, 2200);
      return () => window.clearTimeout(timer);
    }
  }, [
    activeVideo?.videoId,
    tick.captionTracks,
    tick.paused,
    tick.duration,
    subtitlePrefs.mode,
    subtitlePrefs.primaryLang,
    subtitlePrefs.secondaryLang,
    subtitlePrefs.aiAutoFallback,
    pushSubsToPlayer,
    startAiSubtitles,
    stopAiSubtitles,
  ]);

  // Native WebView2 event subscriptions
  useEffect(() => {
    const yt = window.sonora?.youtube;
    if (!yt) return;
    const offTick = yt.onTick((t) => {
      // Ignore stale ticks from a previously playing video during rapid switches
      if (t.videoId && activeVideoRef.current && t.videoId !== activeVideoRef.current.videoId) {
        return;
      }
      setTick(t);
      tickRef.current = t;

      // SponsorBlock auto-skip
      if (
        sponsorEnabledRef.current &&
        !t.paused &&
        t.videoId &&
        sponsorSegmentsRef.current.length > 0
      ) {
        const hit = findActiveSponsorSegment(sponsorSegmentsRef.current, t.currentTime);
        if (hit && !skippedUuidsRef.current.has(hit.uuid)) {
          skippedUuidsRef.current.add(hit.uuid);
          const label = SPONSOR_CATEGORY_LABELS[hit.category] || hit.category;
          setLastSkippedSponsor({ label, backSec: Math.max(0, hit.startSec), uuid: hit.uuid });
          void yt.seek(hit.endSec);
          showToast(`SponsorBlock skipped ${label}`);
        }
      }

      if (!t.paused && Date.now() - lastSavedAtRef.current > 3000) {
        persistNow();
      }
      if (t.ended) {
        persistNow();
        const curVid = activeVideoRef.current?.videoId || '';
        if (curVid && ytAutoplayRef.current && autoAdvancedForRef.current !== curVid) {
          autoAdvancedForRef.current = curVid;
          const q = videoQueueRef.current;
          if (q.length > 0) {
            const [nextCard, ...rest] = q;
            setVideoQueue(rest);
            videoQueueRef.current = rest;
            persistNow({ queue: rest });
            void openVideoRef.current(nextCard, { navigateToWatch: false, startSec: 0 });
          } else {
            const rel = watchDetailsRef.current?.related?.[0];
            if (rel) {
              void openVideoRef.current(rel, { navigateToWatch: false, startSec: 0 });
            }
          }
        }
      }
    });
    const offPipClosed = yt.onPipClosed(() => setPipOpen(false));
    const offPipReturn = yt.onPipReturn(() => {
      setPipOpen(false);
      if (activeVideoRef.current) {
        navigate({ page: 'yt-watch', videoId: activeVideoRef.current.videoId });
      }
    });
    const offFs = yt.onFullscreenChanged((fs) => setFullscreenState(Boolean(fs)));
    const offReqPip = yt.onRequestPip(() => {
      const cur = activeVideoRef.current;
      if (!cur) return;
      void yt.togglePip(cur.title).then((opened) => {
        setPipOpen(opened);
        if (opened) setAudioOnlyState(false);
      });
    });
    const offVol = yt.onVolumeChanged((v) => {
      void updateSettings({ volume: v.volume, muted: v.muted });
    });
    const offCc = yt.onCcToggle(() => {
      const cur = subtitlePrefsRef.current;
      const nextMode = cur.mode === 'off' ? 'dual' : 'off';
      updateSubtitlePrefs({ mode: nextMode });
      showToast(nextMode === 'dual' ? 'Двойные субтитры включены' : 'Субтитры выключены');
    });
    const offAudioChunk = yt.onAudioChunk((chunk) => {
      if (!aiActiveRef.current) return;
      if (chunk.silentStream) {
        setAiBusy(false);
        setAiStatus('Поток защищён — загрузите файл .SRT/.VTT');
        showToast('Аудиопоток недоступен для захвата AI — можно загрузить .SRT/.VTT');
        return;
      }
      if (!chunk.pcmBase64 || !chunk.videoId) return;
      if (chunk.videoId !== activeVideoRef.current?.videoId) return;
      let pcm: Float32Array;
      try {
        pcm = base64ToFloat32(chunk.pcmBase64);
      } catch {
        return;
      }
      const worker = ensureAiWorker();
      aiChunkSeqRef.current += 1;
      worker.postMessage(
        {
          type: 'transcribe',
          id: aiChunkSeqRef.current,
          videoId: chunk.videoId,
          startMs: chunk.startMs,
          endMs: chunk.endMs,
          pcm,
          language: subtitlePrefsRef.current.primaryLang,
        },
        [pcm.buffer]
      );
    });
    return () => {
      offTick();
      offPipClosed();
      offPipReturn();
      offFs();
      offReqPip();
      offVol();
      offCc();
      offAudioChunk();
    };
  }, [ensureAiWorker, navigate, persistNow, showToast, updateSettings, updateSubtitlePrefs]);

  // If music starts playing, gently pause YouTube video so audio streams never clash
  useEffect(() => {
    if (musicPlaying && activeVideo && !tick.paused) {
      void window.sonora?.youtube?.pause();
      persistNow();
    }
  }, [musicPlaying]);

  const setAudioOnly = useCallback(
    (v: boolean) => {
      setAudioOnlyState(v);
      audioOnlyRef.current = v;
      persistNow();
    },
    [persistNow]
  );

  const openVideo = useCallback(
    async (
      card: YtVideoCard,
      opts?: { audioOnly?: boolean; navigateToWatch?: boolean; startSec?: number }
    ) => {
      const yt = window.sonora?.youtube;
      if (!yt) return;
      autoAdvancedForRef.current = '';
      if (musicPlaying) toggleMusicPlay();

      // Determine resume position from history if not explicitly provided
      let startSec = typeof opts?.startSec === 'number' ? opts.startSec : 0;
      if (opts?.startSec === undefined) {
        const saved = resumeHistoryRef.current.find((h) => h.card.videoId === card.videoId);
        if (saved && saved.currentTime > 5 && (saved.duration === 0 || saved.currentTime < saved.duration - 15)) {
          startSec = saved.currentTime;
        }
      }

      if (activeVideoRef.current?.videoId !== card.videoId) {
        stopAiSubtitles();
        loadedSubsKeyRef.current = '';
        lastCustomCuesRef.current = [];
        setSubtitleSource('none');
      }

      setActiveVideo(card);
      activeVideoRef.current = card;
      setMiniBarHidden(false);
      miniBarHiddenRef.current = false;
      loadedVideoIdRef.current = card.videoId;
      setWatchDetails(null);
      setTick({
        ...EMPTY_TICK,
        videoId: card.videoId,
        currentTime: startSec,
        paused: false,
        buffering: true,
      });
      if (opts?.audioOnly !== undefined) {
        setAudioOnlyState(opts.audioOnly);
        audioOnlyRef.current = opts.audioOnly;
      }
      if (opts?.navigateToWatch !== false) {
        navigate({ page: 'yt-watch', videoId: card.videoId });
      }

      if (pipOpen) {
        void yt.setPipMeta(card.title);
      }

      void yt.setAccentColor(settings.custom?.accentColor || '#FA243C');
      void yt.load(card.videoId, {
        volume: settings.muted ? 0 : settings.volume,
        quality: 'auto',
        startSec,
      });

      if (startSec > 5) {
        const m = Math.floor(startSec / 60);
        const s = String(Math.floor(startSec % 60)).padStart(2, '0');
        showToast(`Продолжаем с ${m}:${s}`);
      }

      try {
        const details = await yt.getWatchDetails(card.videoId);
        if (activeVideoRef.current?.videoId !== card.videoId) return;
        setWatchDetails(details);
        void yt.setChapters(details.chapters || []);
        setActiveVideo((prev) =>
          prev && prev.videoId === card.videoId
            ? {
                ...prev,
                title: details.title || prev.title,
                channelName: details.channelName || prev.channelName,
                channelId: details.channelId || prev.channelId,
                channelAvatar: details.channelAvatar || prev.channelAvatar,
              }
            : prev
        );
      } catch {
        // non-fatal; player still works
      }
      persistNow({ miniBarHidden: false });
    },
    [
      musicPlaying,
      toggleMusicPlay,
      navigate,
      pipOpen,
      settings.muted,
      settings.volume,
      settings.custom?.accentColor,
      persistNow,
      showToast,
      stopAiSubtitles,
    ]
  );

  const dismissMiniBar = useCallback(async () => {
    const yt = window.sonora?.youtube;
    if (yt && loadedVideoIdRef.current) {
      await yt.pause().catch(() => {});
    }
    setTick((prev) => ({ ...prev, paused: true }));
    tickRef.current = { ...tickRef.current, paused: true };
    setMiniBarHidden(true);
    miniBarHiddenRef.current = true;
    persistNow({ miniBarHidden: true });
    showToast('Видео сохранено в «Продолжить просмотр»');
  }, [persistNow, showToast]);

  const removeResumeEntry = useCallback(
    (videoId: string) => {
      const nextHist = resumeHistoryRef.current.filter((h) => h.card.videoId !== videoId);
      setResumeHistory(nextHist);
      resumeHistoryRef.current = nextHist;
      const la =
        activeVideoRef.current?.videoId === videoId
          ? null
          : activeVideoRef.current
            ? {
                card: activeVideoRef.current,
                currentTime: tickRef.current.currentTime,
                duration: tickRef.current.duration,
                audioOnly: audioOnlyRef.current,
                updatedAt: Date.now(),
                miniBarHidden: miniBarHiddenRef.current,
              }
            : null;
      persistNow({ lastActive: la, resumeHistory: nextHist });
    },
    [persistNow]
  );

  const closeVideo = useCallback(async () => {
    stopAiSubtitles();
    const yt = window.sonora?.youtube;
    if (yt) {
      if (fullscreen) {
        await yt.setFullscreen(false).catch(() => {});
        setFullscreenState(false);
      }
      await yt.pause().catch(() => {});
      await yt.setBounds({ x: 0, y: 0, width: 320, height: 180, visible: false }).catch(() => {});
      if (pipOpen) {
        await yt.togglePip().catch(() => {});
        setPipOpen(false);
      }
    }
    // Preserve final playback position in Resume History even when explicitly closed
    const closingCard = activeVideoRef.current;
    let nextHist = resumeHistoryRef.current;
    if (closingCard && (tickRef.current.currentTime > 1 || tickRef.current.duration > 0)) {
      const entry: YtResumeEntry = {
        card: closingCard,
        currentTime: Math.max(0, tickRef.current.currentTime || 0),
        duration: Math.max(0, tickRef.current.duration || 0),
        audioOnly: audioOnlyRef.current,
        updatedAt: Date.now(),
      };
      nextHist = upsertResumeHistory(nextHist, entry);
      resumeHistoryRef.current = nextHist;
      setResumeHistory(nextHist);
    }
    persistNow({ lastActive: null, resumeHistory: nextHist });
    loadedVideoIdRef.current = null;
    setActiveVideo(null);
    activeVideoRef.current = null;
    setWatchDetails(null);
    setTick(EMPTY_TICK);
    setAudioOnlyState(false);
    setMiniBarHidden(false);
    setSubtitleSource('none');
  }, [fullscreen, persistNow, pipOpen, stopAiSubtitles]);

  const togglePip = useCallback(async () => {
    const yt = window.sonora?.youtube;
    if (!yt || !activeVideo) return;
    if (loadedVideoIdRef.current !== activeVideo.videoId) {
      await openVideo(activeVideo, { audioOnly: false, navigateToWatch: false, startSec: tickRef.current.currentTime });
    }
    const opened = await yt.togglePip(activeVideo.title);
    setPipOpen(opened);
    if (opened) setAudioOnlyState(false);
  }, [activeVideo, openVideo]);

  const setFullscreen = useCallback(async (fs: boolean) => {
    const yt = window.sonora?.youtube;
    if (!yt) return;
    const actual = await yt.setFullscreen(fs);
    setFullscreenState(Boolean(actual));
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const yt = window.sonora?.youtube;
    if (!yt || !activeVideo) return;
    if (loadedVideoIdRef.current !== activeVideo.videoId) {
      await openVideo(activeVideo, { audioOnly: false, navigateToWatch: false, startSec: tickRef.current.currentTime });
    }
    const actual = await yt.toggleFullscreen();
    setFullscreenState(Boolean(actual));
  }, [activeVideo, openVideo]);

  const togglePlayPause = useCallback(() => {
    const yt = window.sonora?.youtube;
    const cur = activeVideoRef.current;
    if (!yt || !cur) return;
    if (loadedVideoIdRef.current !== cur.videoId) {
      void openVideo(cur, { navigateToWatch: false, startSec: tickRef.current.currentTime });
      return;
    }
    if (tickRef.current.paused) {
      if (musicPlaying) toggleMusicPlay();
      void yt.play();
    } else {
      void yt.pause();
      persistNow();
    }
  }, [musicPlaying, openVideo, persistNow, toggleMusicPlay]);

  const seek = useCallback(
    (sec: number) => {
      const clamped = Math.max(0, tickRef.current.duration > 0 ? Math.min(tickRef.current.duration, sec) : sec);
      setTick((prev) => ({ ...prev, currentTime: clamped }));
      tickRef.current = { ...tickRef.current, currentTime: clamped };
      if (loadedVideoIdRef.current === activeVideoRef.current?.videoId) {
        void window.sonora?.youtube?.seek(clamped);
      }
      persistNow();
    },
    [persistNow]
  );

  const setQuality = useCallback((q: string) => {
    void window.sonora?.youtube?.setQuality(q);
  }, []);

  const setRate = useCallback((r: number) => {
    void window.sonora?.youtube?.setRate(r);
    setTick((prev) => ({ ...prev, playbackRate: r }));
  }, []);

  const setCaptions = useCallback((enabled: boolean, langCode?: string) => {
    void window.sonora?.youtube?.setCaptions(enabled, langCode);
  }, []);

  openVideoRef.current = openVideo;

  const addToVideoQueue = useCallback(
    (card: YtVideoCard) => {
      const cur = videoQueueRef.current;
      if (cur.some((v) => v.videoId === card.videoId)) {
        showToast('Already in YouTube queue');
        return;
      }
      const nextQ = [...cur, card];
      setVideoQueue(nextQ);
      videoQueueRef.current = nextQ;
      persistNow({ queue: nextQ });
      showToast('Added to YouTube queue');
    },
    [persistNow, showToast]
  );

  const removeFromVideoQueue = useCallback(
    (videoId: string) => {
      const nextQ = videoQueueRef.current.filter((v) => v.videoId !== videoId);
      setVideoQueue(nextQ);
      videoQueueRef.current = nextQ;
      persistNow({ queue: nextQ });
    },
    [persistNow]
  );

  const clearVideoQueue = useCallback(() => {
    setVideoQueue([]);
    videoQueueRef.current = [];
    persistNow({ queue: [] });
  }, [persistNow]);

  const undoLastSponsorSkip = useCallback(() => {
    if (!lastSkippedSponsor) return;
    seek(lastSkippedSponsor.backSec);
    setLastSkippedSponsor(null);
  }, [lastSkippedSponsor, seek]);

  const dismissSponsorUndo = useCallback(() => {
    setLastSkippedSponsor(null);
  }, []);

  useEffect(() => {
    if (!lastSkippedSponsor) return;
    const timer = window.setTimeout(() => setLastSkippedSponsor(null), 8000);
    return () => window.clearTimeout(timer);
  }, [lastSkippedSponsor]);

  const bookmarks = activeVideo ? bookmarksByVideo[activeVideo.videoId] || [] : [];

  const addBookmark = useCallback(
    (note: string) => {
      const vid = activeVideoRef.current?.videoId;
      if (!vid) return;
      const entry: YtBookmark = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        videoId: vid,
        timeSec: Math.max(0, tickRef.current.currentTime || 0),
        note: note.trim() || 'Bookmark',
        createdAt: Date.now(),
      };
      const existing = bookmarksByVideoRef.current[vid] || [];
      const nextList = [...existing, entry].sort((a, b) => a.timeSec - b.timeSec);
      const nextMap = { ...bookmarksByVideoRef.current, [vid]: nextList };
      setBookmarksByVideo(nextMap);
      bookmarksByVideoRef.current = nextMap;
      persistNow({ bookmarks: nextMap });
      showToast('Bookmark saved');
    },
    [persistNow, showToast]
  );

  const removeBookmark = useCallback(
    (id: string) => {
      const vid = activeVideoRef.current?.videoId;
      if (!vid) return;
      const nextList = (bookmarksByVideoRef.current[vid] || []).filter((b) => b.id !== id);
      const nextMap = { ...bookmarksByVideoRef.current, [vid]: nextList };
      setBookmarksByVideo(nextMap);
      bookmarksByVideoRef.current = nextMap;
      persistNow({ bookmarks: nextMap });
    },
    [persistNow]
  );

  // Sync SponsorBlock scrubber markers immediately when toggled
  useEffect(() => {
    const enabled = settings.sponsorBlock !== false;
    void window.sonora?.youtube?.setSponsorSegments?.(enabled ? sponsorSegments : []);
  }, [settings.sponsorBlock, sponsorSegments]);

  const exportSubtitlesSrt = useCallback(async () => {
    let cues = lastCustomCuesRef.current;
    if (!cues.length) {
      const yt = window.sonora?.youtube;
      const primaryTrack = pickPrimaryTrack(tickRef.current.captionTracks || [], subtitlePrefsRef.current.primaryLang);
      if (yt && primaryTrack?.baseUrl) {
        try {
          const pJson = await yt.fetchCaptionTrackJson(primaryTrack.baseUrl);
          const parsed = parseJson3Captions(pJson);
          cues = alignDualCues(parsed, []);
        } catch {
          cues = [];
        }
      }
    }
    if (!cues.length) {
      showToast('No subtitles loaded to export');
      return;
    }
    const content = formatCuesToSrt(cues, subtitlePrefsRef.current.mode === 'dual');
    const base = (activeVideoRef.current?.title || 'subtitles')
      .replace(/[<>:"/\\|?*]+/g, '_')
      .slice(0, 60);
    if (!window.sonora?.saveTextFile) {
      showToast('Save dialog unavailable');
      return;
    }
    try {
      const res = await window.sonora.saveTextFile(
        content,
        `${base}.srt`,
        'SubRip Subtitles (*.srt)|*.srt|Text file (*.txt)|*.txt'
      );
      if (res.ok) showToast('Exported .SRT subtitles');
      else if ((res as { error?: string }).error) showToast((res as { error?: string }).error!);
    } catch {
      showToast('Failed to export .SRT subtitles');
    }
  }, [showToast]);

  const isBackgroundPlaying = Boolean(activeVideo && !tick.paused && !pipOpen);

  return (
    <YouTubeContext.Provider
      value={{
        activeVideo,
        watchDetails,
        tick,
        audioOnly,
        setAudioOnly,
        pipOpen,
        togglePip,
        fullscreen,
        toggleFullscreen,
        setFullscreen,
        sidePanel,
        setSidePanel,
        miniBarHidden,
        dismissMiniBar,
        resumeHistory,
        removeResumeEntry,
        videoQueue,
        addToVideoQueue,
        removeFromVideoQueue,
        clearVideoQueue,
        ytAutoplay,
        setYtAutoplay,
        sponsorSegments,
        lastSkippedSponsor,
        undoLastSponsorSkip,
        dismissSponsorUndo,
        bookmarks,
        addBookmark,
        removeBookmark,
        exportSubtitlesSrt,
        podcastVoiceBoost,
        setPodcastVoiceBoost,
        podcastSkipSilence,
        setPodcastSkipSilence,
        openVideo,
        closeVideo,
        togglePlayPause,
        seek,
        setQuality,
        setRate,
        setCaptions,
        isBackgroundPlaying,
        subtitlePrefs,
        updateSubtitlePrefs,
        subtitleSource,
        aiStatus,
        aiBusy,
        startAiSubtitles,
        stopAiSubtitles,
        loadCustomSrtFile,
        clearCustomSubtitles,
      }}
    >
      {children}
    </YouTubeContext.Provider>
  );
};

export function useYouTube(): YouTubeContextValue {
  const ctx = useContext(YouTubeContext);
  if (!ctx) throw new Error('useYouTube must be used inside YouTubeProvider');
  return ctx;
}

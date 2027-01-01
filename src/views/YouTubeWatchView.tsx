import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  ChevronLeft,
  Download,
  Headphones,
  Languages,
  ListMusic,
  Maximize2,
  MessageSquare,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Subtitles,
  ThumbsUp,
  Trash2,
  Tv,
  Upload,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { YtComment, YtSubtitleFontSize, YtSubtitleMode } from '../../electron/services/types';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';
import { useYouTube } from '../context/YouTubeContext';
import { formatTime } from '../utils/format';

const QUALITY_LABELS: Record<string, string> = {
  auto: 'Авто',
  highres: '4K+',
  hd2160: '2160p 4K',
  hd1440: '1440p',
  hd1080: '1080p',
  hd720: '720p',
  large: '480p',
  medium: '360p',
  small: '240p',
};

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5];

const SECONDARY_LANGS: Array<{ code: string; label: string }> = [
  { code: 'ru', label: 'Русский (ru)' },
  { code: 'en', label: 'English (en)' },
  { code: 'de', label: 'Deutsch (de)' },
  { code: 'uk', label: 'Українська (uk)' },
  { code: 'es', label: 'Español (es)' },
  { code: 'fr', label: 'Français (fr)' },
  { code: 'ja', label: '日本語 (ja)' },
  { code: 'ko', label: '한국어 (ko)' },
];

const SOURCE_LABELS: Record<string, string> = {
  youtube: 'YouTube CC',
  ai: 'AI Whisper',
  file: 'Файл .SRT',
  none: 'Выкл',
};

export const YouTubeWatchView: React.FC<{ videoId: string }> = ({ videoId }) => {
  const {
    settings,
    updateSettings,
    navigate,
    goBack,
    setShowEqModal,
    showEqModal,
    showSettingsModal,
    showAppearanceModal,
    showLoginModal,
    showNewPlaylistModal,
    showMobileModal,
    showCommandPalette,
    addToPlaylistTrack,
    contextMenu,
    showToast,
    t,
  } = useApp();
  const { stageOpen, queueOpen } = usePlayer();
  const {
    activeVideo,
    watchDetails,
    tick,
    audioOnly,
    setAudioOnly,
    pipOpen,
    togglePip,
    fullscreen,
    toggleFullscreen,
    sidePanel,
    setSidePanel,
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
    togglePlayPause,
    seek,
    setQuality,
    setRate,
    subtitlePrefs,
    updateSubtitlePrefs,
    subtitleSource,
    aiStatus,
    aiBusy,
    startAiSubtitles,
    stopAiSubtitles,
    loadCustomSrtFile,
  } = useYouTube();

  const slotRef = useRef<HTMLDivElement | null>(null);
  const srtInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedQuality, setSelectedQuality] = useState('auto');
  const [liked, setLiked] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const [ccPanelOpen, setCcPanelOpen] = useState(false);
  const [draggingScrub, setDraggingScrub] = useState(false);
  const [scrubPreviewSec, setScrubPreviewSec] = useState(0);
  const [comments, setComments] = useState<YtComment[]>([]);
  const [commentsCont, setCommentsCont] = useState<string | undefined>(undefined);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [translatedDesc, setTranslatedDesc] = useState('');
  const [translatedComments, setTranslatedComments] = useState<Record<string, string>>({});
  const [translatingYt, setTranslatingYt] = useState(false);
  const [bookmarkDraft, setBookmarkDraft] = useState('');

  // Sync video slot geometry to native WebView2 HWND, hiding cleanly behind modals/overlays
  const anyOverlayOpen =
    stageOpen ||
    queueOpen ||
    showEqModal ||
    showSettingsModal ||
    showAppearanceModal ||
    showLoginModal ||
    showNewPlaylistModal ||
    showMobileModal ||
    showCommandPalette ||
    Boolean(addToPlaylistTrack) ||
    Boolean(contextMenu) ||
    !settings.onboardingDone;

  const shouldDockVideo = !audioOnly && !pipOpen && !anyOverlayOpen;

  useEffect(() => {
    const yt = window.sonora?.youtube;
    if (!yt) return;
    const sync = () => {
      if (!shouldDockVideo || !slotRef.current) {
        void yt.setBounds({ x: 0, y: 0, width: 320, height: 180, visible: false });
        return;
      }
      const r = slotRef.current.getBoundingClientRect();
      const mainEl = slotRef.current.closest('.main-content');
      const clip = mainEl ? mainEl.getBoundingClientRect() : null;
      const clippedTop = clip && r.top < clip.top - 4;
      const clippedBottom = clip && r.bottom > clip.bottom + 4;
      if (r.width < 100 || r.height < 60 || clippedTop || clippedBottom) {
        void yt.setBounds({ x: 0, y: 0, width: 320, height: 180, visible: false });
        return;
      }
      void yt.setBounds({
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
        visible: true,
      });
    };
    sync();
    const ro = new ResizeObserver(sync);
    if (slotRef.current) ro.observe(slotRef.current);
    window.addEventListener('resize', sync);
    window.addEventListener('scroll', sync, true);
    const timer = window.setInterval(sync, 250);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', sync);
      window.removeEventListener('scroll', sync, true);
      window.clearInterval(timer);
      void yt.setBounds({ x: 0, y: 0, width: 320, height: 180, visible: false });
    };
  }, [shouldDockVideo, sidePanel, videoId]);

  // Reset comments & translations when switching videos
  useEffect(() => {
    setComments([]);
    setCommentsCont(undefined);
    setLiked(false);
    setDescExpanded(false);
    setSelectedQuality('auto');
    setTranslatedDesc('');
    setTranslatedComments({});
  }, [videoId]);

  const targetLang = settings.language || 'en';

  const handleTranslateDesc = async () => {
    const text = watchDetails?.description;
    if (!text || !window.sonora?.youtube) return;
    setTranslatingYt(true);
    try {
      const [tr] = await window.sonora.youtube.translateBatch([text.slice(0, 1800)], targetLang);
      if (tr) setTranslatedDesc(tr);
    } catch {
      showToast('Translation failed');
    } finally {
      setTranslatingYt(false);
    }
  };

  const handleTranslateComments = async () => {
    if (!comments.length || !window.sonora?.youtube) return;
    setTranslatingYt(true);
    try {
      const pending = comments.filter((c) => !translatedComments[c.id]);
      if (!pending.length) return;
      const tr = await window.sonora.youtube.translateBatch(pending.map((c) => c.text), targetLang);
      const nextMap: Record<string, string> = {};
      pending.forEach((c, idx) => {
        if (tr[idx] && tr[idx] !== c.text) nextMap[c.id] = tr[idx];
      });
      setTranslatedComments((prev) => ({ ...prev, ...nextMap }));
    } catch {
      showToast('Failed to translate comments');
    } finally {
      setTranslatingYt(false);
    }
  };

  // Load first page of comments lazily when comments panel opens
  useEffect(() => {
    if (sidePanel !== 'comments') return;
    if (comments.length > 0 || commentsLoading) return;
    const token = watchDetails?.commentsContinuation;
    if (!token || !window.sonora?.youtube) return;
    setCommentsLoading(true);
    void window.sonora.youtube
      .getComments(token)
      .then((res) => {
        setComments(res.comments);
        setCommentsCont(res.nextContinuation);
      })
      .catch(() => {})
      .finally(() => setCommentsLoading(false));
  }, [sidePanel, watchDetails?.commentsContinuation, comments.length]);

  const loadMoreComments = async () => {
    if (!commentsCont || !window.sonora?.youtube || commentsLoading) return;
    setCommentsLoading(true);
    try {
      const res = await window.sonora.youtube.getComments(commentsCont);
      setComments((prev) => [...prev, ...res.comments]);
      setCommentsCont(res.nextContinuation);
    } finally {
      setCommentsLoading(false);
    }
  };

  const handleToggleLike = async () => {
    if (!window.sonora?.youtube) return;
    const next = !liked;
    setLiked(next);
    try {
      await window.sonora.youtube.rateVideo(videoId, next);
      showToast(next ? 'Видео добавлено в «Понравившиеся»' : 'Лайк убран');
    } catch {
      setLiked(!next);
      showToast('Войдите в Google, чтобы ставить лайки');
    }
  };

  const currentVol = settings.muted ? 0 : settings.volume;
  const setVol = (v: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(v)));
    void updateSettings({ volume: clamped, muted: clamped === 0 });
  };

  const displayTime = draggingScrub ? scrubPreviewSec : tick.currentTime;
  const progress = tick.duration > 0 ? Math.min(100, (displayTime / tick.duration) * 100) : 0;
  const chapters = watchDetails?.chapters || [];

  const activeChapter = useMemo(() => {
    if (!chapters.length) return null;
    let found = chapters[0];
    for (const ch of chapters) {
      if (tick.currentTime >= ch.startSec) found = ch;
      else break;
    }
    return found;
  }, [chapters, tick.currentTime]);

  const qualityOptions = useMemo(() => {
    const fromPlayer = tick.availableQualities.filter((q) => q !== 'tiny' && q !== 'auto');
    const base = fromPlayer.length ? fromPlayer : ['hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium'];
    return ['auto', ...base];
  }, [tick.availableQualities]);

  const title = watchDetails?.title || activeVideo?.title || 'YouTube';
  const channelName = watchDetails?.channelName || activeVideo?.channelName || '';
  const channelId = watchDetails?.channelId || activeVideo?.channelId;
  const channelAvatar = watchDetails?.channelAvatar || activeVideo?.channelAvatar;
  const thumb = activeVideo?.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  return (
    <div className={`yt-watch-shell ${sidePanel !== 'none' ? 'panel-open' : ''}`}>
      <div className="yt-watch-main">
        <div className="yt-watch-backbar">
          <button type="button" className="btn-ghost" onClick={goBack}>
            <ChevronLeft size={16} />
            <span>Назад</span>
          </button>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`stage-chip-btn yt-chip ${settings.sponsorBlock !== false ? 'active' : ''}`}
              title={t('settings.sponsorBlockDesc')}
              onClick={() => void updateSettings({ sponsorBlock: !(settings.sponsorBlock !== false) })}
            >
              <ShieldCheck size={14} />
              <span>{t('yt.sponsorBlock')}{sponsorSegments.length > 0 ? ` (${sponsorSegments.length})` : ''}</span>
            </button>
            <button
              type="button"
              className={`stage-chip-btn yt-chip ${podcastVoiceBoost ? 'active' : ''}`}
              onClick={() => setPodcastVoiceBoost(!podcastVoiceBoost)}
            >
              <span>{t('yt.voiceBoost')}</span>
            </button>
            <button
              type="button"
              className={`stage-chip-btn yt-chip ${podcastSkipSilence ? 'active' : ''}`}
              onClick={() => setPodcastSkipSilence(!podcastSkipSilence)}
            >
              <span>{t('yt.skipSilence')}</span>
            </button>
            <button
              type="button"
              className={`stage-chip-btn yt-chip ${sidePanel === 'comments' ? 'active' : ''}`}
              onClick={() => setSidePanel(sidePanel === 'comments' ? 'none' : 'comments')}
            >
              <MessageSquare size={14} />
              <span>{t('yt.comments')}</span>
            </button>
            <button
              type="button"
              className={`stage-chip-btn yt-chip ${sidePanel === 'related' ? 'active' : ''}`}
              onClick={() => setSidePanel(sidePanel === 'related' ? 'none' : 'related')}
            >
              <ListMusic size={14} />
              <span>{t('yt.related')}</span>
            </button>
            <button
              type="button"
              className={`stage-chip-btn yt-chip ${sidePanel === 'queue' ? 'active' : ''}`}
              onClick={() => setSidePanel(sidePanel === 'queue' ? 'none' : 'queue')}
            >
              <span>{t('yt.queue')}{videoQueue.length > 0 ? ` (${videoQueue.length})` : ''}</span>
            </button>
          </div>
        </div>

        {/* 16:9 Cinema Video Stage */}
        <div className="yt-video-stage">
          {audioOnly ? (
            <div className="yt-audio-only-card">
              <img src={thumb} alt={title} className="yt-audio-only-art" />
              <div className="yt-audio-only-info">
                <div className="yt-audio-only-title">Режим «Только аудио»</div>
                <div className="yt-audio-only-sub">
                  Listen to this video in the background with Velora EQ
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => setAudioOnly(false)}
                >
                  <Tv size={15} />
                  <span>Показать видео</span>
                </button>
              </div>
            </div>
          ) : pipOpen ? (
            <div className="yt-audio-only-card">
              <Tv size={40} opacity={0.6} />
              <div className="yt-audio-only-info">
                <div className="yt-audio-only-title">Видео открыто поверх окон</div>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void togglePip()}
                >
                  Вернуть сюда
                </button>
              </div>
            </div>
          ) : anyOverlayOpen ? (
            <div className="yt-video-paused-overlay">
              <img src={thumb} alt="" />
            </div>
          ) : (
            <div ref={slotRef} className="yt-video-slot" />
          )}
        </div>

        {/* Custom Sonora Video Control Bar */}
        <div className="yt-controls-card">
          <div
            className={`yt-scrubber ${draggingScrub ? 'dragging' : ''}`}
            role="slider"
            aria-label="Позиция видео"
            aria-valuemin={0}
            aria-valuemax={Math.round(tick.duration)}
            aria-valuenow={Math.round(displayTime)}
            tabIndex={0}
            onPointerDown={(e) => {
              if (!tick.duration) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              setDraggingScrub(true);
              const r = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
              setScrubPreviewSec(ratio * tick.duration);
            }}
            onPointerMove={(e) => {
              if (!draggingScrub || !tick.duration) return;
              const r = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
              setScrubPreviewSec(ratio * tick.duration);
            }}
            onPointerUp={(e) => {
              if (!draggingScrub) return;
              setDraggingScrub(false);
              if (tick.duration) {
                const r = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
                seek(ratio * tick.duration);
              }
            }}
            onPointerCancel={() => setDraggingScrub(false)}
          >
            <div className="yt-scrubber-rail">
              <div className="yt-scrubber-fill" style={{ width: `${progress}%` }} />
              {tick.duration > 0 &&
                chapters.slice(1).map((ch) => (
                  <span
                    key={`${ch.startSec}-${ch.title}`}
                    className="yt-chapter-tick"
                    style={{ left: `${Math.min(99, (ch.startSec / tick.duration) * 100)}%` }}
                    title={`${ch.timeText} — ${ch.title}`}
                  />
                ))}
            </div>
          </div>

          <div className="yt-controls-row">
            <div className="yt-ctrl-left">
              <button type="button" className="yt-play-btn" onClick={togglePlayPause} aria-label={tick.paused ? 'Воспроизвести' : 'Пауза'}>
                {tick.paused ? <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} /> : <Pause size={16} fill="currentColor" />}
              </button>
              <button type="button" className="icon-btn" title="-10 сек" onClick={() => seek(Math.max(0, tick.currentTime - 10))}>
                <RotateCcw size={15} />
              </button>
              <button type="button" className="icon-btn" title="+10 сек" onClick={() => seek(Math.min(tick.duration || tick.currentTime + 10, tick.currentTime + 10))}>
                <RotateCw size={15} />
              </button>
              <span className="yt-time-text">
                {formatTime(displayTime)} / {formatTime(tick.duration)}
              </span>

              <div className="yt-inline-vol">
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => void updateSettings({ muted: !settings.muted })}
                  aria-label="Громкость"
                >
                  {currentVol === 0 ? <VolumeX size={15} /> : currentVol < 50 ? <Volume1 size={15} /> : <Volume2 size={15} />}
                </button>
                <div
                  className="yt-vol-bar"
                  role="slider"
                  aria-label="Громкость видео"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={currentVol}
                  tabIndex={0}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    const r = e.currentTarget.getBoundingClientRect();
                    setVol(((e.clientX - r.left) / r.width) * 100);
                  }}
                  onPointerMove={(e) => {
                    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                    const r = e.currentTarget.getBoundingClientRect();
                    setVol(((e.clientX - r.left) / r.width) * 100);
                  }}
                >
                  <div className="yt-vol-rail">
                    <div className="yt-vol-fill" style={{ width: `${currentVol}%` }} />
                  </div>
                </div>
              </div>
            </div>

            <div className="yt-ctrl-right">
              <select
                className="eq-select yt-compact-select"
                aria-label="Качество видео"
                value={selectedQuality}
                onChange={(e) => {
                  setSelectedQuality(e.target.value);
                  setQuality(e.target.value);
                }}
              >
                {qualityOptions.map((q) => (
                  <option key={q} value={q}>
                    {QUALITY_LABELS[q] || q}
                  </option>
                ))}
              </select>

              <select
                className="eq-select yt-compact-select"
                aria-label="Скорость"
                value={String(tick.playbackRate || 1)}
                onChange={(e) => setRate(Number(e.target.value))}
              >
                {SPEED_OPTIONS.map((sp) => (
                  <option key={sp} value={String(sp)}>
                    {sp}×
                  </option>
                ))}
              </select>

              <button
                type="button"
                className={`icon-btn ${ccPanelOpen || subtitlePrefs.mode !== 'off' ? 'active' : ''}`}
                title="Двойные и AI-субтитры (CC)"
                aria-label="Субтитры"
                aria-expanded={ccPanelOpen}
                onClick={() => setCcPanelOpen((v) => !v)}
              >
                <Subtitles size={16} />
              </button>
              <button
                type="button"
                className={`icon-btn ${audioOnly ? 'active' : ''}`}
                title="Только аудио (фоновый режим подкаста)"
                aria-label="Только аудио"
                onClick={() => setAudioOnly(!audioOnly)}
              >
                <Headphones size={16} />
              </button>
              <button
                type="button"
                className={`icon-btn ${pipOpen ? 'active' : ''}`}
                title="Картинка в картинке поверх окон"
                aria-label="Картинка в картинке"
                onClick={() => void togglePip()}
              >
                <PictureInPicture2 size={16} />
              </button>
              <button
                type="button"
                className={`icon-btn ${fullscreen ? 'active' : ''}`}
                title="На весь экран (F или двойной клик по видео)"
                aria-label="На весь экран"
                onClick={() => void toggleFullscreen()}
              >
                {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              </button>
              <button
                type="button"
                className={`icon-btn ${settings.eq.enabled ? 'active' : ''}`}
                title="Velora Equalizer"
                aria-label="Equalizer"
                onClick={() => setShowEqModal(true)}
              >
                <SlidersHorizontal size={16} />
              </button>
            </div>
          </div>

          {ccPanelOpen && (
            <div className="yt-cc-panel" role="region" aria-label="Настройки двойных и AI-субтитров">
              <div className="yt-cc-row">
                <div className="yt-cc-group">
                  <span className="yt-cc-label">Режим</span>
                  <div className="skin-quick-toggle">
                    {(['off', 'single', 'dual'] as YtSubtitleMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={subtitlePrefs.mode === m ? 'active' : ''}
                        onClick={() => updateSubtitlePrefs({ mode: m })}
                      >
                        {m === 'off' ? 'Выкл' : m === 'single' ? 'Одиночные' : 'Двойные'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="yt-cc-group">
                  <span className="yt-cc-label">Размер</span>
                  <div className="skin-quick-toggle">
                    {(['sm', 'md', 'lg'] as YtSubtitleFontSize[]).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        className={subtitlePrefs.fontSize === sz ? 'active' : ''}
                        onClick={() => updateSubtitlePrefs({ fontSize: sz })}
                      >
                        {sz.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="yt-cc-row">
                <label className="yt-cc-field">
                  <span className="yt-cc-label">Основной язык</span>
                  <select
                    className="eq-select yt-compact-select"
                    value={subtitlePrefs.primaryLang}
                    onChange={(e) => updateSubtitlePrefs({ primaryLang: e.target.value })}
                  >
                    <option value="auto">Авто (оригинал)</option>
                    {tick.captionTracks.map((t) => (
                      <option key={`${t.langCode}-${t.kind || 'std'}`} value={t.langCode}>
                        {t.name}
                        {t.kind === 'asr' ? ' (авто)' : ''}
                      </option>
                    ))}
                    <option value="en">English (en)</option>
                    <option value="ru">Русский (ru)</option>
                    <option value="de">Deutsch (de)</option>
                  </select>
                </label>

                {subtitlePrefs.mode === 'dual' && (
                  <label className="yt-cc-field">
                    <span className="yt-cc-label">Второй язык</span>
                    <select
                      className="eq-select yt-compact-select"
                      value={subtitlePrefs.secondaryLang}
                      onChange={(e) => updateSubtitlePrefs({ secondaryLang: e.target.value })}
                    >
                      {SECONDARY_LANGS.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="yt-cc-check">
                  <input
                    type="checkbox"
                    checked={subtitlePrefs.aiAutoFallback}
                    onChange={(e) => updateSubtitlePrefs({ aiAutoFallback: e.target.checked })}
                  />
                  <span>Автозапуск AI, если нет встроенных</span>
                </label>
              </div>

              <div className="yt-cc-row yt-cc-actions">
                <button
                  type="button"
                  className={subtitleSource === 'ai' ? 'btn-secondary' : 'btn-primary'}
                  style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
                  onClick={() => {
                    if (subtitleSource === 'ai') stopAiSubtitles();
                    else void startAiSubtitles();
                  }}
                >
                  <Sparkles size={14} />
                  <span>{subtitleSource === 'ai' ? 'Остановить AI' : 'Создать свои (AI)'}</span>
                </button>

                <input
                  ref={srtInputRef}
                  type="file"
                  accept=".srt,.vtt,text/plain"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    void file.text().then((txt) => void loadCustomSrtFile(txt));
                  }}
                />
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
                  onClick={() => srtInputRef.current?.click()}
                >
                  <Upload size={14} />
                  <span>Load .SRT / .VTT</span>
                </button>

                <button
                  type="button"
                  className="btn-secondary"
                  style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
                  onClick={() => void exportSubtitlesSrt()}
                >
                  <Download size={14} />
                  <span>{t('yt.exportSrt')}</span>
                </button>

                {(aiStatus || aiBusy) && (
                  <span className="yt-cc-status">{aiStatus || 'Распознавание речи…'}</span>
                )}

                <span className={`yt-cc-badge ${subtitleSource !== 'none' ? 'on' : ''}`}>
                  {SOURCE_LABELS[subtitleSource] || 'Выкл'}
                </span>
              </div>
            </div>
          )}

          {activeChapter && (
            <div className="yt-active-chapter">
              {activeChapter.timeText} · {activeChapter.title}
            </div>
          )}

          {lastSkippedSponsor && (
            <div className="yt-sponsor-undo">
              <span>SponsorBlock skipped {lastSkippedSponsor.label}</span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <button type="button" className="btn-ghost" onClick={undoLastSponsorSkip}>
                  Undo
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Dismiss"
                  onClick={dismissSponsorUndo}
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Video Info, Channel & Chapters */}
        <div className="yt-info-card">
          <h1 className="yt-watch-title">{title}</h1>
          <div className="yt-watch-meta-row">
            <button
              type="button"
              className="yt-channel-chip"
              onClick={() => {
                if (channelId) navigate({ page: 'yt-channel', browseId: channelId });
              }}
            >
              {channelAvatar ? (
                <img src={channelAvatar} alt="" className="yt-avatar lg" />
              ) : (
                <span className="yt-avatar-placeholder lg">{(channelName || 'Y')[0]}</span>
              )}
              <div style={{ textAlign: 'left' }}>
                <div className="yt-channel-name">{channelName}</div>
                {watchDetails?.subscriberText && (
                  <div className="yt-channel-subs">{watchDetails.subscriberText}</div>
                )}
              </div>
            </button>

            <div className="yt-action-group">
              {(watchDetails?.viewCountText || watchDetails?.dateText) && (
                <span className="yt-views-label">
                  {[watchDetails.viewCountText, watchDetails.dateText].filter(Boolean).join(' · ')}
                </span>
              )}
              <button
                type="button"
                className={`btn-secondary ${liked ? 'yt-liked-btn' : ''}`}
                onClick={() => void handleToggleLike()}
              >
                <ThumbsUp size={15} fill={liked ? 'currentColor' : 'none'} />
                <span>{watchDetails?.likeCountText || 'Нравится'}</span>
              </button>
            </div>
          </div>

          {chapters.length > 0 && (
            <div className="yt-chapters-strip">
              {chapters.map((ch) => (
                <button
                  key={`${ch.startSec}-${ch.title}`}
                  type="button"
                  className={`yt-chapter-item ${activeChapter?.startSec === ch.startSec ? 'active' : ''}`}
                  onClick={() => seek(ch.startSec)}
                >
                  <span className="yt-chapter-time">{ch.timeText}</span>
                  <span className="yt-chapter-title">{ch.title}</span>
                </button>
              ))}
            </div>
          )}

          {watchDetails?.description && (
            <div className="yt-desc-box">
              <p className={`yt-desc-text ${descExpanded ? 'expanded' : ''}`}>
                {translatedDesc || watchDetails.description}
              </p>
              <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ padding: '4px 0', fontSize: 12.5 }}
                  onClick={() => setDescExpanded((v) => !v)}
                >
                  {descExpanded ? 'Collapse' : 'Show more'}
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ padding: '4px 0', fontSize: 12.5 }}
                  disabled={translatingYt}
                  onClick={() => {
                    if (translatedDesc) setTranslatedDesc('');
                    else void handleTranslateDesc();
                  }}
                >
                  <Languages size={13} />
                  <span>{translatedDesc ? 'Original' : t('yt.translate')}</span>
                </button>
              </div>
            </div>
          )}

          <div className="yt-bookmarks-box">
            <div className="yt-bookmarks-head">
              <Bookmark size={14} />
              <span>{t('yt.bookmarks')}</span>
            </div>
            <form
              className="yt-bookmark-form"
              onSubmit={(e) => {
                e.preventDefault();
                addBookmark(bookmarkDraft);
                setBookmarkDraft('');
              }}
            >
              <input
                type="text"
                value={bookmarkDraft}
                onChange={(e) => setBookmarkDraft(e.target.value)}
                placeholder={`Note at ${formatTime(tick.currentTime)}…`}
              />
              <button type="submit" className="btn-secondary" style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}>
                <Plus size={13} />
                <span>{t('yt.addBookmark')}</span>
              </button>
            </form>
            {bookmarks.length > 0 && (
              <div className="yt-bookmark-list">
                {bookmarks.map((b) => (
                  <div key={b.id} className="yt-bookmark-chip">
                    <button type="button" onClick={() => seek(b.timeSec)}>
                      <span className="yt-bm-time">{formatTime(b.timeSec)}</span>
                      <span>{b.note}</span>
                    </button>
                    <button
                      type="button"
                      className="yt-bm-del"
                      aria-label="Remove bookmark"
                      onClick={() => removeBookmark(b.id)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Non-overlapping Related / Comments / Queue Side Panel */}
      {sidePanel !== 'none' && (
        <aside className="yt-side-panel" aria-label="YouTube side panel">
          <div className="yt-panel-head">
            <div className="skin-quick-toggle">
              <button
                type="button"
                className={sidePanel === 'related' ? 'active' : ''}
                onClick={() => setSidePanel('related')}
              >
                {t('yt.related')}
              </button>
              <button
                type="button"
                className={sidePanel === 'comments' ? 'active' : ''}
                onClick={() => setSidePanel('comments')}
              >
                {t('yt.comments')}
              </button>
              <button
                type="button"
                className={sidePanel === 'queue' ? 'active' : ''}
                onClick={() => setSidePanel('queue')}
              >
                {t('yt.queue')}{videoQueue.length > 0 ? ` (${videoQueue.length})` : ''}
              </button>
            </div>
            <button
              type="button"
              className="icon-btn"
              aria-label="Close panel"
              onClick={() => setSidePanel('none')}
            >
              <X size={16} />
            </button>
          </div>

          <div className="yt-panel-scroll">
            {sidePanel === 'queue' ? (
              <>
                <div className="yt-queue-controls">
                  <label className="yt-cc-check">
                    <input
                      type="checkbox"
                      checked={ytAutoplay}
                      onChange={(e) => setYtAutoplay(e.target.checked)}
                    />
                    <span>Autoplay next</span>
                  </label>
                  {videoQueue.length > 0 && (
                    <button type="button" className="btn-ghost" onClick={clearVideoQueue}>
                      <Trash2 size={13} />
                      <span>Clear</span>
                    </button>
                  )}
                </div>
                {videoQueue.length === 0 ? (
                  <div className="empty-state" style={{ padding: 24 }}>
                    <p>Queue is empty. Click + on any related video to enqueue.</p>
                  </div>
                ) : (
                  videoQueue.map((qv) => (
                    <div key={qv.videoId} className="yt-rel-item" style={{ paddingRight: 4 }}>
                      <button
                        type="button"
                        className="yt-rel-thumb"
                        style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer' }}
                        onClick={() => {
                          removeFromVideoQueue(qv.videoId);
                          void openVideo(qv, { audioOnly, startSec: 0 });
                        }}
                      >
                        <img src={qv.thumbnail} alt="" loading="lazy" />
                        {qv.durationText && <span className="yt-duration sm">{qv.durationText}</span>}
                      </button>
                      <button
                        type="button"
                        className="yt-rel-meta"
                        style={{ border: 'none', background: 'none', padding: 0, textAlign: 'left', cursor: 'pointer', display: 'block', minWidth: 0, flex: 1 }}
                        onClick={() => { removeFromVideoQueue(qv.videoId); void openVideo(qv, { audioOnly, startSec: 0 }); }}
                      >
                        <div className="yt-rel-title">{qv.title}</div>
                        <div className="yt-rel-sub">{qv.channelName}</div>
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Remove from queue"
                        onClick={() => removeFromVideoQueue(qv.videoId)}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))
                )}
              </>
            ) : sidePanel === 'related' ? (
              (watchDetails?.related || []).length === 0 ? (
                <div className="empty-state" style={{ padding: 24 }}>
                  <p>Loading related videos…</p>
                </div>
              ) : (
                (watchDetails?.related || []).map((rel) => (
                  <div key={rel.videoId} className="yt-rel-row">
                    <button
                      type="button"
                      className="yt-rel-item"
                      style={{ flex: 1, minWidth: 0 }}
                      onClick={() => void openVideo(rel, { audioOnly })}
                    >
                      <div className="yt-rel-thumb">
                        <img src={rel.thumbnail} alt="" loading="lazy" />
                        {rel.durationText && <span className="yt-duration sm">{rel.durationText}</span>}
                      </div>
                      <div className="yt-rel-meta">
                        <div className="yt-rel-title">{rel.title}</div>
                        <div className="yt-rel-sub">{rel.channelName}</div>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="icon-btn yt-rel-add"
                      title="Add to queue"
                      aria-label="Add to queue"
                      onClick={() => addToVideoQueue(rel)}
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                ))
              )
            ) : commentsLoading && comments.length === 0 ? (
              <div className="empty-state" style={{ padding: 24 }}>
                <p>Loading comments…</p>
              </div>
            ) : comments.length === 0 ? (
              <div className="empty-state" style={{ padding: 24 }}>
                <p>Comments are unavailable or disabled</p>
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
                  <button
                    type="button"
                    className="btn-ghost"
                    style={{ fontSize: 12, padding: '4px 8px' }}
                    disabled={translatingYt}
                    onClick={() => void handleTranslateComments()}
                  >
                    <Languages size={13} />
                    <span>{t('yt.translate')}</span>
                  </button>
                </div>
                {comments.map((c) => (
                  <div key={c.id} className="yt-comment-item">
                    {c.avatar ? (
                      <img src={c.avatar} alt="" className="yt-avatar" />
                    ) : (
                      <span className="yt-avatar-placeholder">{(c.author || 'U')[0]}</span>
                    )}
                    <div className="yt-comment-body">
                      <div className="yt-comment-head">
                        <span className="yt-comment-author">{c.author}</span>
                        {c.publishedText && <span className="yt-comment-time">{c.publishedText}</span>}
                      </div>
                      <div className="yt-comment-text">{translatedComments[c.id] || c.text}</div>
                      {c.likeCount && <div className="yt-comment-likes">♥ {c.likeCount}</div>}
                    </div>
                  </div>
                ))}
                {commentsCont && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ width: '100%', marginTop: 8 }}
                    disabled={commentsLoading}
                    onClick={() => void loadMoreComments()}
                  >
                    {commentsLoading ? 'Loading…' : 'Show more'}
                  </button>
                )}
              </>
            )}
          </div>
        </aside>
      )}
    </div>
  );
};

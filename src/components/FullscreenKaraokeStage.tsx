import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Disc3,
  Heart,
  Languages,
  ListMusic,
  MicOff,
  Minus,
  Moon,
  Music2,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Share2,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Tv,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';
import { romanizeLine } from '../providers/romanize';
import { artistText, formatTime } from '../utils/format';
import { ArtistLinks } from './ArtistLinks';

type StageVisualMode = 'audio' | 'vinyl' | 'video';

export const FullscreenKaraokeStage: React.FC = () => {
  const {
    settings,
    updateSettings,
    likedIds,
    capabilities,
    showEqModal,
    setShowEqModal,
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
  const {
    currentTrack,
    playing,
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
    mediaMode,
    setMediaMode,
    sleepTimerEnd,
    sleepAfterTrack,
    setSleepTimerMinutes,
    togglePlay,
    next,
    prev,
    seek,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
    toggleLike,
    toggleMiniPlayer,
    setLyricOffset,
    getInterpolatedTime,
  } = usePlayer();

  const lyricsPaneRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | HTMLDivElement | null>>([]);
  const videoSlotRef = useRef<HTMLDivElement | null>(null);
  const userScrolledAtRef = useRef(0);
  const idleTimerRef = useRef<number | null>(null);
  const vizCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [smoothTime, setSmoothTime] = useState(currentTime);
  const [sleepMenuOpen, setSleepMenuOpen] = useState(false);
  const [visualMode, setVisualMode] = useState<StageVisualMode>(
    mediaMode === 'video' ? 'video' : 'audio'
  );
  const [ambientIdle, setAmbientIdle] = useState(false);
  const [translations, setTranslations] = useState<string[]>([]);
  const [translating, setTranslating] = useState(false);
  const [quoteMode, setQuoteMode] = useState(false);
  const [selectedQuoteIdx, setSelectedQuoteIdx] = useState<number[]>([]);

  useEffect(() => {
    if (mediaMode === 'video') setVisualMode('video');
    else if (visualMode === 'video') setVisualMode('audio');
  }, [mediaMode]);

  // 60fps animation frame clock ONLY while Karaoke Stage is open
  useEffect(() => {
    if (!stageOpen) return;
    let rafId = 0;
    const tick = () => {
      setSmoothTime(getInterpolatedTime());
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [stageOpen, getInterpolatedTime]);

  // Activate live AnalyserNode visualizer (YTM) or smooth aesthetic wave animation (DRM/Apple)
  useEffect(() => {
    if (!stageOpen) {
      if (window.sonora) void window.sonora.player.setVisualizerActive(false);
      return;
    }

    const drawBars = (bars: number[]) => {
      const canvas = vizCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      const count = bars.length || 24;
      const gap = 4;
      const bw = Math.max(3, (w - gap * (count - 1)) / count);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      for (let i = 0; i < count; i++) {
        const val = Math.max(0.08, Math.min(1, bars[i] ?? 0.08));
        const bh = Math.max(3, val * (h - 2));
        const x = i * (bw + gap);
        const y = (h - bh) / 2;
        ctx.beginPath();
        ctx.roundRect(x, y, bw, bh, bw / 2);
        ctx.fill();
      }
    };

    if (!capabilities.liveVisualizer) {
      let rafId = 0;
      const renderSoftWave = (now: number) => {
        const t = now * 0.0024;
        const bars = Array.from({ length: 24 }, (_, i) => {
          if (!playing) return 0.1;
          const centerWeight = 1 - Math.abs(i - 11.5) / 14;
          const wave =
            0.35 +
            0.28 * Math.sin(t + i * 0.48) +
            0.22 * Math.sin(t * 1.7 - i * 0.31) +
            0.12 * Math.cos(t * 0.8 + i * 0.9);
          return Math.max(0.1, Math.min(0.95, wave * (0.55 + centerWeight * 0.55)));
        });
        drawBars(bars);
        rafId = requestAnimationFrame(renderSoftWave);
      };
      rafId = requestAnimationFrame(renderSoftWave);
      return () => cancelAnimationFrame(rafId);
    }

    if (!window.sonora) return;
    void window.sonora.player.setVisualizerActive(true);
    const offViz = window.sonora.player.onViz(drawBars);
    return () => {
      offViz();
      void window.sonora?.player.setVisualizerActive(false);
    };
  }, [stageOpen, capabilities.liveVisualizer, playing]);

  // Ambient / Screensaver idle detector (hides chrome after 45s of no input)
  useEffect(() => {
    if (!stageOpen || !settings.ambientIdle || !playing || quoteMode) {
      setAmbientIdle(false);
      return;
    }
    const resetIdle = () => {
      setAmbientIdle(false);
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = window.setTimeout(() => setAmbientIdle(true), 45_000);
    };
    resetIdle();
    window.addEventListener('pointermove', resetIdle);
    window.addEventListener('keydown', resetIdle);
    return () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
      window.removeEventListener('pointermove', resetIdle);
      window.removeEventListener('keydown', resetIdle);
    };
  }, [stageOpen, settings.ambientIdle, playing, quoteMode]);

  // Reset quote selection & fetch Russian translation when toggled or track changes
  useEffect(() => {
    setQuoteMode(false);
    setSelectedQuoteIdx([]);
    setTranslations([]);
    setTranslating(false);
  }, [currentTrack?.videoId]);

  useEffect(() => {
    if (
      !stageOpen ||
      !settings.showLyricsTranslation ||
      !currentTrack ||
      lyricsLoading ||
      lyricsVideoId !== currentTrack.videoId ||
      !lyrics ||
      lyrics.lines.length === 0
    ) {
      return;
    }
    let cancelled = false;
    setTranslating(true);
    void window.sonora?.lyrics
      .translate(
        currentTrack.videoId,
        lyrics.lines.map((l) => l.text)
      )
      .then((res) => {
        if (!cancelled) setTranslations(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setTranslating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [stageOpen, settings.showLyricsTranslation, currentTrack?.videoId, lyrics, lyricsLoading, lyricsVideoId]);

  // Dock/undock live video slot — hide cleanly whenever ANY modal or popover overlays the stage
  const stageOverlayOpen =
    showEqModal ||
    showSettingsModal ||
    showAppearanceModal ||
    showLoginModal ||
    showNewPlaylistModal ||
    showMobileModal ||
    showCommandPalette ||
    Boolean(addToPlaylistTrack) ||
    Boolean(contextMenu) ||
    sleepMenuOpen ||
    !settings.onboardingDone;

  useEffect(() => {
    if (!window.sonora) return;
    const shouldShowVideo = stageOpen && visualMode === 'video' && Boolean(currentTrack) && !stageOverlayOpen;
    const updateBounds = () => {
      if (!shouldShowVideo || !videoSlotRef.current) {
        void window.sonora?.player.setVideoBounds({ x: -2400, y: -2400, width: 320, height: 180, visible: false });
        return;
      }
      const r = videoSlotRef.current.getBoundingClientRect();
      if (r.width < 100 || r.height < 60) {
        void window.sonora?.player.setVideoBounds({ x: -2400, y: -2400, width: 320, height: 180, visible: false });
        return;
      }
      void window.sonora?.player.setVideoBounds({
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
        visible: true,
      });
    };
    updateBounds();
    const ro = new ResizeObserver(updateBounds);
    if (videoSlotRef.current) ro.observe(videoSlotRef.current);
    window.addEventListener('resize', updateBounds);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateBounds);
      void window.sonora?.player.setVideoBounds({ x: -2400, y: -2400, width: 320, height: 180, visible: false });
    };
  }, [stageOpen, visualMode, currentTrack, stageOverlayOpen]);

  const offsetSec = currentTrack ? settings.lyricOffsets?.[currentTrack.videoId] ?? 0 : 0;
  const effectiveTime = Math.max(0, smoothTime + offsetSec);

  const activeLineIndex = useMemo(() => {
    if (!lyrics?.synced || lyrics.lines.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.lines.length; i++) {
      if (effectiveTime >= lyrics.lines[i].startTime - 0.08) idx = i;
      else break;
    }
    return idx;
  }, [lyrics, effectiveTime]);

  useEffect(() => {
    if (!stageOpen || activeLineIndex < 0 || quoteMode) return;
    if (Date.now() - userScrolledAtRef.current < 4000) return;
    const container = lyricsPaneRef.current;
    const el = lineRefs.current[activeLineIndex];
    if (!container || !el) return;
    const target = el.offsetTop - container.clientHeight * 0.36 + el.clientHeight / 2;
    container.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
  }, [activeLineIndex, stageOpen, quoteMode]);

  const exportQuoteCard = async () => {
    if (!currentTrack || !lyrics || selectedQuoteIdx.length === 0) return;
    const sorted = [...selectedQuoteIdx].sort((a, b) => a - b);
    const chosenLines = sorted.map((i) => lyrics.lines[i]?.text).filter(Boolean) as string[];
    if (chosenLines.length === 0) return;

    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1350;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Rich ambient card background from album palette
    const bg = ctx.createLinearGradient(0, 0, 1080, 1350);
    bg.addColorStop(0, palette.ambient1 || '#4A1C2A');
    bg.addColorStop(0.55, palette.ambient2 || '#1E1A2E');
    bg.addColorStop(1, '#111114');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1080, 1350);

    // Header: Artwork + Track info
    if (currentTrack.thumbnail) {
      try {
        const dataUrl = await window.sonora?.art.fetchDataUrl(currentTrack.thumbnail);
        const img = await new Promise<HTMLImageElement | null>((resolve) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = () => resolve(null);
          i.src = dataUrl || currentTrack.thumbnail;
        });
        if (img) {
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(84, 92, 132, 132, 18);
          ctx.clip();
          ctx.drawImage(img, 84, 92, 132, 132);
          ctx.restore();
        }
      } catch {}
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 42px "Segoe UI Variable Display", sans-serif';
    ctx.fillText(currentTrack.title.slice(0, 28), 248, 150);
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.font = '500 32px "Segoe UI Variable Text", sans-serif';
    ctx.fillText(artistText(currentTrack.artists).slice(0, 34), 248, 198);

    // Wrapped quote text
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 60px "Segoe UI Variable Display", sans-serif';
    const maxW = 912;
    let y = 410;
    for (const line of chosenLines) {
      const words = line.split(' ');
      let buf = '';
      for (const w of words) {
        const test = buf ? `${buf} ${w}` : w;
        if (ctx.measureText(test).width > maxW && buf) {
          ctx.fillText(buf, 84, y);
          y += 78;
          buf = w;
        } else {
          buf = test;
        }
      }
      if (buf) {
        ctx.fillText(buf, 84, y);
        y += 92;
      }
      if (y > 1160) break;
    }

    // Subtle footer watermark
    ctx.fillStyle = 'rgba(255,255,255,0.52)';
    ctx.font = '600 28px "Segoe UI Variable Display", sans-serif';
    ctx.fillText('Velora', 84, 1265);

    const pngUrl = canvas.toDataURL('image/png');
    const safeName = `${currentTrack.title.replace(/[^\p{L}\p{N}\s-]/gu, '').trim() || 'velora'}-quote.png`;
    try {
      const res = await window.sonora?.quote.savePng(pngUrl, safeName);
      if (res?.ok) {
        showToast('Quote card saved');
        setQuoteMode(false);
        setSelectedQuoteIdx([]);
      } else if ((res as { error?: string } | undefined)?.error) {
        showToast((res as { error?: string }).error!);
      }
    } catch {
      showToast('Failed to save quote card');
    }
  };

  if (!stageOpen) return null;

  const isLiked = currentTrack ? likedIds.has(currentTrack.videoId) : false;
  const progress = duration > 0 ? Math.min(100, (smoothTime / duration) * 100) : 0;

  const handleScrub = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seek(ratio * duration);
  };

  const toggleQuoteLine = (idx: number) => {
    setSelectedQuoteIdx((prev) => {
      if (prev.includes(idx)) return prev.filter((x) => x !== idx);
      if (prev.length >= 4) {
        showToast('Максимум 4 строки для карточки');
        return prev;
      }
      return [...prev, idx];
    });
  };

  return (
    <div
      className={`karaoke-stage ${ambientIdle ? 'ambient-idle' : ''} ${queueOpen ? 'queue-open' : ''}`}
      role="dialog"
      aria-label="Полноэкранный плеер и караоке-текст"
    >
      <div className="ambient-mesh" aria-hidden="true">
        <div className="ambient-blob b1" />
        <div className="ambient-blob b2" />
        <div className="ambient-blob b3" />
      </div>
      <div className="ambient-scrim" aria-hidden="true" />

      <div className="stage-topbar stage-chrome">
        <button
          type="button"
          className="stage-icon-btn"
          title="Свернуть плеер (Esc)"
          aria-label="Свернуть плеер"
          onClick={() => setStageOpen(false)}
        >
          <ChevronDown size={22} />
        </button>

        {/* Pro Karaoke Controls */}
        <div className="stage-pro-bar">
          {currentTrack && lyrics?.synced && (
            <div className="offset-control" title="Подстройка тайминга текста">
              <button
                type="button"
                className="offset-btn"
                aria-label="Сдвинуть текст раньше"
                onClick={() => setLyricOffset(currentTrack.videoId, -0.5)}
              >
                <Minus size={12} />
              </button>
              <button
                type="button"
                className="offset-val"
                onClick={() => setLyricOffset(currentTrack.videoId, 'reset')}
                title="Сбросить сдвиг"
              >
                {offsetSec === 0 ? '0.0s' : `${offsetSec > 0 ? '+' : ''}${offsetSec.toFixed(1)}s`}
              </button>
              <button
                type="button"
                className="offset-btn"
                aria-label="Сдвинуть текст позже"
                onClick={() => setLyricOffset(currentTrack.videoId, 0.5)}
              >
                <Plus size={12} />
              </button>
            </div>
          )}

          <button
            type="button"
            className={`stage-chip-btn ${settings.showLyricsTranslation ? 'active' : ''}`}
            title="Translate lyrics"
            aria-label="Translate lyrics"
            onClick={() =>
              void updateSettings({ showLyricsTranslation: !settings.showLyricsTranslation })
            }
          >
            <Languages size={15} />
            <span>{translating ? 'Translating…' : t('yt.translate')}</span>
          </button>

          <button
            type="button"
            className={`stage-chip-btn ${settings.showRomanization ? 'active' : ''}`}
            title="Show Latin transliteration under non-Latin lyrics"
            aria-label={t('player.romanize')}
            onClick={() =>
              void updateSettings({ showRomanization: !settings.showRomanization })
            }
          >
            <span>{t('player.romanize')}</span>
          </button>

          {capabilities.vocalReduction && (
            <button
              type="button"
              className={`stage-chip-btn ${settings.vocalReduction ? 'active' : ''}`}
              title="Приглушить вокал (режим караоке-минусовки)"
              aria-label="Вокал тише"
              onClick={() => void updateSettings({ vocalReduction: !settings.vocalReduction })}
            >
              <MicOff size={15} />
              <span>Без вокала</span>
            </button>
          )}

          {lyrics && lyrics.lines.length > 0 && (
            <button
              type="button"
              className={`stage-chip-btn ${quoteMode ? 'active' : ''}`}
              title="Поделиться цитатой (карточка PNG)"
              aria-label="Поделиться цитатой"
              onClick={() => {
                setQuoteMode((v) => !v);
                setSelectedQuoteIdx([]);
              }}
            >
              {quoteMode ? <X size={15} /> : <Share2 size={15} />}
              <span>{quoteMode ? 'Cancel' : 'Quote'}</span>
            </button>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          {capabilities.eq && (
            <button
              type="button"
              className="stage-icon-btn"
              title="Эквалайзер и звук"
              aria-label="Эквалайзер"
              onClick={() => setShowEqModal(true)}
            >
              <SlidersHorizontal size={17} />
            </button>
          )}
          <button
            type="button"
            className="stage-icon-btn"
            title="Мини-плеер поверх окон"
            aria-label="Мини-плеер"
            onClick={toggleMiniPlayer}
          >
            <PictureInPicture2 size={17} />
          </button>
          <button
            type="button"
            className={`stage-icon-btn ${queueOpen ? 'active' : ''}`}
            title="Очередь"
            aria-label="Очередь"
            onClick={() => setQueueOpen(!queueOpen)}
          >
            <ListMusic size={17} />
          </button>
        </div>
      </div>

      <div className="stage-grid">
        {/* Left: Cover Art / Spinning Vinyl / Live Video + Visualizer + Controls */}
        <div className="stage-left">
          {visualMode === 'vinyl' ? (
            <div className="vinyl-stage">
              <div className={`vinyl-disc ${playing ? '' : 'paused'}`}>
                <div className="vinyl-grooves" />
                <div className="vinyl-sheen" />
                {currentTrack?.thumbnail ? (
                  <img src={currentTrack.thumbnail} alt="" className="vinyl-label" />
                ) : (
                  <div className="vinyl-label" />
                )}
                <div className="vinyl-spindle" />
              </div>
            </div>
          ) : (
            <div
              className={`stage-art-frame ${playing ? '' : 'paused'} ${
                visualMode === 'video' ? 'video-mode' : ''
              }`}
            >
              {visualMode === 'video' ? (
                <div ref={videoSlotRef} className="stage-video-slot" />
              ) : currentTrack?.thumbnail ? (
                <img src={currentTrack.thumbnail} alt={currentTrack.title} />
              ) : (
                <div
                  style={{
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'rgba(255,255,255,0.4)',
                  }}
                >
                  <Music2 size={72} />
                </div>
              )}
            </div>
          )}

          {/* Live 24-bar Audio Visualizer */}
          <canvas
            ref={vizCanvasRef}
            width={360}
            height={28}
            className="viz-canvas"
            aria-hidden="true"
          />

          <div className="stage-meta-row">
            <div style={{ minWidth: 0 }}>
              <h2 className="stage-title">{currentTrack?.title || 'Выберите трек'}</h2>
              <div className="stage-artist">
                {currentTrack ? (
                  <ArtistLinks
                    artists={currentTrack.artists}
                    onNavigate={() => setStageOpen(false)}
                  />
                ) : (
                  'Velora'
                )}
              </div>
            </div>

            {currentTrack && (
              <button
                type="button"
                className="stage-icon-btn stage-chrome"
                style={isLiked ? { color: '#FA243C' } : undefined}
                onClick={() => void toggleLike()}
                aria-label="Лайк"
              >
                <Heart size={19} fill={isLiked ? 'currentColor' : 'none'} />
              </button>
            )}
          </div>

          <div className="stage-progress-wrap stage-chrome">
            <div className="stage-progress-bar" onClick={handleScrub}>
              <div className="stage-progress-rail">
                <div className="stage-progress-fill" style={{ width: `${progress}%` }} />
              </div>
            </div>
            <div className="stage-times">
              <span>{formatTime(smoothTime)}</span>
              <span>-{formatTime(Math.max(0, duration - smoothTime))}</span>
            </div>
          </div>

          <div className="stage-transport stage-chrome">
            <button
              type="button"
              onClick={toggleShuffle}
              style={settings.shuffle ? { color: '#FA243C' } : { opacity: 0.72 }}
              aria-label="Перемешать"
            >
              <Shuffle size={20} />
            </button>
            <button type="button" onClick={prev} aria-label="Предыдущий трек">
              <SkipBack size={26} fill="currentColor" />
            </button>
            <button
              type="button"
              className="stage-play-btn"
              onClick={togglePlay}
              aria-label={playing ? 'Пауза' : 'Воспроизвести'}
            >
              {playing ? (
                <Pause size={26} fill="currentColor" />
              ) : (
                <Play size={26} fill="currentColor" style={{ marginLeft: 3 }} />
              )}
            </button>
            <button type="button" onClick={next} aria-label="Следующий трек">
              <SkipForward size={26} fill="currentColor" />
            </button>
            <button
              type="button"
              onClick={cycleRepeat}
              style={settings.repeat !== 'off' ? { color: '#FA243C' } : { opacity: 0.72 }}
              aria-label="Повтор"
            >
              {settings.repeat === 'one' ? <Repeat1 size={20} /> : <Repeat size={20} />}
            </button>
          </div>

          <div className="stage-volume-row stage-chrome">
            <button
              type="button"
              className="stage-vol-btn"
              onClick={toggleMute}
              title={settings.muted || settings.volume === 0 ? 'Включить звук' : 'Выключить звук'}
              aria-label="Выключить или включить звук"
            >
              {settings.muted || settings.volume === 0 ? (
                <VolumeX size={16} />
              ) : (
                <Volume1 size={16} />
              )}
            </button>
            <div
              className="stage-vol-bar"
              role="slider"
              aria-label="Уровень громкости"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={settings.muted ? 0 : settings.volume}
              tabIndex={0}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                const rect = e.currentTarget.getBoundingClientRect();
                const pct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
                setVolume(pct);
              }}
              onPointerMove={(e) => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const pct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
                setVolume(pct);
              }}
              onKeyDown={(e) => {
                const cur = settings.muted ? 0 : settings.volume;
                if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setVolume(Math.min(100, cur + 5));
                } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                  e.preventDefault();
                  setVolume(Math.max(0, cur - 5));
                }
              }}
            >
              <div className="stage-vol-rail">
                <div
                  className="stage-vol-fill"
                  style={{ width: `${settings.muted ? 0 : settings.volume}%` }}
                />
              </div>
            </div>
            <button
              type="button"
              className="stage-vol-btn"
              onClick={() => setVolume(Math.min(100, (settings.muted ? 0 : settings.volume) + 15))}
              title="Громче"
              aria-label="Прибавить громкость"
            >
              <Volume2 size={16} />
            </button>
          </div>

          <div className="stage-bottom-controls stage-chrome">
            <div className="mode-switch" role="group" aria-label="Вид плеера">
              <button
                type="button"
                className={visualMode === 'audio' ? 'active' : ''}
                onClick={() => {
                  setVisualMode('audio');
                  setMediaMode('audio');
                }}
              >
                <Music2 size={14} />
                <span>Cover</span>
              </button>
              <button
                type="button"
                className={visualMode === 'vinyl' ? 'active' : ''}
                onClick={() => {
                  setVisualMode('vinyl');
                  setMediaMode('audio');
                }}
              >
                <Disc3 size={14} />
                <span>Vinyl</span>
              </button>
              {capabilities.video && (
                <button
                  type="button"
                  className={visualMode === 'video' ? 'active' : ''}
                  onClick={() => {
                    setVisualMode('video');
                    setMediaMode('video');
                  }}
                >
                  <Tv size={14} />
                  <span>Video</span>
                </button>
              )}
            </div>

            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className={`stage-icon-btn ${sleepTimerEnd || sleepAfterTrack ? 'active' : ''}`}
                title="Таймер сна"
                aria-label="Таймер сна"
                onClick={() => setSleepMenuOpen((v) => !v)}
              >
                <Moon size={17} />
              </button>
              {sleepMenuOpen && (
                <div
                  className="context-menu"
                  style={{ bottom: 44, right: 0, position: 'absolute', minWidth: 185 }}
                >
                  {[15, 30, 45, 60].map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="context-menu-item"
                      onClick={() => {
                        setSleepTimerMinutes(m);
                        setSleepMenuOpen(false);
                      }}
                    >
                      Через {m} мин
                    </button>
                  ))}
                  <button
                    type="button"
                    className="context-menu-item"
                    onClick={() => {
                      setSleepTimerMinutes('track');
                      setSleepMenuOpen(false);
                    }}
                  >
                    В конце трека
                  </button>
                  {(sleepTimerEnd || sleepAfterTrack) && (
                    <>
                      <div className="context-menu-sep" />
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          setSleepTimerMinutes(null);
                          setSleepMenuOpen(false);
                        }}
                      >
                        Отключить таймер
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right: Apple Music Sing / Bilingual Karaoke Lyrics */}
        <div
          ref={lyricsPaneRef}
          className="karaoke-pane"
          onWheel={() => {
            userScrolledAtRef.current = Date.now();
          }}
          onTouchMove={() => {
            userScrolledAtRef.current = Date.now();
          }}
        >
          {quoteMode && (
            <div className="quote-action-bar">
              <span>Выберите до 4 строк ({selectedQuoteIdx.length}/4)</span>
              <button
                type="button"
                className="btn-primary"
                disabled={selectedQuoteIdx.length === 0}
                onClick={() => void exportQuoteCard()}
              >
                Сохранить PNG
              </button>
            </div>
          )}

          {!currentTrack ? (
            <div className="karaoke-empty">Включите любой трек, чтобы увидеть текст песни</div>
          ) : lyricsLoading ? (
            <div className="karaoke-empty">Ищем синхронный текст…</div>
          ) : !lyrics || lyrics.lines.length === 0 ? (
            <div className="karaoke-empty">Для этого трека текст пока не найден</div>
          ) : lyrics.synced ? (
            lyrics.lines.map((line, i) => {
              const dist = activeLineIndex < 0 ? 1 : Math.abs(i - activeLineIndex);
              const isActive = i === activeLineIndex;
              const isPast = activeLineIndex >= 0 && i < activeLineIndex;
              const cls = isActive ? 'active' : isPast ? 'past' : dist === 1 ? 'near' : 'far';
              const tr = settings.showLyricsTranslation ? translations[i] : '';
              const isQuoteSelected = selectedQuoteIdx.includes(i);

              if (line.isInstrumental) {
                return (
                  <div
                    key={`inst-${i}`}
                    ref={(el) => {
                      lineRefs.current[i] = el;
                    }}
                    className={`karaoke-line ${cls}`}
                    style={{ opacity: isActive ? 1 : 0.2 }}
                  >
                    {isActive && (
                      <div className="interlude-dots" aria-label="Инструментальный проигрыш">
                        <span />
                        <span />
                        <span />
                      </div>
                    )}
                  </div>
                );
              }

              return (
                <button
                  key={`${line.startTime}-${i}`}
                  ref={(el) => {
                    lineRefs.current[i] = el;
                  }}
                  type="button"
                  className={`karaoke-line ${cls} ${isQuoteSelected ? 'quote-selected' : ''}`}
                  onClick={() => {
                    if (quoteMode) {
                      toggleQuoteLine(i);
                    } else {
                      userScrolledAtRef.current = 0;
                      seek(Math.max(0, line.startTime - offsetSec));
                    }
                  }}
                >
                  <div>
                    {isActive && line.words.length > 0 && !quoteMode
                      ? line.words.map((w, wi) => {
                          const dur = Math.max(0.06, w.endTime - w.startTime);
                          const wp = Math.max(
                            0,
                            Math.min(100, ((effectiveTime - w.startTime) / dur) * 100)
                          );
                          return (
                            <span
                              key={wi}
                              className="karaoke-word"
                              style={{ ['--wp' as string]: `${wp.toFixed(1)}%` }}
                            >
                              {w.text}
                            </span>
                          );
                        })
                      : line.text}
                  </div>
                  {settings.showRomanization && romanizeLine(line.text) && (
                    <div className="lyric-romanized">{romanizeLine(line.text)}</div>
                  )}
                  {tr && <div className="karaoke-translation">{tr}</div>}
                </button>
              );
            })
          ) : (
            lyrics.lines.map((line, i) => {
              const tr = settings.showLyricsTranslation ? translations[i] : '';
              const isQuoteSelected = selectedQuoteIdx.includes(i);
              return (
                <button
                  key={i}
                  type="button"
                  className={`karaoke-line plain ${isQuoteSelected ? 'quote-selected' : ''}`}
                  onClick={() => quoteMode && toggleQuoteLine(i)}
                >
                  <div>{line.text}</div>
                  {settings.showRomanization && romanizeLine(line.text) && (
                    <div className="lyric-romanized">{romanizeLine(line.text)}</div>
                  )}
                  {tr && <div className="karaoke-translation">{tr}</div>}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  Heart,
  ListMusic,
  Maximize2,
  MicVocal,
  Minus,
  Music2,
  Palette,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Smartphone,
  Square,
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';
import { artistText, formatTime } from '../utils/format';

export const TopBar: React.FC = () => {
  const {
    settings,
    updateCustom,
    effectivePlayerPos,
    likedIds,
    navigate,
    canGoBack,
    goBack,
    provider,
    capabilities,
    setShowEqModal,
    setShowMobileModal,
    setShowAppearanceModal,
  } = useApp();
  const {
    currentTrack,
    playing,
    currentTime,
    duration,
    stageOpen,
    setStageOpen,
    queueOpen,
    setQueueOpen,
    mediaMode,
    setMediaMode,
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
  } = usePlayer();

  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!window.sonora) return;
    void window.sonora.window.isMaximized().then(setMaximized);
    return window.sonora.window.onMaximizeChange(setMaximized);
  }, []);

  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const isLiked = currentTrack ? likedIds.has(currentTrack.videoId) : false;

  const handleScrub = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seek(ratio * duration);
  };

  const firstArtist = currentTrack?.artists?.[0];
  const isSpotify = (settings.custom?.skin ?? 'apple') === 'spotify';

  if (effectivePlayerPos !== 'top') {
    return (
      <header className="topbar minimal-topbar">
        <div className="topbar-left">
          {canGoBack && (
            <button
              type="button"
              className="transport-btn muted"
              onClick={goBack}
              title="Назад"
              aria-label="Назад"
            >
              <ChevronLeft size={19} />
            </button>
          )}
          <div className="skin-quick-toggle" role="group" aria-label="Стиль интерфейса">
            <button
              type="button"
              data-skin-option="apple"
              className={!isSpotify ? 'active' : ''}
              onClick={() => void updateCustom({ skin: 'apple' })}
            >
              Studio
            </button>
            <button
              type="button"
              data-skin-option="spotify"
              className={isSpotify ? 'active' : ''}
              onClick={() => void updateCustom({ skin: 'spotify' })}
            >
              Deck
            </button>
          </div>
        </div>

        <div className="topbar-right">
          <button
            type="button"
            className="icon-btn"
            title="Оформление и кастомизация"
            aria-label="Оформление"
            onClick={() => setShowAppearanceModal(true)}
          >
            <Palette size={16} />
          </button>
          {capabilities.mobileServer && (
            <button
              type="button"
              className="icon-btn"
              title="Открыть Sonora на iPhone"
              aria-label="Открыть на iPhone"
              onClick={() => setShowMobileModal(true)}
            >
              <Smartphone size={16} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            title="Мини-плеер поверх всех окон"
            aria-label="Мини-плеер"
            onClick={toggleMiniPlayer}
          >
            <PictureInPicture2 size={16} />
          </button>
          <div className="win-controls">
            <button
              type="button"
              className="win-btn"
              aria-label="Свернуть"
              onClick={() => void window.sonora?.window.minimize()}
            >
              <Minus size={14} />
            </button>
            <button
              type="button"
              className="win-btn"
              aria-label={maximized ? 'Восстановить' : 'Развернуть'}
              onClick={() => void window.sonora?.window.toggleMaximize()}
            >
              <Square size={11} />
            </button>
            <button
              type="button"
              className="win-btn close"
              aria-label="Закрыть"
              onClick={() => void window.sonora?.window.close()}
            >
              <X size={14} />
            </button>
          </div>
        </div>
      </header>
    );
  }

  return (
    <header className="topbar">
      <div className="topbar-left">
        {canGoBack && (
          <button
            type="button"
            className="transport-btn muted"
            onClick={goBack}
            title="Назад"
            aria-label="Назад"
          >
            <ChevronLeft size={19} />
          </button>
        )}
        <button
          type="button"
          className={`transport-btn ${settings.shuffle ? 'active' : 'muted'}`}
          onClick={toggleShuffle}
          title="Перемешать"
          aria-label="Перемешать"
          aria-pressed={settings.shuffle}
        >
          <Shuffle size={15} />
        </button>
        <button
          type="button"
          className="transport-btn"
          onClick={prev}
          disabled={!currentTrack}
          title="Предыдущий трек"
          aria-label="Предыдущий трек"
        >
          <SkipBack size={17} fill="currentColor" />
        </button>
        <button
          type="button"
          className="transport-play"
          onClick={togglePlay}
          disabled={!currentTrack}
          title={playing ? 'Пауза' : 'Воспроизвести'}
          aria-label={playing ? 'Пауза' : 'Воспроизвести'}
        >
          {playing ? (
            <Pause size={21} fill="currentColor" />
          ) : (
            <Play size={21} fill="currentColor" style={{ marginLeft: 2 }} />
          )}
        </button>
        <button
          type="button"
          className="transport-btn"
          onClick={next}
          disabled={!currentTrack}
          title="Следующий трек"
          aria-label="Следующий трек"
        >
          <SkipForward size={17} fill="currentColor" />
        </button>
        <button
          type="button"
          className={`transport-btn ${settings.repeat !== 'off' ? 'active' : 'muted'}`}
          onClick={cycleRepeat}
          title={
            settings.repeat === 'off'
              ? 'Повтор выключен'
              : settings.repeat === 'all'
                ? 'Повтор списка'
                : 'Повтор трека'
          }
          aria-label="Повтор"
        >
          {settings.repeat === 'one' ? <Repeat1 size={15} /> : <Repeat size={15} />}
        </button>
      </div>

      {/* Apple Music Central Now Playing LCD Capsule */}
      <div className="lcd-capsule">
        {currentTrack ? (
          <>
            <button
              type="button"
              className="lcd-art-btn"
              onClick={() => setStageOpen(true)}
              title="Открыть полноэкранный режим с караоке-текстом"
              aria-label="Открыть караоке-плеер"
            >
              {currentTrack.thumbnail ? (
                <img src={currentTrack.thumbnail} alt="" />
              ) : (
                <Music2 size={18} />
              )}
              <span className="lcd-art-expand">
                <Maximize2 size={14} />
              </span>
            </button>

            <div className="lcd-center" onClick={() => setStageOpen(true)}>
              <div className="lcd-title">{currentTrack.title}</div>
              <div className="lcd-sub">
                {firstArtist?.id ? (
                  <button
                    type="button"
                    className="lcd-artist-link"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate({ page: 'artist', browseId: firstArtist.id! });
                    }}
                  >
                    {artistText(currentTrack.artists)}
                  </button>
                ) : (
                  artistText(currentTrack.artists)
                )}
              </div>
            </div>

            <div className="lcd-actions">
              {capabilities.video && (
                <button
                  type="button"
                  className={`lcd-mini-btn ${mediaMode === 'video' ? 'active' : ''}`}
                  title={mediaMode === 'video' ? 'Режим видео' : 'Переключить на видеоклип'}
                  aria-label="Переключить аудио и видео"
                  onClick={() => {
                    const nextMode = mediaMode === 'audio' ? 'video' : 'audio';
                    setMediaMode(nextMode);
                    if (nextMode === 'video') setStageOpen(true);
                  }}
                >
                  <Tv size={14} />
                </button>
              )}
              <button
                type="button"
                className={`lcd-mini-btn ${isLiked ? 'liked' : ''}`}
                title={isLiked ? 'Убрать из любимых' : 'Нравится'}
                aria-label={isLiked ? 'Убрать из любимых' : 'Добавить в любимые'}
                onClick={() => void toggleLike()}
              >
                <Heart size={14} fill={isLiked ? 'currentColor' : 'none'} />
              </button>
            </div>

            <span className="lcd-time-float left">{formatTime(currentTime)}</span>
            <span className="lcd-time-float right">
              {duration > 0 ? `-${formatTime(Math.max(0, duration - currentTime))}` : '0:00'}
            </span>

            <div
              className="lcd-scrubber"
              role="slider"
              aria-label="Прогресс трека"
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(currentTime)}
              tabIndex={0}
              onClick={handleScrub}
            >
              <div className="lcd-scrubber-track">
                <div className="lcd-scrubber-fill" style={{ width: `${progress}%` }} />
              </div>
            </div>
          </>
        ) : (
          <div className="lcd-idle" style={{ gridColumn: '1 / -1' }}>
            <Music2 size={15} />
            <span>Velora · {provider === 'apple' ? 'Apple Music' : 'YouTube Music'}</span>
          </div>
        )}
      </div>

      <div className="topbar-right">
        <div className="volume-wrap">
          <button
            type="button"
            className="icon-btn"
            onClick={toggleMute}
            title={settings.muted ? 'Включить звук' : 'Выключить звук'}
            aria-label="Громкость"
          >
            {settings.muted || settings.volume === 0 ? (
              <VolumeX size={16} />
            ) : (
              <Volume2 size={16} />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={100}
            value={settings.muted ? 0 : settings.volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            className="apple-slider volume-slider"
            style={{ ['--vol-pct' as string]: `${settings.muted ? 0 : settings.volume}%` }}
            aria-label="Уровень громкости"
          />
        </div>

        {capabilities.eq && (
          <button
            type="button"
            className={`icon-btn ${settings.eq.enabled ? 'active' : ''}`}
            title="10-полосный эквалайзер и звук"
            aria-label="Эквалайзер"
            onClick={() => setShowEqModal(true)}
          >
            <SlidersHorizontal size={16} />
          </button>
        )}

        <button
          type="button"
          className="icon-btn"
          title="Оформление и кастомизация"
          aria-label="Оформление"
          onClick={() => setShowAppearanceModal(true)}
        >
          <Palette size={16} />
        </button>

        {capabilities.mobileServer && (
          <button
            type="button"
            className="icon-btn"
            title="Velora on iPhone"
            aria-label="Open on iPhone"
            onClick={() => setShowMobileModal(true)}
          >
            <Smartphone size={16} />
          </button>
        )}

        <button
          type="button"
          className="icon-btn"
          title="Мини-плеер поверх всех окон"
          aria-label="Мини-плеер"
          onClick={toggleMiniPlayer}
        >
          <PictureInPicture2 size={16} />
        </button>

        <button
          type="button"
          className={`icon-btn ${stageOpen ? 'active' : ''}`}
          title="Lyrics"
          aria-label="Lyrics"
          onClick={() => setStageOpen(!stageOpen)}
        >
          <MicVocal size={16} />
        </button>

        <button
          type="button"
          className={`icon-btn ${queueOpen ? 'active' : ''}`}
          title="Queue"
          aria-label="Queue"
          onClick={() => setQueueOpen(!queueOpen)}
        >
          <ListMusic size={16} />
        </button>

        <div className="win-controls">
          <button
            type="button"
            className="win-btn"
            aria-label="Свернуть"
            onClick={() => void window.sonora?.window.minimize()}
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            className="win-btn"
            aria-label={maximized ? 'Восстановить' : 'Развернуть'}
            onClick={() => void window.sonora?.window.toggleMaximize()}
          >
            <Square size={11} />
          </button>
          <button
            type="button"
            className="win-btn close"
            aria-label="Закрыть"
            onClick={() => void window.sonora?.window.close()}
          >
            <X size={14} />
          </button>
        </div>
      </div>
    </header>
  );
};

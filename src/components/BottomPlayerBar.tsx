import React from 'react';
import {
  Heart,
  ListMusic,
  MicVocal,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Tv,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';
import { artistText, formatTime } from '../utils/format';

export const BottomPlayerBar: React.FC = () => {
  const { settings, likedIds, navigate, capabilities, setShowEqModal, effectivePlayerPos, t } = useApp();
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
  } = usePlayer();

  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const isLiked = currentTrack ? likedIds.has(currentTrack.videoId) : false;
  const firstArtist = currentTrack?.artists?.[0];

  const handleScrub = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seek(ratio * duration);
  };

  return (
    <footer
      className={`bottom-player ${effectivePlayerPos === 'floating' ? 'floating' : ''}`}
      aria-label="Панель плеера"
    >
      {/* Left: Artwork + Title + Artist + Like */}
      <div className="bp-left">
        {currentTrack ? (
          <>
            <button
              type="button"
              className="bp-art-btn"
              onClick={() => setStageOpen(true)}
              title="Открыть полноэкранный плеер"
            >
              {currentTrack.thumbnail ? (
                <img src={currentTrack.thumbnail} alt="" />
              ) : (
                <Music2 size={20} />
              )}
            </button>
            <div className="bp-meta">
              <button
                type="button"
                className="bp-title"
                onClick={() => setStageOpen(true)}
              >
                {currentTrack.title}
              </button>
              <div className="bp-artist">
                {firstArtist?.id ? (
                  <button
                    type="button"
                    onClick={() => navigate({ page: 'artist', browseId: firstArtist.id! })}
                  >
                    {artistText(currentTrack.artists)}
                  </button>
                ) : (
                  artistText(currentTrack.artists)
                )}
              </div>
            </div>
            <button
              type="button"
              className={`icon-btn ${isLiked ? 'liked' : ''}`}
              style={isLiked ? { color: 'var(--crimson)' } : undefined}
              onClick={() => void toggleLike()}
              aria-label="Лайк"
            >
              <Heart size={16} fill={isLiked ? 'currentColor' : 'none'} />
            </button>
          </>
        ) : (
          <div className="bp-idle">
            <Music2 size={18} opacity={0.5} />
            <span>{t('player.pickTrack')}</span>
          </div>
        )}
      </div>

      {/* Center: Transport + Wide Spotify Progress Bar */}
      <div className="bp-center">
        <div className="bp-transport">
          <button
            type="button"
            className={`transport-btn ${settings.shuffle ? 'active' : 'muted'}`}
            onClick={toggleShuffle}
            aria-label="Перемешать"
          >
            <Shuffle size={16} />
          </button>
          <button
            type="button"
            className="transport-btn"
            onClick={prev}
            disabled={!currentTrack}
            aria-label="Предыдущий трек"
          >
            <SkipBack size={18} fill="currentColor" />
          </button>
          <button
            type="button"
            className="bp-play-btn"
            onClick={togglePlay}
            disabled={!currentTrack}
            aria-label={playing ? 'Пауза' : 'Воспроизвести'}
          >
            {playing ? (
              <Pause size={18} fill="currentColor" />
            ) : (
              <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />
            )}
          </button>
          <button
            type="button"
            className="transport-btn"
            onClick={next}
            disabled={!currentTrack}
            aria-label="Следующий трек"
          >
            <SkipForward size={18} fill="currentColor" />
          </button>
          <button
            type="button"
            className={`transport-btn ${settings.repeat !== 'off' ? 'active' : 'muted'}`}
            onClick={cycleRepeat}
            aria-label="Повтор"
          >
            {settings.repeat === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
          </button>
        </div>

        <div className="bp-scrub-row">
          <span className="bp-time">{formatTime(currentTime)}</span>
          <div className="bp-scrubber" onClick={handleScrub}>
            <div className="bp-scrubber-rail">
              <div className="bp-scrubber-fill" style={{ width: `${progress}%` }} />
            </div>
          </div>
          <span className="bp-time right">{formatTime(duration)}</span>
        </div>
      </div>

      {/* Right: Video / Lyrics / Queue / EQ / Volume */}
      <div className="bp-right">
        {capabilities.video && (
          <button
            type="button"
            className={`icon-btn ${mediaMode === 'video' ? 'active' : ''}`}
            title="Видеоклип"
            aria-label="Видеоклип"
            onClick={() => {
              const nextMode = mediaMode === 'audio' ? 'video' : 'audio';
              setMediaMode(nextMode);
              if (nextMode === 'video') setStageOpen(true);
            }}
          >
            <Tv size={16} />
          </button>
        )}
        <button
          type="button"
          className={`icon-btn ${stageOpen ? 'active' : ''}`}
          title={t('player.lyrics')}
          aria-label={t('player.lyrics')}
          onClick={() => setStageOpen(!stageOpen)}
        >
          <MicVocal size={16} />
        </button>
        <button
          type="button"
          className={`icon-btn ${queueOpen ? 'active' : ''}`}
          title={t('player.queue')}
          aria-label={t('player.queue')}
          onClick={() => setQueueOpen(!queueOpen)}
        >
          <ListMusic size={16} />
        </button>
        {capabilities.eq && (
          <button
            type="button"
            className={`icon-btn ${settings.eq.enabled ? 'active' : ''}`}
            title={t('player.eq')}
            aria-label={t('player.eq')}
            onClick={() => setShowEqModal(true)}
          >
            <SlidersHorizontal size={16} />
          </button>
        )}
        <div className="volume-wrap" style={{ marginRight: 0 }}>
          <button
            type="button"
            className="icon-btn"
            onClick={toggleMute}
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
      </div>
    </footer>
  );
};

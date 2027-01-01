import React from 'react';
import {
  Maximize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useYouTube } from '../context/YouTubeContext';
import { formatTime } from '../utils/format';

export const YouTubeMiniAudioBar: React.FC = () => {
  const { route, navigate } = useApp();
  const {
    activeVideo,
    watchDetails,
    tick,
    pipOpen,
    miniBarHidden,
    openVideo,
    togglePlayPause,
    seek,
    togglePip,
    dismissMiniBar,
  } = useYouTube();

  if (!activeVideo || miniBarHidden || route.page === 'yt-watch' || pipOpen) return null;

  const pct = tick.duration > 0 ? Math.min(100, (tick.currentTime / tick.duration) * 100) : 0;

  const returnToWatch = () => {
    if (watchDetails && watchDetails.videoId === activeVideo.videoId) {
      navigate({ page: 'yt-watch', videoId: activeVideo.videoId });
      return;
    }
    void openVideo(activeVideo, {
      navigateToWatch: true,
      startSec: tick.currentTime,
    });
  };

  return (
    <div className="yt-mini-audio-bar" role="region" aria-label="Сохранённое видео YouTube">
      <button
        type="button"
        className="yt-mini-thumb-btn"
        title="Открыть видео с сохранённой позиции"
        onClick={returnToWatch}
      >
        <img src={activeVideo.thumbnail} alt="" className="yt-mini-thumb" />
      </button>

      <button type="button" className="yt-mini-meta-btn" onClick={returnToWatch} title={activeVideo.title}>
        <div className="yt-mini-title">{activeVideo.title}</div>
        <div className="yt-mini-sub">
          <span className="yt-mini-channel">{activeVideo.channelName || 'YouTube'}</span>
          {tick.duration > 0 && (
            <span className="yt-mini-time">
              {formatTime(tick.currentTime)} / {formatTime(tick.duration)}
            </span>
          )}
        </div>
      </button>

      <div className="yt-mini-actions">
        <button
          type="button"
          className="icon-btn"
          title="-10 сек"
          aria-label="Назад 10 секунд"
          onClick={() => seek(Math.max(0, tick.currentTime - 10))}
        >
          <RotateCcw size={14} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={togglePlayPause}
          aria-label={tick.paused ? 'Воспроизвести' : 'Пауза'}
        >
          {tick.paused ? <Play size={16} fill="currentColor" /> : <Pause size={16} fill="currentColor" />}
        </button>
        <button
          type="button"
          className="icon-btn"
          title="+10 сек"
          aria-label="Вперёд 10 секунд"
          onClick={() => seek(Math.min(tick.duration || tick.currentTime + 10, tick.currentTime + 10))}
        >
          <RotateCw size={14} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Открыть видео поверх окон"
          aria-label="Картинка в картинке"
          onClick={() => void togglePip()}
        >
          <PictureInPicture2 size={15} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Развернуть плеер"
          aria-label="Развернуть видео"
          onClick={returnToWatch}
        >
          <Maximize2 size={15} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Свернуть (сохранить в «Продолжить просмотр»)"
          aria-label="Свернуть мини-плеер"
          onClick={() => void dismissMiniBar()}
        >
          <X size={15} />
        </button>
      </div>

      <div className="yt-mini-progress-rail" aria-hidden="true">
        <div className="yt-mini-progress-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
};

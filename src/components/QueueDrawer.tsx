import React, { useState } from 'react';
import { GripVertical, Infinity as InfinityIcon, Trash2, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';
import { ArtistLinks } from './ArtistLinks';

export const QueueDrawer: React.FC = () => {
  const { settings } = useApp();
  const {
    queue,
    currentIndex,
    currentTrack,
    stageOpen,
    queueOpen,
    setStageOpen,
    setQueueOpen,
    toggleAutoplay,
    clearUpcomingQueue,
    removeFromQueue,
    moveQueueItem,
    jumpToQueueIndex,
  } = usePlayer();

  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);

  if (!queueOpen) return null;

  const upcoming = queue.slice(currentIndex + 1);

  return (
    <aside
      className={`queue-drawer ${stageOpen ? 'in-stage' : ''}`}
      aria-label="Очередь воспроизведения"
    >
      <div className="drawer-header">
        <h2 className="drawer-title">Очередь</h2>
        <button
          type="button"
          className="icon-btn"
          aria-label="Закрыть очередь"
          onClick={() => setQueueOpen(false)}
        >
          <X size={17} />
        </button>
      </div>

      <div className="drawer-controls">
        <button
          type="button"
          className={`btn-ghost ${settings.autoplay ? 'active' : ''}`}
          style={settings.autoplay ? { color: 'var(--player-accent)' } : undefined}
          onClick={toggleAutoplay}
        >
          <InfinityIcon size={16} />
          <span>Автовоспроизведение</span>
        </button>
        {upcoming.length > 0 && (
          <button type="button" className="btn-ghost" onClick={clearUpcomingQueue}>
            Очистить
          </button>
        )}
      </div>

      <div className="drawer-scroll">
        {currentTrack && (
          <div style={{ marginBottom: 14 }}>
            <div
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: 'var(--text-tertiary)',
                padding: '4px 8px 6px',
              }}
            >
              Сейчас играет
            </div>
            <div className="queue-item active">
              <div />
              <img src={currentTrack.thumbnail} alt="" className="queue-art" />
              <div className="track-main">
                <div className="track-title" style={{ color: 'var(--player-accent)' }}>
                  {currentTrack.title}
                </div>
                <div className="track-artist">
                  <ArtistLinks
                    artists={currentTrack.artists}
                    onNavigate={() => {
                      setStageOpen(false);
                      setQueueOpen(false);
                    }}
                  />
                </div>
              </div>
              <div />
            </div>
          </div>
        )}

        <div
          style={{
            fontSize: 12,
            fontWeight: 600,
            color: 'var(--text-tertiary)',
            padding: '4px 8px 6px',
          }}
        >
          Далее ({upcoming.length})
        </div>

        {upcoming.length === 0 ? (
          <div style={{ padding: '18px 12px', color: 'var(--text-tertiary)', fontSize: 13 }}>
            Очередь пуста — включите автовоспроизведение или добавьте треки
          </div>
        ) : (
          upcoming.map((track, offset) => {
            const realIndex = currentIndex + 1 + offset;
            return (
              <div
                key={`${track.videoId}-${realIndex}`}
                className={`queue-item ${dragIdx === realIndex ? 'dragging' : ''} ${
                  overIdx === realIndex && dragIdx !== realIndex ? 'drop-above' : ''
                }`}
                draggable
                onDragStart={() => setDragIdx(realIndex)}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOverIdx(realIndex);
                }}
                onDragLeave={() => {
                  if (overIdx === realIndex) setOverIdx(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIdx !== null && dragIdx !== realIndex) {
                    moveQueueItem(dragIdx, realIndex);
                  }
                  setDragIdx(null);
                  setOverIdx(null);
                }}
                onDragEnd={() => {
                  setDragIdx(null);
                  setOverIdx(null);
                }}
                onClick={() => jumpToQueueIndex(realIndex)}
              >
                <span className="queue-drag-handle" aria-hidden="true">
                  <GripVertical size={14} />
                </span>
                <img src={track.thumbnail} alt="" className="queue-art" />
                <div className="track-main">
                  <div className="track-title">{track.title}</div>
                  <div className="track-artist">
                    <ArtistLinks
                      artists={track.artists}
                      onNavigate={() => {
                        setStageOpen(false);
                        setQueueOpen(false);
                      }}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Убрать из очереди"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeFromQueue(realIndex);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};

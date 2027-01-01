import React from 'react';
import { Heart, MoreHorizontal, Pause, Play } from 'lucide-react';
import type { Track } from '../../electron/services/types';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';
import { formatTime } from '../utils/format';

interface TrackListProps {
  tracks: Track[];
  showHeader?: boolean;
  showArt?: boolean;
  playlistId?: string;
  onRemoved?: () => void;
}

export const TrackList: React.FC<TrackListProps> = ({
  tracks,
  showHeader = true,
  showArt = true,
  playlistId,
  onRemoved,
}) => {
  const { likedIds, navigate, openContextMenu } = useApp();
  const { currentTrack, playing, playTrack, togglePlay, toggleLike } = usePlayer();

  return (
    <div className="track-list-wrap">
      {showHeader && (
        <div className="track-table-head">
          <div style={{ textAlign: 'center' }}>#</div>
          <div>Трек</div>
          <div>Альбом</div>
          <div />
          <div style={{ textAlign: 'right' }}>Время</div>
          <div />
        </div>
      )}

      <div className="track-list">
        {tracks.map((track, idx) => {
          const isCurrent = currentTrack?.videoId === track.videoId;
          const isLiked = likedIds.has(track.videoId) || track.likeStatus === 'LIKE';
          return (
            <div
              key={`${track.videoId}-${track.setVideoId || idx}`}
              className={`track-row ${isCurrent ? 'active' : ''}`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(
                  'application/sonora-track',
                  JSON.stringify({ videoId: track.videoId, title: track.title })
                );
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => {
                if (isCurrent) togglePlay();
                else void playTrack(track, tracks, idx);
              }}
              onContextMenu={(e) => openContextMenu(e, track, { playlistId, onRemoved })}
            >
              <div className="track-index-cell">
                {showArt ? (
                  <img
                    src={
                      track.thumbnail ||
                      `https://i.ytimg.com/vi/${track.videoId}/hqdefault.jpg`
                    }
                    alt=""
                    loading="lazy"
                    onError={(e) => {
                      const img = e.currentTarget;
                      const fb = `https://i.ytimg.com/vi/${track.videoId}/hqdefault.jpg`;
                      if (img.src !== fb) img.src = fb;
                    }}
                  />
                ) : (
                  !isCurrent && <span className="track-num">{idx + 1}</span>
                )}

                {isCurrent && (
                  <span className={`track-active-eq ${showArt ? 'over-art' : ''}`} aria-hidden="true">
                    <span className={`eq-bars ${playing ? '' : 'paused'}`}>
                      <span />
                      <span />
                      <span />
                    </span>
                  </span>
                )}

                <span className="track-play-overlay" aria-hidden="true">
                  {isCurrent && playing ? (
                    <Pause size={15} fill="currentColor" />
                  ) : (
                    <Play size={15} fill="currentColor" style={{ marginLeft: 1 }} />
                  )}
                </span>
              </div>

              <div className="track-main">
                <div className="track-title" title={track.title}>
                  {track.title}
                </div>
                <div className="track-artist">
                  {track.artists.map((a, i) => (
                    <React.Fragment key={`${a.name}-${i}`}>
                      {i > 0 && ', '}
                      {a.id ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate({ page: 'artist', browseId: a.id! });
                          }}
                        >
                          {a.name}
                        </button>
                      ) : (
                        <span>{a.name}</span>
                      )}
                    </React.Fragment>
                  ))}
                </div>
              </div>

              {track.album?.id ? (
                <button
                  type="button"
                  className="track-album"
                  onClick={(e) => {
                    e.stopPropagation();
                    navigate({ page: 'album', browseId: track.album!.id! });
                  }}
                >
                  {track.album.name}
                </button>
              ) : (
                <div className="track-album">{track.album?.name || '—'}</div>
              )}

              <button
                type="button"
                className={`row-action-btn ${isLiked ? 'liked' : ''}`}
                title={isLiked ? 'Убрать из любимых' : 'Нравится'}
                aria-label="Лайк"
                onClick={(e) => {
                  e.stopPropagation();
                  void toggleLike(track);
                }}
              >
                <Heart size={15} fill={isLiked ? 'currentColor' : 'none'} />
              </button>

              <div className="track-dur">
                {track.durationText || (track.durationSec ? formatTime(track.durationSec) : '—')}
              </div>

              <button
                type="button"
                className="row-action-btn"
                title="Действия"
                aria-label="Меню трека"
                onClick={(e) => openContextMenu(e, track, { playlistId, onRemoved })}
              >
                <MoreHorizontal size={16} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};

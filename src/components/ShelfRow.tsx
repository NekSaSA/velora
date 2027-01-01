import React, { useRef } from 'react';
import { ChevronLeft, ChevronRight, Play } from 'lucide-react';
import type { MediaCardItem, Shelf, Track } from '../../electron/services/types';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';
import { ArtistLinks } from './ArtistLinks';

interface ShelfRowProps {
  shelf: Shelf;
}

export const ShelfRow: React.FC<ShelfRowProps> = ({ shelf }) => {
  const { navigate } = useApp();
  const { playTrack } = usePlayer();
  const railRef = useRef<HTMLDivElement | null>(null);

  const scrollByDir = (dir: -1 | 1) => {
    const el = railRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(360, el.clientWidth * 0.78), behavior: 'smooth' });
  };

  const openItem = async (item: MediaCardItem) => {
    if (item.kind === 'track' || item.kind === 'video') {
      if (!item.videoId) return;
      const track: Track = {
        videoId: item.videoId,
        title: item.title,
        artists: item.artists ?? [{ name: item.subtitle || 'Исполнитель' }],
        durationSec: item.durationSec ?? 0,
        durationText: item.durationText ?? '',
        thumbnail: item.thumbnail,
        isVideo: item.kind === 'video',
        playlistId: item.playlistId,
      };
      const contextTracks = shelf.items
        .filter((it) => it.videoId)
        .map((it) => ({
          videoId: it.videoId!,
          title: it.title,
          artists: it.artists ?? [{ name: it.subtitle || 'Исполнитель' }],
          durationSec: it.durationSec ?? 0,
          durationText: it.durationText ?? '',
          thumbnail: it.thumbnail,
          isVideo: it.kind === 'video',
          playlistId: it.playlistId,
        }));
      await playTrack(track, contextTracks);
      return;
    }

    if (item.kind === 'artist' && item.browseId) {
      navigate({ page: 'artist', browseId: item.browseId });
    } else if (item.kind === 'album' && item.browseId) {
      navigate({ page: 'album', browseId: item.browseId });
    } else if (item.kind === 'playlist' && (item.browseId || item.playlistId)) {
      navigate({ page: 'playlist', id: item.browseId || item.playlistId! });
    }
  };

  const renderSubtitle = (item: MediaCardItem) => {
    if (item.kind === 'track' || item.kind === 'video') {
      return <ArtistLinks artists={item.artists} fallback={item.subtitle} />;
    }
    if (item.kind === 'album') {
      const fallback = item.subtitle;
      const artists =
        item.artists && item.artists.length > 0
          ? item.artists
          : fallback
            ? [{ name: fallback, id: item.artistId }]
            : undefined;
      return <ArtistLinks artists={artists} fallback={fallback} />;
    }
    return item.subtitle;
  };

  const isHero = shelf.layout === 'hero';

  return (
    <section className="section-block">
      <div className="section-head">
        <h2 className="section-title">{shelf.title}</h2>
        <div className="shelf-nav">
          <button
            type="button"
            className="shelf-arrow"
            aria-label="Листать влево"
            onClick={() => scrollByDir(-1)}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="shelf-arrow"
            aria-label="Листать вправо"
            onClick={() => scrollByDir(1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div ref={railRef} className={isHero ? 'hero-rail' : 'card-rail'}>
        {shelf.items.map((item) =>
          isHero ? (
            <div
              key={item.id}
              className="hero-card"
              onClick={() => void openItem(item)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  void openItem(item);
                }
              }}
            >
              <div className="hero-card-media">
                {item.thumbnail && <img src={item.thumbnail} alt="" loading="lazy" />}
                <button
                  type="button"
                  className="card-play-fab"
                  aria-label={`Воспроизвести ${item.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    void openItem(item);
                  }}
                >
                  <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} />
                </button>
              </div>
              <div className="hero-card-caption">
                <div className="hero-card-text">
                  <div className="hero-card-title">{item.title}</div>
                  <div className="hero-card-sub">{renderSubtitle(item)}</div>
                </div>
              </div>
            </div>
          ) : (
            <div
              key={item.id}
              className={`media-card ${item.kind === 'artist' ? 'artist' : ''}`}
              onClick={() => void openItem(item)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  void openItem(item);
                }
              }}
            >
              <div className="media-card-art">
                {item.thumbnail && <img src={item.thumbnail} alt="" loading="lazy" />}
                <button
                  type="button"
                  className="card-play-fab"
                  aria-label={`Воспроизвести ${item.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    void openItem(item);
                  }}
                >
                  <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} />
                </button>
              </div>
              <div className="media-card-title" title={item.title}>
                {item.title}
              </div>
              <div className="media-card-sub" title={item.subtitle}>
                {renderSubtitle(item)}
              </div>
            </div>
          )
        )}
      </div>
    </section>
  );
};

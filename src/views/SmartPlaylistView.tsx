import React, { useEffect, useState } from 'react';
import { Play, Shuffle } from 'lucide-react';
import type { SmartPlaylistId, Track } from '../../electron/services/types';
import { TrackList } from '../components/TrackList';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';

const META: Record<SmartPlaylistId, { title: string; desc: string }> = {
  top: {
    title: 'Заслушано до дыр',
    desc: 'Ваши самые часто проигрываемые треки по локальной статистике',
  },
  night: {
    title: 'Ночной вайб',
    desc: 'Треки, которые чаще всего звучат после 22:00 и до утра',
  },
  recent: {
    title: 'Открытия недели',
    desc: 'Музыка, которую вы слушали за последние 7 дней',
  },
};

export const SmartPlaylistView: React.FC<{ id: SmartPlaylistId }> = ({ id }) => {
  const { updateSettings } = useApp();
  const { playTrack } = usePlayer();
  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!window.sonora) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void window.sonora.stats
      .smartPlaylist(id)
      .then(setTracks)
      .catch(() => setTracks([]))
      .finally(() => setLoading(false));
  }, [id]);

  const info = META[id];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{info.title}</h1>
          <p className="page-subtitle">{info.desc}</p>
        </div>
      </div>

      {tracks.length > 0 && (
        <div className="track-toolbar">
          <div className="track-toolbar-left">
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                void updateSettings({ shuffle: false });
                void playTrack(tracks[0], tracks, 0);
              }}
            >
              <Play size={15} fill="currentColor" />
              <span>Слушать</span>
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                void updateSettings({ shuffle: true });
                const i = Math.floor(Math.random() * tracks.length);
                void playTrack(tracks[i], tracks, i);
              }}
            >
              <Shuffle size={15} />
              <span>Перемешать</span>
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="skeleton" style={{ height: 220 }} />
      ) : tracks.length === 0 ? (
        <div className="empty-state">
          <h3>Пока недостаточно истории</h3>
          <p>Послушайте несколько треков in Velora — этот умный плейлист соберётся автоматически</p>
        </div>
      ) : (
        <TrackList tracks={tracks} />
      )}
    </div>
  );
};

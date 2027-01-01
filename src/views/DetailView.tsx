import React, { useEffect, useState } from 'react';
import { Pencil, Play, Shuffle } from 'lucide-react';
import type { AlbumDetail, ArtistDetail, PlaylistDetail } from '../../electron/services/types';
import { TrackList } from '../components/TrackList';
import { ArtistLinks } from '../components/ArtistLinks';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';

export const AlbumDetailView: React.FC<{ browseId: string }> = ({ browseId }) => {
  const { updateSettings } = useApp();
  const { playTrack } = usePlayer();
  const [album, setAlbum] = useState<AlbumDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!window.sonora) return;
    setLoading(true);
    void window.sonora.ytm
      .getAlbum(browseId)
      .then(setAlbum)
      .catch(() => setAlbum(null))
      .finally(() => setLoading(false));
  }, [browseId]);

  if (loading) return <div className="skeleton" style={{ height: 240 }} />;
  if (!album) return <div className="empty-state"><h3>Альбом не найден</h3></div>;

  return (
    <div>
      <div className="detail-header">
        <img src={album.thumbnail} alt={album.title} className="detail-cover" />
        <div className="detail-info">
          <h1 className="detail-title">{album.title}</h1>
          <div className="detail-meta">
            <ArtistLinks artists={album.artists} />
            {album.year ? ` · ${album.year}` : ''} · {album.tracks.length} треков
          </div>
          {album.description && <p className="detail-desc">{album.description}</p>}
          <div className="detail-actions">
            <button
              type="button"
              className="btn-primary"
              disabled={album.tracks.length === 0}
              onClick={() => {
                void updateSettings({ shuffle: false });
                void playTrack(album.tracks[0], album.tracks, 0);
              }}
            >
              <Play size={15} fill="currentColor" />
              <span>Слушать</span>
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={album.tracks.length === 0}
              onClick={() => {
                void updateSettings({ shuffle: true });
                const i = Math.floor(Math.random() * album.tracks.length);
                void playTrack(album.tracks[i], album.tracks, i);
              }}
            >
              <Shuffle size={15} />
              <span>Перемешать</span>
            </button>
          </div>
        </div>
      </div>

      <TrackList tracks={album.tracks} />
    </div>
  );
};

export const PlaylistDetailView: React.FC<{ id: string }> = ({ id }) => {
  const { updateSettings, refreshPlaylists, showToast } = useApp();
  const { playTrack } = usePlayer();
  const [playlist, setPlaylist] = useState<PlaylistDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [renaming, setRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');

  const load = () => {
    if (!window.sonora) return;
    setLoading(true);
    void window.sonora.ytm
      .getPlaylist(id)
      .then((res) => {
        setPlaylist(res);
        setDraftTitle(res.title);
      })
      .catch(() => setPlaylist(null))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!playlist || !draftTitle.trim() || !window.sonora) return;
    try {
      await window.sonora.ytm.renamePlaylist(playlist.playlistId, draftTitle.trim());
      setPlaylist({ ...playlist, title: draftTitle.trim() });
      setRenaming(false);
      await refreshPlaylists();
      showToast('Название обновлено');
    } catch {
      showToast('Не удалось переименовать плейлист');
    }
  };

  if (loading) return <div className="skeleton" style={{ height: 240 }} />;
  if (!playlist) return <div className="empty-state"><h3>Плейлист не найден</h3></div>;

  return (
    <div>
      <div className="detail-header">
        <img src={playlist.thumbnail} alt={playlist.title} className="detail-cover" />
        <div className="detail-info">
          {renaming ? (
            <form onSubmit={(e) => void handleRename(e)} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                type="text"
                className="field-input"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                autoFocus
                style={{ maxWidth: 360 }}
              />
              <button type="submit" className="btn-primary">
                Сохранить
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setRenaming(false)}
              >
                Отмена
              </button>
            </form>
          ) : (
            <h1 className="detail-title">{playlist.title}</h1>
          )}
          <div className="detail-meta">
            {playlist.author} · {playlist.tracks.length} треков
          </div>
          {playlist.description && <p className="detail-desc">{playlist.description}</p>}
          <div className="detail-actions">
            <button
              type="button"
              className="btn-primary"
              disabled={playlist.tracks.length === 0}
              onClick={() => {
                void updateSettings({ shuffle: false });
                void playTrack(playlist.tracks[0], playlist.tracks, 0);
              }}
            >
              <Play size={15} fill="currentColor" />
              <span>Слушать</span>
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={playlist.tracks.length === 0}
              onClick={() => {
                void updateSettings({ shuffle: true });
                const i = Math.floor(Math.random() * playlist.tracks.length);
                void playTrack(playlist.tracks[i], playlist.tracks, i);
              }}
            >
              <Shuffle size={15} />
              <span>Перемешать</span>
            </button>
            {playlist.isEditable && !renaming && (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setRenaming(true)}
              >
                <Pencil size={14} />
                <span>Переименовать</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {playlist.tracks.length === 0 ? (
        <div className="empty-state">
          <p>В этом плейлисте пока нет треков</p>
        </div>
      ) : (
        <TrackList
          tracks={playlist.tracks}
          playlistId={playlist.isEditable ? playlist.playlistId : undefined}
          onRemoved={load}
        />
      )}
    </div>
  );
};

export const ArtistDetailView: React.FC<{ browseId: string }> = ({ browseId }) => {
  const { navigate, updateSettings } = useApp();
  const { playTrack } = usePlayer();
  const [artist, setArtist] = useState<ArtistDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!window.sonora) return;
    setLoading(true);
    void window.sonora.ytm
      .getArtist(browseId)
      .then(setArtist)
      .catch(() => setArtist(null))
      .finally(() => setLoading(false));
  }, [browseId]);

  if (loading) return <div className="skeleton" style={{ height: 240 }} />;
  if (!artist) return <div className="empty-state"><h3>Исполнитель не найден</h3></div>;

  return (
    <div>
      <div className="detail-header">
        <img src={artist.thumbnail} alt={artist.name} className="detail-cover artist" />
        <div className="detail-info">
          <h1 className="detail-title">{artist.name}</h1>
          {artist.subscribers && <div className="detail-meta">{artist.subscribers}</div>}
          {artist.description && <p className="detail-desc">{artist.description}</p>}
          <div className="detail-actions">
            <button
              type="button"
              className="btn-primary"
              disabled={artist.topTracks.length === 0}
              onClick={() => {
                void updateSettings({ shuffle: false });
                void playTrack(artist.topTracks[0], artist.topTracks, 0);
              }}
            >
              <Play size={15} fill="currentColor" />
              <span>Слушать лучшие</span>
            </button>
          </div>
        </div>
      </div>

      {artist.topTracks.length > 0 && (
        <section className="section-block">
          <h2 className="section-title" style={{ marginBottom: 12 }}>
            Популярные треки
          </h2>
          <TrackList tracks={artist.topTracks.slice(0, 10)} showHeader={false} />
        </section>
      )}

      {artist.albums.length > 0 && (
        <section className="section-block">
          <h2 className="section-title" style={{ marginBottom: 14 }}>
            Альбомы
          </h2>
          <div className="card-grid">
            {artist.albums.map((al) => (
              <div
                key={al.browseId}
                className="media-card"
                onClick={() => navigate({ page: 'album', browseId: al.browseId })}
              >
                <div className="media-card-art">
                  <img src={al.thumbnail} alt="" loading="lazy" />
                </div>
                <div className="media-card-title">{al.title}</div>
                <div className="media-card-sub">{al.year || 'Альбом'}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {artist.singles.length > 0 && (
        <section className="section-block">
          <h2 className="section-title" style={{ marginBottom: 14 }}>
            Синглы и EP
          </h2>
          <div className="card-grid">
            {artist.singles.map((al) => (
              <div
                key={al.browseId}
                className="media-card"
                onClick={() => navigate({ page: 'album', browseId: al.browseId })}
              >
                <div className="media-card-art">
                  <img src={al.thumbnail} alt="" loading="lazy" />
                </div>
                <div className="media-card-title">{al.title}</div>
                <div className="media-card-sub">{al.year || 'Сингл'}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {artist.relatedArtists.length > 0 && (
        <section className="section-block">
          <h2 className="section-title" style={{ marginBottom: 14 }}>
            Похожие исполнители
          </h2>
          <div className="card-grid">
            {artist.relatedArtists.map((ra) => (
              <div
                key={ra.browseId}
                className="media-card artist"
                role="button"
                tabIndex={0}
                onClick={() => navigate({ page: 'artist', browseId: ra.browseId })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    navigate({ page: 'artist', browseId: ra.browseId });
                  }
                }}
              >
                <div className="media-card-art">
                  <img src={ra.thumbnail} alt="" loading="lazy" />
                </div>
                <div className="media-card-title">{ra.name}</div>
                <div className="media-card-sub">{ra.subscribers || 'Исполнитель'}</div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

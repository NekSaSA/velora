import React, { useEffect, useMemo, useState } from 'react';
import { Play, Search, Shuffle } from 'lucide-react';
import type { AlbumSummary, ArtistSummary, Track } from '../../electron/services/types';
import { TrackList } from '../components/TrackList';
import { ArtistLinks } from '../components/ArtistLinks';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';

export const LibraryTracksView: React.FC<{ mode: 'liked' | 'history' }> = ({ mode }) => {
  const { auth, login, provider, libraryRevision, updateSettings } = useApp();
  const { playTrack } = usePlayer();
  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [sortBy, setSortBy] = useState<'default' | 'title' | 'artist' | 'duration'>('default');

  useEffect(() => {
    if (!auth.signedIn || !window.sonora) {
      setTracks([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const fn =
      mode === 'liked' ? window.sonora.ytm.getLikedSongs() : window.sonora.ytm.getHistory();
    void fn
      .then(setTracks)
      .catch(() => setTracks([]))
      .finally(() => setLoading(false));
  }, [mode, auth.signedIn, libraryRevision, provider]);

  const visibleTracks = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let list = q
      ? tracks.filter(
          (t) =>
            t.title.toLowerCase().includes(q) ||
            t.artists.some((a) => a.name.toLowerCase().includes(q))
        )
      : [...tracks];
    if (sortBy === 'title') list.sort((a, b) => a.title.localeCompare(b.title));
    else if (sortBy === 'artist')
      list.sort((a, b) => (a.artists[0]?.name || '').localeCompare(b.artists[0]?.name || ''));
    else if (sortBy === 'duration') list.sort((a, b) => b.durationSec - a.durationSec);
    return list;
  }, [tracks, filter, sortBy]);

  if (!auth.signedIn) {
    const svcName = provider === 'apple' ? 'Apple Music' : 'YouTube Music';
    const acctName = provider === 'apple' ? 'Apple ID' : 'Google';
    return (
      <div className="empty-state">
        <h3>{mode === 'liked' ? (provider === 'apple' ? 'Песни' : 'Любимые треки') : 'Недавние прослушивания'}</h3>
        <p>Войдите в аккаунт {acctName}, чтобы синхронизировать вашу медиатеку {svcName}</p>
        <button type="button" className="btn-primary" onClick={() => void login()}>
          Войти в {svcName}
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{mode === 'liked' ? 'Любимые треки' : 'Недавние'}</h1>
          <p className="page-subtitle">
            {loading ? 'Загружаем…' : `${tracks.length} треков из вашего аккаунта`}
          </p>
        </div>
      </div>

      <div className="track-toolbar">
        <div className="track-toolbar-left">
          <button
            type="button"
            className="btn-primary"
            disabled={visibleTracks.length === 0}
            onClick={() => {
              void updateSettings({ shuffle: false });
              void playTrack(visibleTracks[0], visibleTracks, 0);
            }}
          >
            <Play size={15} fill="currentColor" />
            <span>Слушать</span>
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={visibleTracks.length === 0}
            onClick={() => {
              void updateSettings({ shuffle: true });
              const i = Math.floor(Math.random() * visibleTracks.length);
              void playTrack(visibleTracks[i], visibleTracks, i);
            }}
          >
            <Shuffle size={15} />
            <span>Перемешать</span>
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <select
            className="eq-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          >
            <option value="default">По умолчанию</option>
            <option value="title">По названию</option>
            <option value="artist">По исполнителю</option>
            <option value="duration">По длительности</option>
          </select>
          <div className="filter-input-wrap">
            <Search size={14} />
            <input
              type="search"
              className="filter-input"
              placeholder="Фильтр"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
        </div>
      </div>

      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {[1, 2, 3, 4, 5, 6].map((k) => (
            <div key={k} className="skeleton" style={{ height: 50 }} />
          ))}
        </div>
      ) : visibleTracks.length === 0 ? (
        <div className="empty-state">
          <p>Треки не найдены</p>
        </div>
      ) : (
        <TrackList tracks={visibleTracks} />
      )}
    </div>
  );
};

export const LibraryGridView: React.FC<{ mode: 'albums' | 'artists' }> = ({ mode }) => {
  const { auth, login, provider, navigate, libraryRevision } = useApp();
  const [albums, setAlbums] = useState<AlbumSummary[]>([]);
  const [artists, setArtists] = useState<ArtistSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    if (!auth.signedIn || !window.sonora) {
      setLoading(false);
      return;
    }
    setLoading(true);
    if (mode === 'albums') {
      void window.sonora.ytm
        .getLibraryAlbums()
        .then(setAlbums)
        .catch(() => setAlbums([]))
        .finally(() => setLoading(false));
    } else {
      void window.sonora.ytm
        .getLibraryArtists()
        .then(setArtists)
        .catch(() => setArtists([]))
        .finally(() => setLoading(false));
    }
  }, [mode, auth.signedIn, libraryRevision, provider]);

  if (!auth.signedIn) {
    const svcName = provider === 'apple' ? 'Apple Music' : 'YouTube Music';
    return (
      <div className="empty-state">
        <h3>{mode === 'albums' ? 'Альбомы' : 'Исполнители'}</h3>
        <p>Войдите в {svcName}, чтобы открыть вашу коллекцию</p>
        <button type="button" className="btn-primary" onClick={() => void login()}>
          Войти
        </button>
      </div>
    );
  }

  const q = filter.trim().toLowerCase();
  const filteredAlbums = q
    ? albums.filter(
        (a) => a.title.toLowerCase().includes(q) || a.artist.toLowerCase().includes(q)
      )
    : albums;
  const filteredArtists = q
    ? artists.filter((a) => a.name.toLowerCase().includes(q))
    : artists;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{mode === 'albums' ? 'Альбомы' : 'Исполнители'}</h1>
          <p className="page-subtitle">Ваша сохранённая коллекция</p>
        </div>
        <div className="filter-input-wrap">
          <Search size={14} />
          <input
            type="search"
            className="filter-input"
            placeholder="Поиск по коллекции"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
      </div>

      {loading ? (
        <div className="card-grid">
          {[1, 2, 3, 4, 5, 6].map((k) => (
            <div key={k} className="skeleton" style={{ aspectRatio: '1/1' }} />
          ))}
        </div>
      ) : mode === 'albums' ? (
        <div className="card-grid">
          {filteredAlbums.map((al) => (
            <div
              key={al.browseId}
              className="media-card"
              onClick={() => navigate({ page: 'album', browseId: al.browseId })}
            >
              <div className="media-card-art">
                <img src={al.thumbnail} alt="" loading="lazy" />
              </div>
              <div className="media-card-title">{al.title}</div>
              <div className="media-card-sub">
                <ArtistLinks
                  artists={al.artist ? [{ name: al.artist, id: al.artistId }] : undefined}
                />
                {al.year ? ` · ${al.year}` : ''}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="card-grid">
          {filteredArtists.map((ar) => (
            <div
              key={ar.browseId}
              className="media-card artist"
              onClick={() => navigate({ page: 'artist', browseId: ar.browseId })}
            >
              <div className="media-card-art">
                <img src={ar.thumbnail} alt="" loading="lazy" />
              </div>
              <div className="media-card-title">{ar.name}</div>
              <div className="media-card-sub">{ar.subscribers || 'Исполнитель'}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

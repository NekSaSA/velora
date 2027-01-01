import React, { useCallback, useEffect, useState } from 'react';
import { Disc3, ListMusic, LogOut, Play, Search, Server, Shuffle } from 'lucide-react';
import type { AlbumSummary, PlaylistSummary, Track } from '../../electron/services/types';
import { ArtistLinks } from '../components/ArtistLinks';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';
import {
  buildSubsonicUrl,
  isSafeHttpUrl,
  parseSubsonicAlbums,
  parseSubsonicPlaylists,
  parseSubsonicSongs,
  type SubsonicConfig,
} from '../providers/subsonicClient';

type NavTab = 'mix' | 'albums' | 'playlists' | 'search';

export const NavidromeView: React.FC = () => {
  const { settings, updateSettings, showToast, t } = useApp();
  const { playTrack, currentTrack, playing } = usePlayer();
  const savedCfg = settings.navidrome;

  const [url, setUrl] = useState(savedCfg?.url || '');
  const [username, setUsername] = useState(savedCfg?.username || '');
  const [password, setPassword] = useState(savedCfg?.password || '');
  const [connecting, setConnecting] = useState(false);

  const [tab, setTab] = useState<NavTab>('mix');
  const [loading, setLoading] = useState(false);
  const [songs, setSongs] = useState<Track[]>([]);
  const [albums, setAlbums] = useState<AlbumSummary[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedHeading, setSelectedHeading] = useState<string | null>(null);

  const fetchSubsonic = useCallback(async (cfg: SubsonicConfig, endpoint: string, params?: Record<string, string | number>) => {
    const fetcher = window.sonora?.navidromeFetch || window.sonora?.httpFetch;
    if (!fetcher) throw new Error('HTTP bridge unavailable');
    const reqUrl = buildSubsonicUrl(cfg, endpoint, params);
    const res = await fetcher(reqUrl, 10000);
    if (!res.ok || !res.body) throw new Error('Request failed');
    const json = JSON.parse(res.body) as { 'subsonic-response'?: { status?: string; error?: { message?: string } } };
    const status = json?.['subsonic-response']?.status;
    if (status !== 'ok') {
      throw new Error(json?.['subsonic-response']?.error?.message || 'Subsonic error');
    }
    return json;
  }, []);

  const loadTab = useCallback(async (activeTab: NavTab, cfg: SubsonicConfig, q?: string) => {
    setLoading(true);
    setSelectedHeading(null);
    try {
      if (activeTab === 'mix') {
        const json = await fetchSubsonic(cfg, 'getRandomSongs.view', { size: 30 });
        setSongs(parseSubsonicSongs(json, cfg));
      } else if (activeTab === 'albums') {
        const json = await fetchSubsonic(cfg, 'getAlbumList2.view', { type: 'newest', size: 30 });
        setAlbums(parseSubsonicAlbums(json, cfg));
      } else if (activeTab === 'playlists') {
        const json = await fetchSubsonic(cfg, 'getPlaylists.view');
        setPlaylists(parseSubsonicPlaylists(json, cfg));
      } else if (activeTab === 'search' && q && q.trim()) {
        const json = await fetchSubsonic(cfg, 'search3.view', { query: q.trim(), songCount: 30, albumCount: 12 });
        setSongs(parseSubsonicSongs(json, cfg));
        setAlbums(parseSubsonicAlbums(json, cfg));
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Navidrome error');
    } finally {
      setLoading(false);
    }
  }, [fetchSubsonic, showToast]);

  useEffect(() => {
    setSelectedHeading(null);
    if (!savedCfg?.url || !savedCfg?.username) return;
    if (tab === 'search') {
      setSongs([]);
      setAlbums([]);
      return;
    }
    void loadTab(tab, savedCfg);
  }, [savedCfg?.url, savedCfg?.username, tab, loadTab]);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = url.trim().replace(/\/+$/, '');
    if (!cleanUrl || !username.trim()) {
      showToast('Enter server URL and username');
      return;
    }
    if (!isSafeHttpUrl(cleanUrl)) {
      showToast('Server URL must start with https:// or http://');
      return;
    }
    if (cleanUrl.toLowerCase().startsWith('http://')) {
      showToast('Warning: HTTP sends credentials without TLS encryption');
    }
    setConnecting(true);
    const cfg: SubsonicConfig = { url: cleanUrl, username: username.trim(), password };
    try {
      await fetchSubsonic(cfg, 'ping.view');
      await updateSettings({ navidrome: cfg });
      showToast('Connected to Navidrome');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Connection failed');
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    await updateSettings({ navidrome: undefined });
    setSongs([]);
    setAlbums([]);
    setPlaylists([]);
    showToast('Disconnected from Navidrome');
  };

  const openAlbum = async (alb: AlbumSummary) => {
    if (!savedCfg) return;
    setLoading(true);
    try {
      const id = alb.browseId.replace(/^nav:/, '');
      const json = await fetchSubsonic(savedCfg, 'getAlbum.view', { id });
      setSongs(parseSubsonicSongs(json, savedCfg));
      setSelectedHeading(alb.title);
    } catch {
      showToast('Failed to load album');
    } finally {
      setLoading(false);
    }
  };

  const openPlaylist = async (pl: PlaylistSummary) => {
    if (!savedCfg) return;
    setLoading(true);
    try {
      const json = await fetchSubsonic(savedCfg, 'getPlaylist.view', { id: pl.playlistId });
      setSongs(parseSubsonicSongs(json, savedCfg));
      setSelectedHeading(pl.title);
    } catch {
      showToast('Failed to load playlist');
    } finally {
      setLoading(false);
    }
  };

  if (!savedCfg?.url) {
    return (
      <div className="source-view">
        <div className="page-header">
          <div>
            <h1 className="page-title">{t('navidrome.title')}</h1>
            <p className="page-subtitle">{t('navidrome.subtitle')}</p>
          </div>
        </div>
        <form className="navidrome-form" onSubmit={(e) => void handleConnect(e)}>
          <div className="navidrome-form-icon">
            <Server size={28} />
          </div>
          <label className="form-field">
            <span>Server URL</span>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://music.example.com"
              required
            />
          </label>
          <label className="form-field">
            <span>Username</span>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="username"
              required
            />
          </label>
          <label className="form-field">
            <span>Password</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="password"
            />
          </label>
          <button type="submit" className="btn-primary" disabled={connecting}>
            {connecting ? 'Connecting…' : t('navidrome.connect')}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="source-view">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('navidrome.title')}</h1>
          <p className="page-subtitle">{savedCfg.url}</p>
        </div>
        <button type="button" className="btn-ghost" onClick={() => void handleDisconnect()}>
          <LogOut size={15} />
          <span>{t('navidrome.disconnect')}</span>
        </button>
      </div>

      <div className="yt-hub-tabs">
        {(['mix', 'albums', 'playlists', 'search'] as NavTab[]).map((k) => (
          <button
            key={k}
            type="button"
            className={`yt-tab-btn ${tab === k ? 'active' : ''}`}
            onClick={() => setTab(k)}
          >
            {k === 'mix' ? 'Random Mix' : k === 'albums' ? 'Albums' : k === 'playlists' ? 'Playlists' : 'Search'}
          </button>
        ))}
      </div>

      {tab === 'search' && (
        <form
          className="source-toolbar"
          onSubmit={(e) => {
            e.preventDefault();
            void loadTab('search', savedCfg, searchQuery);
          }}
        >
          <div className="source-search">
            <Search size={15} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search tracks and albums on your server…"
            />
          </div>
          <button type="submit" className="btn-primary">Search</button>
        </form>
      )}

      {selectedHeading && (
        <div className="source-toolbar">
          <button type="button" className="btn-ghost" onClick={() => setSelectedHeading(null)}>
            ← Back
          </button>
          <span className="section-title">{selectedHeading}</span>
          <button type="button" className="btn-ghost" onClick={() => songs[0] && void playTrack(songs[0], songs, 0)}>
            <Play size={14} />
            <span>Play</span>
          </button>
        </div>
      )}

      {loading ? (
        <div className="empty-state"><p>Loading from server…</p></div>
      ) : (tab === 'albums' && !selectedHeading) ? (
        albums.length === 0 ? (
          <div className="empty-state"><p>No albums found on server.</p></div>
        ) : (
        <div className="grid-cards">
          {albums.map((alb) => (
            <div
              key={alb.browseId}
              role="button"
              tabIndex={0}
              className="card"
              onClick={() => void openAlbum(alb)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  void openAlbum(alb);
                }
              }}
            >
              <div className="card-art">
                {alb.thumbnail ? <img src={alb.thumbnail} alt={alb.title} /> : <Disc3 size={28} opacity={0.4} />}
              </div>
              <div className="card-title">{alb.title}</div>
              <div className="card-sub">
                <ArtistLinks
                  artists={alb.artist ? [{ name: alb.artist, id: alb.artistId }] : undefined}
                />
                {alb.year ? ` · ${alb.year}` : ''}
              </div>
            </div>
          ))}
        </div>
        )
      ) : (tab === 'playlists' && !selectedHeading) ? (
        playlists.length === 0 ? (
          <div className="empty-state"><p>No playlists found on server.</p></div>
        ) : (
        <div className="grid-cards">
          {playlists.map((pl) => (
            <button key={pl.browseId} type="button" className="card" onClick={() => void openPlaylist(pl)}>
              <div className="card-art">
                {pl.thumbnail ? <img src={pl.thumbnail} alt={pl.title} /> : <ListMusic size={28} opacity={0.4} />}
              </div>
              <div className="card-title">{pl.title}</div>
              <div className="card-sub">{pl.subtitle || 'Playlist'}</div>
            </button>
          ))}
        </div>
        )
      ) : songs.length === 0 ? (
        <div className="empty-state">
          <p>{tab === 'search' ? 'Search your Navidrome library above.' : 'No tracks found.'}</p>
        </div>
      ) : (
        <>
          {songs.length > 0 && !selectedHeading && (
            <div className="source-toolbar" style={{ marginTop: 8 }}>
              <button type="button" className="btn-ghost" onClick={() => void playTrack(songs[0], songs, 0)}>
                <Play size={14} />
                <span>Play All</span>
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  const sh = [...songs].sort(() => Math.random() - 0.5);
                  void playTrack(sh[0], sh, 0);
                }}
              >
                <Shuffle size={14} />
                <span>Shuffle</span>
              </button>
            </div>
          )}
          <div className="local-track-table">
            <div className="local-track-head">
              <span>#</span>
              <span>Title</span>
              <span>Artist</span>
              <span>Album</span>
              <span>Time</span>
            </div>
            {songs.map((tr, idx) => {
              const isCur = currentTrack?.videoId === tr.videoId;
              return (
                <div
                  key={tr.videoId}
                  role="button"
                  tabIndex={0}
                  className={`local-track-row ${isCur ? 'active' : ''}`}
                  onClick={() => void playTrack(tr, songs, idx)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      void playTrack(tr, songs, idx);
                    }
                  }}
                >
                  <span className="local-col-num">{isCur && playing ? '▶' : idx + 1}</span>
                  <span className="local-col-title">{tr.title}</span>
                  <span className="local-col-muted">
                    <ArtistLinks artists={tr.artists} />
                  </span>
                  <span className="local-col-muted">{tr.album?.name || '—'}</span>
                  <span className="local-col-fmt">{tr.durationText}</span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};

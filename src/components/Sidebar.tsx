import {
  BarChart3,
  Clock,
  Compass,
  Disc3,
  Flame,
  FolderOpen,
  Globe,
  Heart,
  Home,
  ListMusic,
  Mic2,
  Moon,
  Plus,
  Radio,
  Search,
  Server,
  Settings,
  Sparkles,
  Tv,
  User,
} from 'lucide-react';
import React, { useState } from 'react';
import { useApp } from '../context/AppContext';

export const Sidebar: React.FC = () => {
  const {
    route,
    navigate,
    auth,
    login,
    provider,
    playlists,
    setShowNewPlaylistModal,
    setShowSettingsModal,
    setShowCommandPalette,
    showToast,
    t,
  } = useApp();

  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  const isActive = (page: string, extra?: string) => {
    if (route.page !== page) return false;
    if (extra && route.page === 'playlist') return route.id === extra;
    if (extra && route.page === 'smart') return route.id === extra;
    return true;
  };

  const handleTrackDrop = async (e: React.DragEvent, playlistId: string, title: string) => {
    e.preventDefault();
    setDropTargetId(null);
    const raw = e.dataTransfer.getData('application/sonora-track');
    if (!raw || !window.sonora) return;
    try {
      const track = JSON.parse(raw) as { videoId: string; title: string };
      await window.sonora.ytm.addTrackToPlaylist(playlistId, track.videoId);
      showToast(`Added "${track.title}" to "${title}"`);
    } catch {
      showToast('Failed to add track to playlist');
    }
  };

  return (
    <aside className="sidebar" aria-label="Navigation">
      <div className="sidebar-drag">
        <div className="brand-mark">
          <span className="brand-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 256 256" fill="none" aria-hidden="true">
              <g fill="#FFFFFF" transform="translate(9 -3)">
                <path d="M90 83.2c0-5.4 3.8-10.1 9.1-11.2l82.6-17.8c5.6-1.2 10.3 3.1 10.3 8.8v103h-18V87.5L108 101.7V186H90V83.2z" />
                <ellipse cx="77" cy="186" rx="31.5" ry="23.5" transform="rotate(-14 77 186)" />
                <ellipse cx="161" cy="166" rx="31.5" ry="23.5" transform="rotate(-14 161 166)" />
              </g>
            </svg>
          </span>
          <span>Velora</span>
        </div>
      </div>

      <div className="sidebar-search-row">
        <button
          type="button"
          className={`sidebar-search-btn ${isActive('search') ? 'active' : ''}`}
          onClick={() => navigate({ page: 'search' })}
        >
          <Search size={15} />
          <span>{t('nav.search')}</span>
        </button>
        <button
          type="button"
          className="sidebar-cmd-btn"
          title={t('nav.commandPalette')}
          aria-label={t('nav.commandPalette')}
          onClick={() => setShowCommandPalette(true)}
        >
          Ctrl+K
        </button>
      </div>

      <div className="sidebar-scroll">
        <nav className="nav-group" aria-label={t('nav.main')}>
          <button
            type="button"
            className={`nav-item ${isActive('home') ? 'active' : ''}`}
            onClick={() => navigate({ page: 'home' })}
          >
            <Home size={18} />
            <span>{t('nav.home')}</span>
          </button>
          <button
            type="button"
            className={`nav-item ${isActive('explore') ? 'active' : ''}`}
            onClick={() => navigate({ page: 'explore' })}
          >
            <Compass size={18} />
            <span>{t('nav.explore')}</span>
          </button>
          <button
            type="button"
            className={`nav-item ${isActive('radio') ? 'active' : ''}`}
            onClick={() => navigate({ page: 'radio' })}
          >
            <Radio size={18} />
            <span>{t('nav.radio')}</span>
          </button>
          {window.sonora?.runtime === 'webview2' && (
            <button
              type="button"
              className={`nav-item ${
                route.page === 'youtube' ||
                route.page === 'yt-watch' ||
                route.page === 'yt-channel' ||
                route.page === 'yt-playlist'
                  ? 'active'
                  : ''
              }`}
              onClick={() => navigate({ page: 'youtube', tab: 'home' })}
            >
              <Tv size={18} />
              <span>{t('nav.youtube')}</span>
            </button>
          )}
        </nav>

        <nav className="nav-group" aria-label={t('nav.sources')}>
          <div className="nav-group-header">
            <span>{t('nav.sources')}</span>
          </div>
          <button
            type="button"
            className={`nav-item ${isActive('local') ? 'active' : ''}`}
            onClick={() => navigate({ page: 'local' })}
          >
            <FolderOpen size={17} />
            <span>{t('nav.local')}</span>
          </button>
          <button
            type="button"
            className={`nav-item ${isActive('navidrome') ? 'active' : ''}`}
            onClick={() => navigate({ page: 'navidrome' })}
          >
            <Server size={17} />
            <span>{t('nav.navidrome')}</span>
          </button>
          {window.sonora?.runtime === 'webview2' && (
            <button
              type="button"
              className={`nav-item ${isActive('web') ? 'active' : ''}`}
              onClick={() => navigate({ page: 'web', service: 'spotify' })}
            >
              <Globe size={17} />
              <span>{t('nav.webPlayers')}</span>
            </button>
          )}
        </nav>

        <nav className="nav-group" aria-label={t('nav.library')}>
          <div className="nav-group-header">
            <span>{t('nav.library')}</span>
          </div>
          <button
            type="button"
            className={`nav-item ${isActive('history') ? 'active' : ''}`}
            onClick={() => navigate({ page: 'history' })}
          >
            <Clock size={17} />
            <span>{t('nav.recent')}</span>
          </button>
          <button
            type="button"
            className={`nav-item ${isActive('liked') ? 'active' : ''}`}
            onClick={() => navigate({ page: 'liked' })}
          >
            <Heart size={17} />
            <span>{provider === 'apple' ? t('nav.songs') : t('nav.liked')}</span>
          </button>
          <button
            type="button"
            className={`nav-item ${isActive('albums') ? 'active' : ''}`}
            onClick={() => navigate({ page: 'albums' })}
          >
            <Disc3 size={17} />
            <span>{t('nav.albums')}</span>
          </button>
          <button
            type="button"
            className={`nav-item ${isActive('artists') ? 'active' : ''}`}
            onClick={() => navigate({ page: 'artists' })}
          >
            <Mic2 size={17} />
            <span>{t('nav.artists')}</span>
          </button>
          <button
            type="button"
            className={`nav-item ${isActive('stats') ? 'active' : ''}`}
            onClick={() => navigate({ page: 'stats' })}
          >
            <BarChart3 size={17} />
            <span>{t('nav.stats')}</span>
          </button>
        </nav>

        <nav className="nav-group" aria-label={t('nav.mixes')}>
          <div className="nav-group-header">
            <span>{t('nav.mixes')}</span>
          </div>
          <button
            type="button"
            className={`nav-item ${isActive('smart', 'top') ? 'active' : ''}`}
            onClick={() => navigate({ page: 'smart', id: 'top' })}
          >
            <Flame size={17} />
            <span>{t('nav.smartTop')}</span>
          </button>
          <button
            type="button"
            className={`nav-item ${isActive('smart', 'night') ? 'active' : ''}`}
            onClick={() => navigate({ page: 'smart', id: 'night' })}
          >
            <Moon size={17} />
            <span>{t('nav.smartNight')}</span>
          </button>
          <button
            type="button"
            className={`nav-item ${isActive('smart', 'recent') ? 'active' : ''}`}
            onClick={() => navigate({ page: 'smart', id: 'recent' })}
          >
            <Sparkles size={17} />
            <span>{t('nav.smartRecent')}</span>
          </button>
        </nav>

        <nav className="nav-group" aria-label={t('nav.playlists')}>
          <div className="nav-group-header">
            <span>{t('nav.playlists')}</span>
            <button
              type="button"
              className="nav-group-action"
              title={t('nav.createPlaylist')}
              aria-label={t('nav.createPlaylist')}
              onClick={() => setShowNewPlaylistModal(true)}
            >
              <Plus size={15} />
            </button>
          </div>
          {playlists.length === 0 ? (
            <button
              type="button"
              className="nav-item"
              onClick={() => (auth.signedIn ? setShowNewPlaylistModal(true) : void login())}
            >
              <ListMusic size={17} />
              <span>{auth.signedIn ? t('nav.createPlaylist') : t('nav.signInPrompt')}</span>
            </button>
          ) : (
            playlists.map((pl) => (
              <button
                key={pl.browseId}
                type="button"
                className={`nav-item ${isActive('playlist', pl.browseId) ? 'active' : ''} ${
                  dropTargetId === pl.playlistId ? 'drop-target' : ''
                }`}
                onClick={() => navigate({ page: 'playlist', id: pl.browseId })}
                onDragOver={(e) => {
                  if (!pl.isEditable) return;
                  if (e.dataTransfer.types.includes('application/sonora-track')) {
                    e.preventDefault();
                    setDropTargetId(pl.playlistId);
                  }
                }}
                onDragLeave={() => {
                  if (dropTargetId === pl.playlistId) setDropTargetId(null);
                }}
                onDrop={(e) => {
                  if (pl.isEditable) void handleTrackDrop(e, pl.playlistId, pl.title);
                }}
                title={pl.title}
              >
                {pl.thumbnail ? (
                  <img src={pl.thumbnail} alt="" className="playlist-thumb-mini" />
                ) : (
                  <ListMusic size={16} />
                )}
                <span>{pl.title}</span>
              </button>
            ))
          )}
        </nav>
      </div>

      <div className="sidebar-footer">
        <button
          type="button"
          className="account-btn"
          onClick={() => (auth.signedIn ? setShowSettingsModal(true) : void login())}
          title={
            auth.signedIn
              ? auth.accountEmail || auth.accountName
              : provider === 'apple'
                ? t('home.signInApple')
                : t('home.signInYtm')
          }
        >
          {auth.avatarUrl ? (
            <img src={auth.avatarUrl} alt="" className="account-avatar" />
          ) : (
            <span className="account-avatar" aria-hidden="true">
              <User size={14} />
            </span>
          )}
          <span className="account-meta">
            <span className="account-name">
              {auth.signedIn
                ? auth.accountName || (provider === 'apple' ? 'Apple Music' : 'Google Account')
                : provider === 'apple'
                  ? 'Apple Music'
                  : 'YouTube Music'}
            </span>
            <span className="account-sub">
              {auth.signedIn
                ? provider === 'apple'
                  ? 'Connected · DRM'
                  : 'Connected'
                : t('nav.signInPrompt')}
            </span>
          </span>
        </button>

        <button
          type="button"
          className="icon-btn"
          title={t('nav.settings')}
          aria-label={t('nav.settings')}
          onClick={() => setShowSettingsModal(true)}
        >
          <Settings size={17} />
        </button>
      </div>
    </aside>
  );
};

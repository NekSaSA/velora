import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Clock,
  Compass,
  Disc3,
  FolderOpen,
  Globe,
  Heart,
  Home,
  Mic2,
  Palette,
  Pause,
  PictureInPicture2,
  Play,
  Radio,
  Search,
  Server,
  Settings,
  SkipForward,
  SlidersHorizontal,
  SunMoon,
  Tv,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';

interface PaletteItem {
  id: string;
  label: string;
  group: string;
  icon: React.ReactNode;
  keywords?: string;
  run: () => void;
}

export const CommandPalette: React.FC = () => {
  const {
    showCommandPalette,
    setShowCommandPalette,
    navigate,
    settings,
    updateSettings,
    provider,
    switchProvider,
    setShowEqModal,
    setShowAppearanceModal,
    setShowSettingsModal,
    t,
  } = useApp();
  const { playing, togglePlay, next, toggleMiniPlayer } = usePlayer();

  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (showCommandPalette) {
      prevFocusRef.current = document.activeElement as HTMLElement | null;
      setQuery('');
      setActiveIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    } else if (prevFocusRef.current) {
      try { prevFocusRef.current.focus(); } catch { }
      prevFocusRef.current = null;
    }
  }, [showCommandPalette]);

  useEffect(() => {
    if (!showCommandPalette) return;
    itemRefs.current[activeIdx]?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx, showCommandPalette]);

  const close = () => setShowCommandPalette(false);

  const baseItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [
      { id: 'nav-home', label: t('nav.home'), group: t('nav.main'), icon: <Home size={16} />, keywords: 'home listen', run: () => navigate({ page: 'home' }) },
      { id: 'nav-explore', label: t('nav.explore'), group: t('nav.main'), icon: <Compass size={16} />, keywords: 'explore browse', run: () => navigate({ page: 'explore' }) },
      { id: 'nav-radio', label: t('nav.radio'), group: t('nav.main'), icon: <Radio size={16} />, keywords: 'radio live stream', run: () => navigate({ page: 'radio' }) },
      { id: 'nav-local', label: t('nav.local'), group: t('nav.sources'), icon: <FolderOpen size={16} />, keywords: 'local flac mp3 wav folder', run: () => navigate({ page: 'local' }) },
      { id: 'nav-navidrome', label: t('nav.navidrome'), group: t('nav.sources'), icon: <Server size={16} />, keywords: 'navidrome subsonic self-hosted', run: () => navigate({ page: 'navidrome' }) },
      { id: 'nav-liked', label: t('nav.liked'), group: t('nav.library'), icon: <Heart size={16} />, keywords: 'liked favorites songs', run: () => navigate({ page: 'liked' }) },
      { id: 'nav-history', label: t('nav.recent'), group: t('nav.library'), icon: <Clock size={16} />, keywords: 'history recent', run: () => navigate({ page: 'history' }) },
      { id: 'nav-albums', label: t('nav.albums'), group: t('nav.library'), icon: <Disc3 size={16} />, keywords: 'albums', run: () => navigate({ page: 'albums' }) },
      { id: 'nav-artists', label: t('nav.artists'), group: t('nav.library'), icon: <Mic2 size={16} />, keywords: 'artists', run: () => navigate({ page: 'artists' }) },
      { id: 'nav-stats', label: t('nav.stats'), group: t('nav.library'), icon: <BarChart3 size={16} />, keywords: 'stats wrapped', run: () => navigate({ page: 'stats' }) },
      { id: 'act-play', label: playing ? t('player.pause') : t('player.play'), group: 'Playback', icon: playing ? <Pause size={16} /> : <Play size={16} />, keywords: 'play pause toggle', run: () => togglePlay() },
      { id: 'act-next', label: t('player.next'), group: 'Playback', icon: <SkipForward size={16} />, keywords: 'next skip', run: () => next() },
      { id: 'act-mini', label: t('player.miniPlayer'), group: 'Playback', icon: <PictureInPicture2 size={16} />, keywords: 'mini player pip', run: () => toggleMiniPlayer() },
      { id: 'act-eq', label: t('player.eq'), group: 'Controls', icon: <SlidersHorizontal size={16} />, keywords: 'eq equalizer audio', run: () => setShowEqModal(true) },
      { id: 'act-appearance', label: t('appearance.title'), group: 'Controls', icon: <Palette size={16} />, keywords: 'appearance skin theme', run: () => setShowAppearanceModal(true) },
      { id: 'act-settings', label: t('settings.title'), group: 'Controls', icon: <Settings size={16} />, keywords: 'settings language preferences', run: () => setShowSettingsModal(true) },
      {
        id: 'act-theme',
        label: settings.theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme',
        group: 'Controls',
        icon: <SunMoon size={16} />,
        keywords: 'theme dark light oled',
        run: () => void updateSettings({
          theme: settings.theme === 'dark' ? 'light' : 'dark',
          custom: { ...settings.custom, surfaceTheme: settings.theme === 'dark' ? 'light' : 'dark' },
        }),
      },
      {
        id: 'act-provider',
        label: provider === 'apple' ? 'Switch to YouTube Music' : 'Switch to Apple Music',
        group: 'Controls',
        icon: <Globe size={16} />,
        keywords: 'provider apple youtube music switch',
        run: () => void switchProvider(provider === 'apple' ? 'ytm' : 'apple'),
      },
    ];

    if (window.sonora?.runtime === 'webview2') {
      items.splice(3, 0, {
        id: 'nav-youtube',
        label: t('nav.youtube'),
        group: t('nav.main'),
        icon: <Tv size={16} />,
        keywords: 'youtube video sponsorblock',
        run: () => navigate({ page: 'youtube', tab: 'home' }),
      });
      items.splice(6, 0, {
        id: 'nav-web-spotify',
        label: 'Spotify Web Player',
        group: t('nav.sources'),
        icon: <Globe size={16} />,
        keywords: 'spotify web player drm',
        run: () => navigate({ page: 'web', service: 'spotify' }),
      });
      items.splice(7, 0, {
        id: 'nav-web-deezer',
        label: 'Deezer Web Player',
        group: t('nav.sources'),
        icon: <Globe size={16} />,
        keywords: 'deezer web player drm',
        run: () => navigate({ page: 'web', service: 'deezer' }),
      });
    }

    return items;
  }, [
    t,
    navigate,
    playing,
    togglePlay,
    next,
    toggleMiniPlayer,
    setShowEqModal,
    setShowAppearanceModal,
    setShowSettingsModal,
    settings,
    updateSettings,
    provider,
    switchProvider,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return baseItems;
    const matches = baseItems.filter(
      (it) =>
        it.label.toLowerCase().includes(q) ||
        it.group.toLowerCase().includes(q) ||
        (it.keywords || '').toLowerCase().includes(q)
    );
    const searchMusic: PaletteItem = {
      id: 'search-music',
      label: `Search Music for "${query.trim()}"`,
      group: t('nav.search'),
      icon: <Search size={16} />,
      run: () => navigate({ page: 'search', query: query.trim() }),
    };
    const extras: PaletteItem[] = [searchMusic];
    if (window.sonora?.runtime === 'webview2') {
      extras.push({
        id: 'search-yt',
        label: `Search YouTube for "${query.trim()}"`,
        group: t('nav.search'),
        icon: <Tv size={16} />,
        run: () => navigate({ page: 'youtube', tab: 'home', query: query.trim() }),
      });
    }
    return [...matches, ...extras];
  }, [baseItems, query, navigate, t]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    if (!showCommandPalette) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && filtered[activeIdx]) {
        e.preventDefault();
        const item = filtered[activeIdx];
        close();
        item.run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showCommandPalette, filtered, activeIdx]);

  if (!showCommandPalette) return null;

  return (
    <div className="modal-backdrop cmd-backdrop" onClick={close}>
      <div
        className="cmd-palette"
        role="dialog"
        aria-modal="true"
        aria-label={t('nav.commandPalette')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cmd-input-row">
          <Search size={18} className="cmd-search-icon" />
          <input
            ref={inputRef}
            type="text"
            className="cmd-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('cmd.placeholder')}
          />
          <button type="button" className="icon-btn" onClick={close} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="cmd-list">
          {filtered.length === 0 ? (
            <div className="cmd-empty">{t('cmd.noResults')}</div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                ref={(el) => { itemRefs.current[idx] = el; }}
                type="button"
                className={`cmd-item ${idx === activeIdx ? 'active' : ''}`}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  close();
                  item.run();
                }}
              >
                <span className="cmd-item-icon">{item.icon}</span>
                <span className="cmd-item-label">{item.label}</span>
                <span className="cmd-item-group">{item.group}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

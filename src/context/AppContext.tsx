import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type {
  AppleStorefront,
  AppSettings,
  AuthState,
  CustomizationSettings,
  MusicProvider,
  PlaylistSummary,
  ProviderCapabilities,
  Track,
} from '../../electron/services/types';
import {
  APPLE_CAPABILITIES,
  DEFAULT_CUSTOM,
  DEFAULT_SETTINGS,
  YTM_CAPABILITIES,
} from '../../electron/services/types';
import { t as translate, type AppLanguage, type I18nKey } from '../i18n';
import { APP_VERSION, compareSemver, GITHUB_REPO } from '../utils/updater';

const FONT_STACKS: Record<CustomizationSettings['fontPreset'], string> = {
  system:
    '"Segoe UI Variable Display", "Segoe UI Variable Text", -apple-system, BlinkMacSystemFont, "Helvetica Neue", system-ui, sans-serif',
  geometric:
    '"Century Gothic", "Avenir Next", "Montserrat", "Segoe UI Variable Display", system-ui, sans-serif',
  editorial:
    '"Georgia", "Cambria", "Times New Roman", serif',
};

function lightenHex(hex: string, amount = 0.14): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const mix = (c: number) => Math.round(Math.min(255, c + (255 - c) * amount));
  const toH = (c: number) => c.toString(16).padStart(2, '0');
  return `#${toH(mix(r))}${toH(mix(g))}${toH(mix(b))}`;
}

function getOnAccentColor(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '#FFFFFF';
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const r = toLinear(parseInt(clean.slice(0, 2), 16));
  const g = toLinear(parseInt(clean.slice(2, 4), 16));
  const b = toLinear(parseInt(clean.slice(4, 6), 16));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.42 ? '#111114' : '#FFFFFF';
}

export type Route =
  | { page: 'home' }
  | { page: 'explore' }
  | { page: 'radio' }
  | { page: 'local' }
  | { page: 'navidrome' }
  | { page: 'web'; service?: 'spotify' | 'deezer' }
  | { page: 'youtube'; tab?: 'home' | 'subscriptions' | 'history' | 'watchLater' | 'playlists'; query?: string }
  | { page: 'yt-watch'; videoId: string }
  | { page: 'yt-channel'; browseId: string }
  | { page: 'yt-playlist'; id: string; title?: string }
  | { page: 'search'; query?: string }
  | { page: 'liked' }
  | { page: 'history' }
  | { page: 'albums' }
  | { page: 'artists' }
  | { page: 'stats' }
  | { page: 'smart'; id: 'top' | 'night' | 'recent' }
  | { page: 'album'; browseId: string }
  | { page: 'playlist'; id: string }
  | { page: 'artist'; browseId: string };

export interface ContextMenuState {
  x: number;
  y: number;
  track: Track;
  playlistId?: string;
  onRemoved?: () => void;
}

interface ToastItem {
  id: number;
  message: string;
}

const IGNORED_ARTIST_NAMES = new Set([
  '',
  '—',
  'unknown artist',
  'неизвестный исполнитель',
  'исполнитель',
  'artist',
  'velora',
  'sonora',
]);

interface AppContextValue {
  route: Route;
  navigate: (next: Route) => void;
  openArtist: (name: string, id?: string) => void;
  goBack: () => void;
  canGoBack: boolean;
  auth: AuthState;
  login: () => Promise<void>;
  signOut: () => Promise<void>;
  settings: AppSettings;
  updateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  updateCustom: (partial: Partial<CustomizationSettings>) => Promise<void>;
  effectivePlayerPos: 'top' | 'bottom' | 'floating';
  playlists: PlaylistSummary[];
  refreshPlaylists: () => Promise<void>;
  likedIds: Set<string>;
  markLiked: (videoId: string, liked: boolean) => void;
  showEqModal: boolean;
  setShowEqModal: (v: boolean) => void;
  showSettingsModal: boolean;
  setShowSettingsModal: (v: boolean) => void;
  showAppearanceModal: boolean;
  setShowAppearanceModal: (v: boolean) => void;
  showNewPlaylistModal: boolean;
  setShowNewPlaylistModal: (v: boolean) => void;
  showLoginModal: boolean;
  setShowLoginModal: (v: boolean) => void;
  showMobileModal: boolean;
  setShowMobileModal: (v: boolean) => void;
  showCommandPalette: boolean;
  setShowCommandPalette: (v: boolean) => void;
  lang: AppLanguage;
  t: (key: I18nKey, vars?: Record<string, string | number>) => string;
  setLanguage: (lang: AppLanguage) => Promise<void>;
  updateCheck: {
    checking: boolean;
    checked: boolean;
    latestVersion: string;
    releaseUrl: string;
    checkForUpdates: () => Promise<void>;
  };
  addToPlaylistTrack: Track | null;
  setAddToPlaylistTrack: (t: Track | null) => void;
  contextMenu: ContextMenuState | null;
  openContextMenu: (e: React.MouseEvent, track: Track, opts?: { playlistId?: string; onRemoved?: () => void }) => void;
  closeContextMenu: () => void;
  toasts: ToastItem[];
  showToast: (msg: string) => void;
  libraryRevision: number;
  bumpLibraryRevision: () => void;
  provider: MusicProvider;
  capabilities: ProviderCapabilities;
  switchProvider: (p: MusicProvider) => Promise<void>;
  setAppleStorefront: (sf: AppleStorefront) => Promise<void>;
  settingsLoaded: boolean;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [routeStack, setRouteStack] = useState<Route[]>([{ page: 'home' }]);
  const [auth, setAuth] = useState<AuthState>({ signedIn: false });
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [showEqModal, setShowEqModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showAppearanceModal, setShowAppearanceModal] = useState(false);
  const [showNewPlaylistModal, setShowNewPlaylistModal] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showMobileModal, setShowMobileModal] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateChecked, setUpdateChecked] = useState(false);
  const [latestVersion, setLatestVersion] = useState('');
  const [releaseUrl, setReleaseUrl] = useState(`https://github.com/${GITHUB_REPO}/releases/latest`);
  const [addToPlaylistTrack, setAddToPlaylistTrack] = useState<Track | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  const route = routeStack[routeStack.length - 1];

  const showToast = useCallback((message: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-2), { id, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 2800);
  }, []);

  const navigate = useCallback((next: Route) => {
    setRouteStack((prev) => [...prev.slice(-24), next]);
  }, []);

  const openArtist = useCallback(
    (name: string, id?: string) => {
      const cleanId = (id || '').trim();
      const cleanName = (name || '').trim();
      if (cleanId && !cleanId.startsWith('nav:')) {
        navigate({ page: 'artist', browseId: cleanId });
        return;
      }
      if (IGNORED_ARTIST_NAMES.has(cleanName.toLowerCase())) return;
      navigate({ page: 'artist', browseId: `lookup:${cleanName}` });
    },
    [navigate]
  );

  const goBack = useCallback(() => {
    setRouteStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
  }, []);

  const refreshPlaylists = useCallback(async () => {
    if (!window.sonora) return;
    try {
      const list = await window.sonora.ytm.getLibraryPlaylists();
      setPlaylists(list);
    } catch {
      // ignore if signed out
    }
  }, []);

  const refreshLikedIds = useCallback(async () => {
    if (!window.sonora) return;
    try {
      const tracks = await window.sonora.ytm.getLikedSongs();
      setLikedIds(new Set(tracks.map((t) => t.videoId)));
    } catch {
      // ignore
    }
  }, []);

  const bumpLibraryRevision = useCallback(() => {
    setLibraryRevision((r) => r + 1);
  }, []);

  const customRef = React.useRef<CustomizationSettings>(DEFAULT_CUSTOM);
  const custom = settings.custom ?? DEFAULT_CUSTOM;
  customRef.current = custom;
  const effectivePlayerPos: 'top' | 'bottom' | 'floating' =
    custom.playerPosition === 'auto'
      ? custom.skin === 'spotify'
        ? 'bottom'
        : 'top'
      : custom.playerPosition;

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', custom.surfaceTheme || settings.theme);
    root.setAttribute('data-skin', custom.skin || 'apple');
    root.setAttribute('data-density', custom.density || 'comfortable');
    root.setAttribute('data-player-pos', effectivePlayerPos);
    root.setAttribute('data-has-wallpaper', custom.wallpaperDataUrl ? 'true' : 'false');
    root.style.setProperty('--crimson', custom.accentColor || '#FA243C');
    root.style.setProperty('--crimson-hover', lightenHex(custom.accentColor || '#FA243C', 0.14));
    root.style.setProperty('--on-accent', getOnAccentColor(custom.accentColor || '#FA243C'));
    root.style.setProperty('--radius-sm', `${Math.max(4, custom.radiusPx - 2)}px`);
    root.style.setProperty('--radius-md', `${custom.radiusPx}px`);
    root.style.setProperty('--radius-lg', `${custom.radiusPx + 2}px`);
    root.style.setProperty('--sidebar-w', `${custom.sidebarWidth || 248}px`);
    root.style.setProperty('--font-sans', FONT_STACKS[custom.fontPreset] || FONT_STACKS.system);
    const stroke = custom.iconStyle === 'thin' ? '1.45' : custom.iconStyle === 'bold' ? '2.5' : '2';
    root.style.setProperty('--icon-stroke', stroke);
  }, [custom, settings.theme, effectivePlayerPos]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName;
        if (!showCommandPalette && (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable)) {
          return;
        }
        if (!showCommandPalette && (showEqModal || showSettingsModal || showAppearanceModal || showNewPlaylistModal || showLoginModal || showMobileModal)) {
          return;
        }
        e.preventDefault();
        setShowCommandPalette((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showCommandPalette, showEqModal, showSettingsModal, showAppearanceModal, showNewPlaylistModal, showLoginModal, showMobileModal]);

  useEffect(() => {
    document.documentElement.setAttribute('data-material', settings.windowMaterial || 'none');
  }, [settings.windowMaterial]);

  useEffect(() => {
    if (!window.sonora) return;
    const offPower = window.sonora.window.onPowerSave((active) => {
      document.body.classList.toggle('power-save', active);
    });
    const offExpired = window.sonora.auth.onExpired(() => {
      showToast('Сессия Google устарела — обновите вход в настройках');
    });
    return () => {
      offPower();
      offExpired();
    };
  }, [showToast]);

  const prevSignedInRef = React.useRef<boolean | null>(null);
  const switchingProviderRef = React.useRef(false);

  useEffect(() => {
    if (!window.sonora) {
      setSettingsLoaded(true);
      return;
    }
    void window.sonora.settings
      .get()
      .then((s) => {
        setSettings(s);
        document.documentElement.setAttribute('data-theme', s.theme);
        setSettingsLoaded(true);
      })
      .catch(() => {
        setSettingsLoaded(true);
      });
    void window.sonora.auth
      .getState()
      .then((st) => {
        prevSignedInRef.current = st.signedIn;
        setAuth(st);
        if (st.signedIn) {
          void refreshPlaylists();
          void refreshLikedIds();
        }
      })
      .catch(() => {});
    const off = window.sonora.auth.onChanged((st) => {
      const prevSigned = prevSignedInRef.current;
      prevSignedInRef.current = st.signedIn;
      const isSwitch = switchingProviderRef.current;
      setAuth(st);
      bumpLibraryRevision();
      if (st.signedIn) {
        if (!isSwitch && prevSigned === false) {
          showToast('Вход выполнен — загружаем вашу медиатеку');
        }
        void refreshPlaylists();
        void refreshLikedIds();
      } else {
        setPlaylists([]);
        setLikedIds(new Set());
        if (!isSwitch && prevSigned === true) {
          showToast('Вы вышли из аккаунта');
        }
      }
    });
    return off;
  }, [refreshPlaylists, refreshLikedIds, showToast, bumpLibraryRevision]);

  const updateSettings = useCallback(async (partial: Partial<AppSettings>) => {
    setSettings((prev) => ({
      ...prev,
      ...partial,
      custom: partial.custom
        ? { ...(prev.custom ?? DEFAULT_CUSTOM), ...partial.custom }
        : prev.custom ?? DEFAULT_CUSTOM,
      eq: partial.eq ? { ...prev.eq, ...partial.eq } : prev.eq,
    }));
    if (window.sonora) {
      const saved = await window.sonora.settings.save(partial);
      setSettings(saved);
    }
  }, []);

  const updateCustom = useCallback(
    async (partial: Partial<CustomizationSettings>) => {
      const cur = customRef.current;
      const next: CustomizationSettings = { ...cur, ...partial };
      // Smart accent swap when toggling skins if user is still on a default skin accent
      if (partial.skin && !partial.accentColor) {
        if (partial.skin === 'spotify' && cur.accentColor.toUpperCase() === '#FA243C') {
          next.accentColor = '#1DB954';
        } else if (partial.skin === 'apple' && cur.accentColor.toUpperCase() === '#1DB954') {
          next.accentColor = '#FA243C';
        }
      }
      // Update ref synchronously so rapid back-to-back clicks never overwrite each other
      customRef.current = next;
      const themeSync =
        partial.surfaceTheme !== undefined
          ? { theme: (partial.surfaceTheme === 'light' ? 'light' : 'dark') as 'dark' | 'light' }
          : {};
      await updateSettings({ custom: next, ...themeSync });
    },
    [updateSettings]
  );

  const provider: MusicProvider = settings.provider || 'apple';
  const capabilities: ProviderCapabilities =
    window.sonora?.runtime === 'webview2'
      ? provider === 'apple'
        ? APPLE_CAPABILITIES
        : { ...YTM_CAPABILITIES, mobileServer: false }
      : YTM_CAPABILITIES;

  const switchProvider = useCallback(
    async (next: MusicProvider) => {
      switchingProviderRef.current = true;
      try {
        if (window.sonora?.provider) {
          await window.sonora.provider.set(next);
        }
        await updateSettings({ provider: next });
        bumpLibraryRevision();
        setRouteStack([{ page: 'home' }]);
        showToast(next === 'apple' ? 'Переключено на Apple Music' : 'Переключено на YouTube Music');
      } finally {
        switchingProviderRef.current = false;
      }
    },
    [updateSettings, bumpLibraryRevision, showToast]
  );

  const setAppleStorefront = useCallback(
    async (sf: AppleStorefront) => {
      if (window.sonora?.provider) {
        await window.sonora.provider.setStorefront(sf);
      }
      await updateSettings({ appleStorefront: sf });
      bumpLibraryRevision();
      showToast('Витрина каталога обновлена');
    },
    [updateSettings, bumpLibraryRevision, showToast]
  );

  const login = useCallback(async () => {
    if (window.sonora?.runtime === 'webview2' && (settings.provider || 'apple') === 'apple') {
      await window.sonora.provider?.openAppleLogin();
      return;
    }
    setShowLoginModal(true);
  }, [settings.provider]);

  const signOut = useCallback(async () => {
    if (!window.sonora) return;
    await window.sonora.auth.signOut();
  }, []);

  const markLiked = useCallback((videoId: string, liked: boolean) => {
    setLikedIds((prev) => {
      const next = new Set(prev);
      if (liked) next.add(videoId);
      else next.delete(videoId);
      return next;
    });
  }, []);

  const openContextMenu = useCallback(
    (
      e: React.MouseEvent,
      track: Track,
      opts?: { playlistId?: string; onRemoved?: () => void }
    ) => {
      e.preventDefault();
      e.stopPropagation();
      const x = Math.min(e.clientX, window.innerWidth - 230);
      const y = Math.min(e.clientY, window.innerHeight - 280);
      setContextMenu({ x, y, track, playlistId: opts?.playlistId, onRemoved: opts?.onRemoved });
    },
    []
  );

  const closeContextMenu = useCallback(() => setContextMenu(null), []);

  useEffect(() => {
    if (!contextMenu) return;
    const onGlobal = () => setContextMenu(null);
    window.addEventListener('click', onGlobal);
    window.addEventListener('scroll', onGlobal, true);
    return () => {
      window.removeEventListener('click', onGlobal);
      window.removeEventListener('scroll', onGlobal, true);
    };
  }, [contextMenu]);

  const lang: AppLanguage = (settings.language || 'en') as AppLanguage;
  const t = useCallback(
    (key: I18nKey, vars?: Record<string, string | number>) => translate(lang, key, vars),
    [lang]
  );

  const setLanguage = useCallback(
    async (next: AppLanguage) => {
      await updateSettings({ language: next });
    },
    [updateSettings]
  );

  const checkForUpdates = useCallback(async () => {
    if (!window.sonora?.httpFetch) {
      showToast('Update check is available in the desktop app');
      return;
    }
    setUpdateChecking(true);
    try {
      const resp = await window.sonora.httpFetch(
        `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
        10000
      );
      if (!resp?.ok || !resp.body) {
        showToast(`Could not check updates (HTTP ${resp?.status ?? 'error'})`);
        return;
      }
      const data = JSON.parse(resp.body) as { tag_name?: string; html_url?: string };
      const tag = String(data.tag_name || '').trim();
      if (tag && compareSemver(tag, APP_VERSION) > 0) {
        setLatestVersion(tag);
        let safeReleaseUrl = `https://github.com/${GITHUB_REPO}/releases/latest`;
        if (data.html_url) {
          try {
            const u = new URL(data.html_url);
            if (u.protocol === 'https:' && (u.hostname === 'github.com' || u.hostname === 'www.github.com')) {
              safeReleaseUrl = u.toString();
            }
          } catch {
            // keep hardcoded safe URL
          }
        }
        setReleaseUrl(safeReleaseUrl);
        showToast(translate(lang, 'settings.updateAvailable', { v: tag }));
      } else {
        setLatestVersion('');
        showToast(translate(lang, 'settings.upToDate'));
      }
    } catch {
      showToast('Could not reach GitHub Releases');
    } finally {
      setUpdateChecking(false);
      setUpdateChecked(true);
    }
  }, [lang, showToast]);

  return (
    <AppContext.Provider
      value={{
        route,
        navigate,
        openArtist,
        goBack,
        canGoBack: routeStack.length > 1,
        auth,
        login,
        signOut,
        settings,
        updateSettings,
        updateCustom,
        effectivePlayerPos,
        playlists,
        refreshPlaylists,
        likedIds,
        markLiked,
        showEqModal,
        setShowEqModal,
        showSettingsModal,
        setShowSettingsModal,
        showAppearanceModal,
        setShowAppearanceModal,
        showNewPlaylistModal,
        setShowNewPlaylistModal,
        showLoginModal,
        setShowLoginModal,
        showMobileModal,
        setShowMobileModal,
        showCommandPalette,
        setShowCommandPalette,
        lang,
        t,
        setLanguage,
        updateCheck: {
          checking: updateChecking,
          checked: updateChecked,
          latestVersion,
          releaseUrl,
          checkForUpdates,
        },
        addToPlaylistTrack,
        setAddToPlaylistTrack,
        contextMenu,
        openContextMenu,
        closeContextMenu,
        toasts,
        showToast,
        libraryRevision,
        bumpLibraryRevision,
        provider,
        capabilities,
        switchProvider,
        setAppleStorefront,
        settingsLoaded,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

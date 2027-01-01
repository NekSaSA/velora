import React from 'react';
import { AppearanceModal } from './components/AppearanceModal';
import { BottomPlayerBar } from './components/BottomPlayerBar';
import { CommandPalette } from './components/CommandPalette';
import { EqualizerModal } from './components/EqualizerModal';
import { FullscreenKaraokeStage } from './components/FullscreenKaraokeStage';
import {
  AddToPlaylistModal,
  ConnectAccountModal,
  MobileConnectModal,
  NewPlaylistModal,
  SettingsModal,
  ToastHost,
  TrackContextMenu,
} from './components/Modals';
import { OnboardingModal } from './components/OnboardingModal';
import { QueueDrawer } from './components/QueueDrawer';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { YouTubeMiniAudioBar } from './components/YouTubeMiniAudioBar';
import { AppProvider, useApp } from './context/AppContext';
import { PlayerProvider } from './context/PlayerContext';
import { YouTubeProvider } from './context/YouTubeContext';
import { AlbumDetailView, ArtistDetailView, PlaylistDetailView } from './views/DetailView';
import { ExploreView } from './views/ExploreView';
import { HomeView } from './views/HomeView';
import { LibraryGridView, LibraryTracksView } from './views/LibraryViews';
import { LocalLibraryView } from './views/LocalLibraryView';
import { NavidromeView } from './views/NavidromeView';
import { RadioView } from './views/RadioView';
import { SearchView } from './views/SearchView';
import { SmartPlaylistView } from './views/SmartPlaylistView';
import { StatsView } from './views/StatsView';
import { WebServiceView } from './views/WebServiceView';
import {
  YouTubeChannelView,
  YouTubeHubView,
  YouTubePlaylistView,
} from './views/YouTubeHubView';
import { YouTubeWatchView } from './views/YouTubeWatchView';

const ActiveRouteView: React.FC = () => {
  const { route } = useApp();

  switch (route.page) {
    case 'home':
      return <HomeView />;
    case 'explore':
      return <ExploreView />;
    case 'radio':
      return <RadioView />;
    case 'local':
      return <LocalLibraryView />;
    case 'navidrome':
      return <NavidromeView />;
    case 'web':
      return <WebServiceView initialService={route.service} />;
    case 'youtube':
      return <YouTubeHubView initialTab={route.tab} initialQuery={route.query} />;
    case 'yt-watch':
      return <YouTubeWatchView videoId={route.videoId} />;
    case 'yt-channel':
      return <YouTubeChannelView browseId={route.browseId} />;
    case 'yt-playlist':
      return <YouTubePlaylistView id={route.id} title={route.title} />;
    case 'search':
      return <SearchView initialQuery={route.query} />;
    case 'liked':
      return <LibraryTracksView mode="liked" />;
    case 'history':
      return <LibraryTracksView mode="history" />;
    case 'albums':
      return <LibraryGridView mode="albums" />;
    case 'artists':
      return <LibraryGridView mode="artists" />;
    case 'stats':
      return <StatsView />;
    case 'smart':
      return <SmartPlaylistView id={route.id} />;
    case 'album':
      return <AlbumDetailView browseId={route.browseId} />;
    case 'playlist':
      return <PlaylistDetailView id={route.id} />;
    case 'artist':
      return <ArtistDetailView browseId={route.browseId} />;
    default:
      return <HomeView />;
  }
};

const AppShellInner: React.FC = () => {
  const { settings, effectivePlayerPos } = useApp();
  const custom = settings.custom;
  const hasWallpaper = Boolean(custom?.wallpaperDataUrl);

  const shellClass =
    effectivePlayerPos === 'top'
      ? 'app-shell'
      : effectivePlayerPos === 'floating'
        ? 'app-shell layout-bottom layout-floating'
        : 'app-shell layout-bottom';

  return (
    <>
      <div className={shellClass}>
        {hasWallpaper && (
          <div className="app-wallpaper" aria-hidden="true">
            <img
              src={custom!.wallpaperDataUrl}
              alt=""
              style={{
                filter: `blur(${custom!.wallpaperBlur}px) saturate(135%)`,
                transform: 'scale(1.08)',
              }}
            />
            <div
              className="app-wallpaper-dim"
              style={{ opacity: (custom!.wallpaperDim ?? 70) / 100 }}
            />
          </div>
        )}
        <Sidebar />
        <TopBar />
        <main className="main-content">
          <ActiveRouteView />
        </main>
        {effectivePlayerPos !== 'top' && <BottomPlayerBar />}
      </div>

      <FullscreenKaraokeStage />
      <QueueDrawer />
      <EqualizerModal />
      <SettingsModal />
      <AppearanceModal />
      <ConnectAccountModal />
      <MobileConnectModal />
      <NewPlaylistModal />
      <AddToPlaylistModal />
      <TrackContextMenu />
      <YouTubeMiniAudioBar />
      <CommandPalette />
      <OnboardingModal />
      <ToastHost />
    </>
  );
};

export const App: React.FC = () => {
  return (
    <AppProvider>
      <PlayerProvider>
        <YouTubeProvider>
          <AppShellInner />
        </YouTubeProvider>
      </PlayerProvider>
    </AppProvider>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import { Globe } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';

export const WebServiceView: React.FC<{ initialService?: 'spotify' | 'deezer' }> = ({
  initialService = 'spotify',
}) => {
  const {
    settings,
    showEqModal,
    showSettingsModal,
    showAppearanceModal,
    showNewPlaylistModal,
    showLoginModal,
    showMobileModal,
    showCommandPalette,
    addToPlaylistTrack,
    contextMenu,
    t,
  } = useApp();
  const { stageOpen, queueOpen } = usePlayer();

  const [service, setService] = useState<'spotify' | 'deezer'>(initialService);
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setService(initialService);
  }, [initialService]);

  const anyOverlayOpen =
    stageOpen ||
    queueOpen ||
    showEqModal ||
    showSettingsModal ||
    showAppearanceModal ||
    showNewPlaylistModal ||
    showLoginModal ||
    showMobileModal ||
    showCommandPalette ||
    Boolean(addToPlaylistTrack) ||
    Boolean(contextMenu) ||
    !settings.onboardingDone;

  useEffect(() => {
    const wp = window.sonora?.webPlayer;
    if (!wp) return;
    void wp.open(service);
  }, [service]);

  useEffect(() => {
    const wp = window.sonora?.webPlayer;
    if (!wp) return;

    const syncBounds = () => {
      const el = hostRef.current;
      if (!el || anyOverlayOpen) {
        void wp.setBounds({ x: 0, y: 0, width: 320, height: 240, visible: false });
        return;
      }
      const r = el.getBoundingClientRect();
      const mainEl = el.closest('.main-content');
      const clip = mainEl ? mainEl.getBoundingClientRect() : null;
      const top = clip ? Math.max(r.top, clip.top) : r.top;
      const bottom = clip ? Math.min(r.bottom, clip.bottom) : r.bottom;
      const left = clip ? Math.max(r.left, clip.left) : r.left;
      const right = clip ? Math.min(r.right, clip.right) : r.right;
      const w = right - left;
      const h = bottom - top;
      if (w < 80 || h < 80 || (clip && r.top < clip.top - 4)) {
        void wp.setBounds({ x: 0, y: 0, width: 320, height: 240, visible: false });
        return;
      }
      void wp.setBounds({
        x: Math.round(left),
        y: Math.round(top),
        width: Math.round(w),
        height: Math.round(h),
        visible: true,
      });
    };

    syncBounds();
    const ro = new ResizeObserver(syncBounds);
    if (hostRef.current) ro.observe(hostRef.current);
    window.addEventListener('resize', syncBounds);
    window.addEventListener('scroll', syncBounds, true);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncBounds);
      window.removeEventListener('scroll', syncBounds, true);
    };
  }, [anyOverlayOpen, service]);

  useEffect(() => {
    return () => {
      void window.sonora?.webPlayer?.setBounds({ x: 0, y: 0, width: 320, height: 240, visible: false });
    };
  }, []);

  if (!window.sonora?.webPlayer) {
    return (
      <div className="empty-state">
        <Globe size={36} opacity={0.45} />
        <h3>{t('web.title')}</h3>
        <p>Spotify &amp; Deezer DRM players are available in the Windows WebView2 app.</p>
      </div>
    );
  }

  return (
    <div className="web-service-view">
      <div className="web-service-bar">
        <div className="web-service-switch">
          <button
            type="button"
            className={`yt-tab-btn ${service === 'spotify' ? 'active' : ''}`}
            onClick={() => setService('spotify')}
          >
            Spotify Web Player
          </button>
          <button
            type="button"
            className={`yt-tab-btn ${service === 'deezer' ? 'active' : ''}`}
            onClick={() => setService('deezer')}
          >
            Deezer Web Player
          </button>
        </div>
        <span className="web-service-sub">{t('web.subtitle')}</span>
      </div>
      <div ref={hostRef} className="web-service-host" />
    </div>
  );
};

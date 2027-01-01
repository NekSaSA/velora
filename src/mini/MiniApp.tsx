import React, { useEffect, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  Music2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import type { MiniPlayerSyncPayload } from '../../electron/services/types';

export const MiniApp: React.FC = () => {
  const [state, setState] = useState<MiniPlayerSyncPayload>({
    track: null,
    playing: false,
    buffering: false,
    currentTime: 0,
    duration: 0,
    accent: '#FA243C',
    ambient1: '#4A1C2A',
    ambient2: '#1E1A2E',
    activeLyric: '',
    mode: 'artwork',
    theme: 'dark',
  });

  useEffect(() => {
    if (!window.sonoraMini) return;
    return window.sonoraMini.onState((payload) => {
      setState(payload);
    });
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', state.theme || 'dark');
  }, [state.theme]);

  const progress =
    state.duration > 0 ? Math.min(100, (state.currentTime / state.duration) * 100) : 0;

  const toggleMode = () => {
    const next = state.mode === 'artwork' ? 'compact' : 'artwork';
    setState((s) => ({ ...s, mode: next }));
    window.sonoraMini?.setMode(next);
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!state.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    window.sonoraMini?.sendCommand('seek', ratio * state.duration);
  };

  const subtitle = state.activeLyric || state.track?.artists.map((a) => a.name).join(', ') || 'Open a track in Velora';

  if (state.mode === 'compact') {
    return (
      <div className="mini-compact-shell">
        <div className="mini-compact-top-btns">
          <button
            type="button"
            className="mini-chip-btn"
            style={{ width: 20, height: 20, background: 'transparent' }}
            title="Режим обложки"
            onClick={toggleMode}
          >
            <Maximize2 size={11} />
          </button>
          <button
            type="button"
            className="mini-chip-btn"
            style={{ width: 20, height: 20, background: 'transparent' }}
            title="Закрыть мини-плеер"
            onClick={() => window.sonoraMini?.close()}
          >
            <X size={12} />
          </button>
        </div>

        {state.track?.thumbnail ? (
          <img
            src={state.track.thumbnail}
            alt=""
            className="mini-compact-art"
            onClick={() => window.sonoraMini?.focusMain()}
            style={{ cursor: 'pointer', WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          />
        ) : (
          <div
            className="mini-compact-art"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <Music2 size={22} opacity={0.5} />
          </div>
        )}

        <div className="mini-compact-meta">
          <div className="mini-title" style={{ textAlign: 'left' }}>
            {state.track?.title || 'Velora'}
          </div>
          <div className="mini-lyric" style={{ textAlign: 'left' }}>
            {subtitle}
          </div>
        </div>

        <div className="mini-compact-controls">
          <button type="button" onClick={() => window.sonoraMini?.sendCommand('prev')}>
            <SkipBack size={15} fill="currentColor" />
          </button>
          <button type="button" onClick={() => window.sonoraMini?.sendCommand('togglePlay')}>
            {state.playing ? (
              <Pause size={17} fill="currentColor" />
            ) : (
              <Play size={17} fill="currentColor" />
            )}
          </button>
          <button type="button" onClick={() => window.sonoraMini?.sendCommand('next')}>
            <SkipForward size={15} fill="currentColor" />
          </button>
        </div>

        <div
          className="mini-progress-bar"
          style={{ top: 'auto', bottom: 0 }}
          onClick={handleSeek}
        >
          <div
            className="mini-progress-fill"
            style={{ width: `${progress}%`, background: state.accent }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="mini-artwork-shell">
      <div className="mini-art-stage">
        {state.track?.thumbnail ? (
          <img src={state.track.thumbnail} alt="" />
        ) : (
          <div
            style={{
              width: '100%',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'rgba(255,255,255,0.35)',
            }}
          >
            <Music2 size={56} />
          </div>
        )}

        <div className="mini-hover-transport">
          <button type="button" onClick={() => window.sonoraMini?.sendCommand('prev')}>
            <SkipBack size={22} fill="currentColor" />
          </button>
          <button
            type="button"
            className="play"
            onClick={() => window.sonoraMini?.sendCommand('togglePlay')}
          >
            {state.playing ? (
              <Pause size={24} fill="currentColor" />
            ) : (
              <Play size={24} fill="currentColor" style={{ marginLeft: 2 }} />
            )}
          </button>
          <button type="button" onClick={() => window.sonoraMini?.sendCommand('next')}>
            <SkipForward size={22} fill="currentColor" />
          </button>
        </div>

        <div className="mini-top-actions">
          <button
            type="button"
            className="mini-chip-btn"
            title="Развернуть главное окно"
            onClick={() => window.sonoraMini?.focusMain()}
          >
            <Maximize2 size={13} />
          </button>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="mini-chip-btn"
              title="Компактная полоска"
              onClick={toggleMode}
            >
              <Minimize2 size={13} />
            </button>
            <button
              type="button"
              className="mini-chip-btn"
              title="Закрыть мини-плеер"
              onClick={() => window.sonoraMini?.close()}
            >
              <X size={14} />
            </button>
          </div>
        </div>
      </div>

      <div className="mini-footer">
        <div className="mini-progress-bar" onClick={handleSeek}>
          <div
            className="mini-progress-fill"
            style={{ width: `${progress}%`, background: state.accent }}
          />
        </div>
        <div className="mini-title">{state.track?.title || 'Velora'}</div>
        <div className="mini-lyric">{subtitle}</div>
      </div>
    </div>
  );
};

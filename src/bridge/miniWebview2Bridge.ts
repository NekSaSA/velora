import type { MiniPlayerSyncPayload } from '../../electron/services/types';

export function installMiniWebView2BridgeIfNeeded(): void {
  if (window.sonoraMini) return;
  const wv = window.chrome?.webview;
  if (!wv) return;

  const listeners = new Set<(payload: MiniPlayerSyncPayload) => void>();

  wv.addEventListener('message', (e) => {
    let raw: any;
    try {
      raw = typeof e.data === 'string' ? JSON.parse(e.data) : (e.data as any);
    } catch {
      return;
    }
    if (raw && raw.event === 'mini:state' && raw.payload) {
      listeners.forEach((cb) => cb(raw.payload as MiniPlayerSyncPayload));
    }
  });

  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('button, input, a, .mini-progress, .mini-compact-top-btns')) return;
      wv.postMessage(JSON.stringify({ type: 'startDrag' }));
    },
    true
  );

  window.sonoraMini = {
    sendCommand: (type, value) => {
      wv.postMessage(JSON.stringify({ type: 'command', cmd: type, value }));
    },
    setMode: (mode) => {
      wv.postMessage(JSON.stringify({ type: 'setMode', mode }));
    },
    close: () => {
      wv.postMessage(JSON.stringify({ type: 'close' }));
    },
    focusMain: () => {
      wv.postMessage(JSON.stringify({ type: 'focusMain' }));
    },
    onState: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

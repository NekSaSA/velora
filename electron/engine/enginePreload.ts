import { ipcRenderer } from 'electron';

// Thin secure bridge between Electron Main Process (IPC) and the injected
// music.youtube.com Main-World playback engine (window.postMessage).
ipcRenderer.on('engine:cmd', (_event, cmd: Record<string, unknown>) => {
  window.postMessage({ source: 'sonora-engine-cmd', ...cmd }, '*');
});

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.source !== 'sonora-engine-main') return;

  if (data.type === 'tick') {
    ipcRenderer.send('engine:tick', data.payload);
  } else if (data.type === 'ended') {
    ipcRenderer.send('engine:ended', data.payload);
  } else if (data.type === 'viz') {
    ipcRenderer.send('engine:viz', data.payload);
  } else if (data.type === 'need-navigate') {
    ipcRenderer.send('engine:need-navigate', data.payload?.videoId);
  } else if (data.type === 'ready') {
    ipcRenderer.send('engine:ready', data.payload);
  }
});

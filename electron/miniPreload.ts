import { contextBridge, ipcRenderer } from 'electron';
import type { MiniPlayerSyncPayload } from './services/types';

const miniApi = {
  sendCommand: (type: string, value?: number | string) => {
    ipcRenderer.send('mini:action', { type, value });
  },
  setMode: (mode: 'artwork' | 'compact') => {
    ipcRenderer.invoke('mini:setMode', mode);
  },
  close: () => {
    ipcRenderer.invoke('mini:close');
  },
  focusMain: () => {
    ipcRenderer.invoke('mini:focusMain');
  },
  onState: (cb: (payload: MiniPlayerSyncPayload) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, payload: MiniPlayerSyncPayload) => cb(payload);
    ipcRenderer.on('mini:state', listener);
    return () => ipcRenderer.removeListener('mini:state', listener);
  },
};

contextBridge.exposeInMainWorld('sonoraMini', miniApi);

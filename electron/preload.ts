import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  AudioQuality,
  EngineTick,
  EqSettings,
  LikeStatus,
  MiniPlayerSyncPayload,
  PlayEventRecord,
} from './services/types';

const api = {
  auth: {
    getState: () => ipcRenderer.invoke('auth:getState'),
    openExternalYtm: () => ipcRenderer.invoke('auth:openExternalYtm'),
    importCookies: (rawInput: string) => ipcRenderer.invoke('auth:importCookies', rawInput),
    signOut: () => ipcRenderer.invoke('auth:signOut'),
    onChanged: (cb: (state: { signedIn: boolean; accountName?: string; accountEmail?: string; avatarUrl?: string }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, state: { signedIn: boolean; accountName?: string; accountEmail?: string; avatarUrl?: string }) => cb(state);
      ipcRenderer.on('auth:changed', listener);
      return () => ipcRenderer.removeListener('auth:changed', listener);
    },
    onExpired: (cb: () => void) => {
      const listener = () => cb();
      ipcRenderer.on('auth:expired', listener);
      return () => ipcRenderer.removeListener('auth:expired', listener);
    },
  },
  ytm: {
    getHome: () => ipcRenderer.invoke('ytm:getHome'),
    getExplore: () => ipcRenderer.invoke('ytm:getExplore'),
    getLikedSongs: () => ipcRenderer.invoke('ytm:getLikedSongs'),
    getHistory: () => ipcRenderer.invoke('ytm:getHistory'),
    getLibraryPlaylists: () => ipcRenderer.invoke('ytm:getLibraryPlaylists'),
    getLibraryAlbums: () => ipcRenderer.invoke('ytm:getLibraryAlbums'),
    getLibraryArtists: () => ipcRenderer.invoke('ytm:getLibraryArtists'),
    search: (query: string, filter?: string) => ipcRenderer.invoke('ytm:search', query, filter),
    getSearchSuggestions: (input: string) => ipcRenderer.invoke('ytm:getSearchSuggestions', input),
    getAlbum: (browseId: string) => ipcRenderer.invoke('ytm:getAlbum', browseId),
    getPlaylist: (id: string) => ipcRenderer.invoke('ytm:getPlaylist', id),
    getArtist: (browseId: string) => ipcRenderer.invoke('ytm:getArtist', browseId),
    getRadioQueue: (videoId: string) => ipcRenderer.invoke('ytm:getRadioQueue', videoId),
    getQueueAndLyrics: (videoId: string, playlistId?: string) =>
      ipcRenderer.invoke('ytm:getQueueAndLyrics', videoId, playlistId),
    rateTrack: (videoId: string, rating: LikeStatus) =>
      ipcRenderer.invoke('ytm:rateTrack', videoId, rating),
    createPlaylist: (title: string, description?: string, videoIds?: string[]) =>
      ipcRenderer.invoke('ytm:createPlaylist', title, description, videoIds),
    addTrackToPlaylist: (playlistId: string, videoId: string) =>
      ipcRenderer.invoke('ytm:addTrackToPlaylist', playlistId, videoId),
    removeTrackFromPlaylist: (playlistId: string, videoId: string, setVideoId: string) =>
      ipcRenderer.invoke('ytm:removeTrackFromPlaylist', playlistId, videoId, setVideoId),
    renamePlaylist: (playlistId: string, newTitle: string) =>
      ipcRenderer.invoke('ytm:renamePlaylist', playlistId, newTitle),
  },
  lyrics: {
    get: (params: { videoId: string; title: string; artist: string; durationSec?: number }) =>
      ipcRenderer.invoke('lyrics:get', params),
    translate: (videoId: string, lines: string[]) =>
      ipcRenderer.invoke('lyrics:translate', videoId, lines),
  },
  discord: {
    update: (payload: {
      enabled: boolean;
      title?: string;
      artist?: string;
      thumbnail?: string;
      durationSec?: number;
      currentTime?: number;
      playing?: boolean;
    }) => ipcRenderer.send('discord:update', payload),
  },
  quote: {
    savePng: (dataUrl: string, suggestedName?: string) =>
      ipcRenderer.invoke('quote:savePng', dataUrl, suggestedName),
  },
  backup: {
    export: () => ipcRenderer.invoke('backup:export'),
    import: () => ipcRenderer.invoke('backup:import'),
  },
  player: {
    load: (videoId: string, opts?: { quality?: AudioQuality; crossfadeSec?: number }) =>
      ipcRenderer.invoke('player:load', videoId, opts),
    play: () => ipcRenderer.invoke('player:play'),
    pause: () => ipcRenderer.invoke('player:pause'),
    seek: (seconds: number) => ipcRenderer.invoke('player:seek', seconds),
    setVolume: (vol: number) => ipcRenderer.invoke('player:setVolume', vol),
    setQuality: (quality: AudioQuality) => ipcRenderer.invoke('player:setQuality', quality),
    setEq: (eq: EqSettings) => ipcRenderer.invoke('player:setEq', eq),
    setNormalization: (enabled: boolean) => ipcRenderer.invoke('player:setNormalization', enabled),
    setSpatial: (enabled: boolean) => ipcRenderer.invoke('player:setSpatial', enabled),
    setVocalReduction: (enabled: boolean) => ipcRenderer.invoke('player:setVocalReduction', enabled),
    setRate: (rate: number) => ipcRenderer.invoke('player:setRate', rate),
    setAudioDevice: (deviceId: string) => ipcRenderer.invoke('player:setAudioDevice', deviceId),
    setVisualizerActive: (active: boolean) => ipcRenderer.invoke('player:setVisualizerActive', active),
    setVideoBounds: (bounds: { x: number; y: number; width: number; height: number; visible: boolean }) =>
      ipcRenderer.invoke('video:setBounds', bounds),
    onTick: (cb: (tick: EngineTick) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, tick: EngineTick) => cb(tick);
      ipcRenderer.on('engine:tick', listener);
      return () => ipcRenderer.removeListener('engine:tick', listener);
    },
    onEnded: (cb: (info: { videoId: string }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, info: { videoId: string }) => cb(info);
      ipcRenderer.on('engine:ended', listener);
      return () => ipcRenderer.removeListener('engine:ended', listener);
    },
    onViz: (cb: (bars: number[]) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, bars: number[]) => cb(bars);
      ipcRenderer.on('engine:viz', listener);
      return () => ipcRenderer.removeListener('engine:viz', listener);
    },
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (partial: Partial<AppSettings>) => ipcRenderer.invoke('settings:save', partial),
  },
  stats: {
    get: () => ipcRenderer.invoke('stats:get'),
    smartPlaylist: (id: string) => ipcRenderer.invoke('stats:smartPlaylist', id),
    recordPlay: (event: PlayEventRecord) => ipcRenderer.invoke('stats:recordPlay', event),
    clear: () => ipcRenderer.invoke('stats:clear'),
  },
  art: {
    fetchDataUrl: (url: string) => ipcRenderer.invoke('art:fetchDataUrl', url),
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    onMaximizeChange: (cb: (max: boolean) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, max: boolean) => cb(max);
      ipcRenderer.on('window:maximized', listener);
      return () => ipcRenderer.removeListener('window:maximized', listener);
    },
    onPowerSave: (cb: (active: boolean) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, active: boolean) => cb(active);
      ipcRenderer.on('window:powerSave', listener);
      return () => ipcRenderer.removeListener('window:powerSave', listener);
    },
  },
  mini: {
    toggle: () => ipcRenderer.invoke('mini:toggle'),
    syncState: (payload: MiniPlayerSyncPayload) => ipcRenderer.send('mini:syncState', payload),
    onCommand: (cb: (cmd: { type: string; value?: number | string }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, cmd: { type: string; value?: number | string }) => cb(cmd);
      ipcRenderer.on('mini:command', listener);
      return () => ipcRenderer.removeListener('mini:command', listener);
    },
  },
  mobile: {
    getInfo: () => ipcRenderer.invoke('mobile:getInfo'),
  },
  appearance: {
    pickWallpaper: () => ipcRenderer.invoke('appearance:pickWallpaper'),
  },
};

contextBridge.exposeInMainWorld('sonora', api);

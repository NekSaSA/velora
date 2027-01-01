import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, screen, shell, WebContentsView } from 'electron';
import { MAIN_WORLD_ENGINE_SCRIPT } from './engine/mainWorldScript';
import { discordRpc, type DiscordActivityPayload } from './services/discordRpc';
import { getLyricsForTrack, translateLyricsLines } from './services/lyricsService';
import { mobileServer } from './services/mobileServer';
import { storageService } from './services/storageService';
import type {
  AppSettings,
  AudioQuality,
  EqSettings,
  LikeStatus,
  MiniPlayerSyncPayload,
  PlayEventRecord,
  SmartPlaylistId,
  WindowMaterial,
} from './services/types';
import { ytmApi } from './services/ytmApi';
import {
  CHROME_UA,
  getYtmSession,
  importCookiesToSession,
  signOutYtm,
  YTM_ORIGIN,
} from './services/ytmSession';

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling');
app.setAppUserModelId('app.velora.desktop');

function getAppIconPath(): string | undefined {
  const icoPath = path.join(__dirname, '..', 'build', 'icon.ico');
  if (fs.existsSync(icoPath)) return icoPath;
  const pngPath = path.join(__dirname, '..', 'build', 'icon.png');
  if (fs.existsSync(pngPath)) return pngPath;
  return undefined;
}

let mainWindow: BrowserWindow | null = null;
let miniWindow: BrowserWindow | null = null;
let engineView: WebContentsView | null = null;
let latestMiniState: MiniPlayerSyncPayload | null = null;
const engineState: { videoId: string | null; playing: boolean } = {
  videoId: null,
  playing: false,
};

function sendEngineCmd(cmd: Record<string, unknown>): void {
  engineView?.webContents.send('engine:cmd', cmd);
}

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);

function getRendererEntry(page: 'index.html' | 'mini.html'): string {
  if (isDev) {
    return `${process.env.VITE_DEV_SERVER_URL}/${page}`;
  }
  return path.join(__dirname, '..', 'dist', page);
}

function loadPage(win: BrowserWindow, page: 'index.html' | 'mini.html'): void {
  const target = getRendererEntry(page);
  if (isDev) {
    void win.loadURL(target);
  } else {
    void win.loadFile(target);
  }
}

function applyWindowMaterial(win: BrowserWindow | null, material: WindowMaterial): void {
  if (!win || win.isDestroyed()) return;
  try {
    win.setBackgroundMaterial(material);
  } catch {
    // Graceful no-op on Windows 10 or unsupported builds
  }
}

function clampBoundsToDisplays(bounds: { x?: number; y?: number; width: number; height: number }) {
  const displays = screen.getAllDisplays();
  const width = Math.max(1020, bounds.width || 1380);
  const height = Math.max(680, bounds.height || 860);
  if (typeof bounds.x === 'number' && typeof bounds.y === 'number') {
    const visible = displays.some((d) => {
      const a = d.workArea;
      return bounds.x! < a.x + a.width - 80 && bounds.x! + width > a.x + 80 && bounds.y! >= a.y - 20 && bounds.y! < a.y + a.height - 60;
    });
    if (visible) return { x: bounds.x, y: bounds.y, width, height };
  }
  return { width, height };
}

function createEngineView(win: BrowserWindow): void {
  const ses = getYtmSession();
  engineView = new WebContentsView({
    webPreferences: {
      session: ses,
      preload: path.join(__dirname, 'enginePreload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      sandbox: false,
    },
  });

  engineView.webContents.setUserAgent(CHROME_UA);
  // Keep offscreen with visible=true so Chromium never suspends the media pipeline
  engineView.setBounds({ x: -2400, y: -2400, width: 640, height: 360 });
  engineView.setVisible(true);

  win.contentView.addChildView(engineView);

  // Inject main-world engine script after every full page load and sync state
  engineView.webContents.on('did-finish-load', async () => {
    try {
      await engineView?.webContents.executeJavaScript(MAIN_WORLD_ENGINE_SCRIPT, true);
    } catch {
      // ignore if view was destroyed mid-load
    }
    const s = storageService.getSettings();
    sendEngineCmd({
      type: 'sync-after-nav',
      videoId: engineState.videoId,
      desiredPlaying: engineState.playing,
      volume: s.muted ? 0 : s.volume,
      quality: s.audioQuality,
      eq: s.eq,
      normalization: s.normalization,
      spatialAudio: s.spatialAudio,
      vocalReduction: s.vocalReduction,
      playbackRate: s.playbackRate,
      audioDeviceId: s.audioDeviceId,
    });
  });

  void engineView.webContents.loadURL(YTM_ORIGIN);
}

function createMainWindow(): void {
  const saved = storageService.getSettings();
  const safeBounds = clampBoundsToDisplays(
    saved.windowBounds ?? { width: 1380, height: 860 }
  );
  const useTranslucency = saved.windowMaterial !== 'none';
  mainWindow = new BrowserWindow({
    ...safeBounds,
    minWidth: 1020,
    minHeight: 680,
    frame: false,
    show: false,
    backgroundColor: useTranslucency
      ? '#00000000'
      : saved.theme === 'light'
        ? '#F5F5F7'
        : '#141416',
    title: 'Sonora',
    icon: getAppIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (useTranslucency) applyWindowMaterial(mainWindow, saved.windowMaterial);
  if (saved.windowBounds?.maximized) mainWindow.maximize();

  loadPage(mainWindow, 'index.html');

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    if (mainWindow) {
      createEngineView(mainWindow);
    }
  });

  let boundsSaveTimer: NodeJS.Timeout | null = null;
  const persistBounds = () => {
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    boundsSaveTimer = setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const isMax = mainWindow.isMaximized();
      const b = isMax ? mainWindow.getNormalBounds() : mainWindow.getBounds();
      storageService.saveSettings({
        windowBounds: { x: b.x, y: b.y, width: b.width, height: b.height, maximized: isMax },
      });
    }, 350);
  };

  mainWindow.on('resize', persistBounds);
  mainWindow.on('move', persistBounds);
  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximized', true);
    persistBounds();
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximized', false);
    persistBounds();
  });
  mainWindow.on('minimize', () => {
    mainWindow?.webContents.send('window:powerSave', true);
  });
  mainWindow.on('restore', () => {
    mainWindow?.webContents.send('window:powerSave', false);
  });
  mainWindow.on('show', () => {
    mainWindow?.webContents.send('window:powerSave', false);
  });

  mainWindow.on('closed', () => {
    if (miniWindow && !miniWindow.isDestroyed()) {
      miniWindow.close();
    }
    engineView = null;
    mainWindow = null;
  });
}

function getMiniDimensions(mode: 'artwork' | 'compact'): { width: number; height: number } {
  return mode === 'compact' ? { width: 340, height: 96 } : { width: 300, height: 348 };
}

function openMiniPlayer(): void {
  if (miniWindow && !miniWindow.isDestroyed()) {
    miniWindow.focus();
    return;
  }
  const settings = storageService.getSettings();
  const dims = getMiniDimensions(settings.miniPlayerMode);
  miniWindow = new BrowserWindow({
    width: dims.width,
    height: dims.height,
    ...(settings.miniBounds ? { x: settings.miniBounds.x, y: settings.miniBounds.y } : {}),
    frame: false,
    transparent: false,
    alwaysOnTop: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    skipTaskbar: false,
    backgroundColor: settings.theme === 'light' ? '#F5F5F7' : '#161618',
    title: 'Sonora Mini-Player',
    icon: getAppIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'miniPreload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  miniWindow.on('moved', () => {
    if (!miniWindow || miniWindow.isDestroyed()) return;
    const b = miniWindow.getBounds();
    storageService.saveSettings({ miniBounds: { x: b.x, y: b.y } });
  });

  miniWindow.setAlwaysOnTop(true, 'floating');
  loadPage(miniWindow, 'mini.html');

  miniWindow.webContents.on('did-finish-load', () => {
    if (latestMiniState) {
      miniWindow?.webContents.send('mini:state', latestMiniState);
    }
  });

  miniWindow.on('closed', () => {
    miniWindow = null;
  });
}

function registerIpc(): void {
  // Forward engine telemetry to main renderer
  ipcMain.on('engine:tick', (_e, tick) => {
    mainWindow?.webContents.send('engine:tick', tick);
  });
  ipcMain.on('engine:ended', (_e, info) => {
    mainWindow?.webContents.send('engine:ended', info);
  });
  ipcMain.on('engine:viz', (_e, bars) => {
    mainWindow?.webContents.send('engine:viz', bars);
  });
  ipcMain.on('engine:need-navigate', (_e, videoId: string) => {
    if (!engineView || !videoId) return;
    engineState.videoId = videoId;
    engineState.playing = true;
    void engineView.webContents.loadURL(`${YTM_ORIGIN}/watch?v=${encodeURIComponent(videoId)}`);
  });

  // Mini-Player IPC
  ipcMain.handle('mini:toggle', () => {
    if (miniWindow && !miniWindow.isDestroyed()) {
      miniWindow.close();
      return false;
    }
    openMiniPlayer();
    return true;
  });
  ipcMain.handle('mini:close', () => {
    if (miniWindow && !miniWindow.isDestroyed()) miniWindow.close();
  });
  ipcMain.handle('mini:focusMain', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
  ipcMain.handle('mini:setMode', (_e, mode: 'artwork' | 'compact') => {
    storageService.saveSettings({ miniPlayerMode: mode });
    if (miniWindow && !miniWindow.isDestroyed()) {
      const dims = getMiniDimensions(mode);
      miniWindow.setSize(dims.width, dims.height, true);
    }
  });
  ipcMain.on('mini:syncState', (_e, payload: MiniPlayerSyncPayload) => {
    latestMiniState = payload;
    if (miniWindow && !miniWindow.isDestroyed()) {
      miniWindow.webContents.send('mini:state', payload);
    }
  });
  ipcMain.on('mini:action', (_e, cmd: { type: string; value?: number | string }) => {
    mainWindow?.webContents.send('mini:command', cmd);
  });

  // Window controls
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:isMaximized', () => Boolean(mainWindow?.isMaximized()));

  // Auth (guided real-browser session import — Google blocks embedded Electron login)
  ipcMain.handle('auth:getState', () => ytmApi.getAuthState());
  ipcMain.handle('auth:openExternalYtm', async () => {
    await shell.openExternal(YTM_ORIGIN);
    return true;
  });
  ipcMain.handle('auth:importCookies', async (_e, rawInput: string) => {
    const result = await importCookiesToSession(rawInput);
    if (!result.ok) {
      return { ok: false, error: result.error };
    }
    ytmApi.invalidateConfig();
    engineView?.webContents.reload();
    const state = await ytmApi.getAuthState();
    mainWindow?.webContents.send('auth:changed', state);
    return { ok: true, count: result.count, state };
  });
  ipcMain.handle('auth:signOut', async () => {
    await signOutYtm();
    ytmApi.invalidateConfig();
    engineView?.webContents.reload();
    const state = { signedIn: false };
    mainWindow?.webContents.send('auth:changed', state);
    return state;
  });

  // YouTube Music API
  ipcMain.handle('ytm:getHome', () => ytmApi.getHome());
  ipcMain.handle('ytm:getExplore', () => ytmApi.getExplore());
  ipcMain.handle('ytm:getLikedSongs', () => ytmApi.getLikedSongs());
  ipcMain.handle('ytm:getHistory', () => ytmApi.getHistory());
  ipcMain.handle('ytm:getLibraryPlaylists', () => ytmApi.getLibraryPlaylists());
  ipcMain.handle('ytm:getLibraryAlbums', () => ytmApi.getLibraryAlbums());
  ipcMain.handle('ytm:getLibraryArtists', () => ytmApi.getLibraryArtists());
  ipcMain.handle('ytm:search', (_e, query: string, filter?: string) => ytmApi.search(query, filter));
  ipcMain.handle('ytm:getSearchSuggestions', (_e, input: string) =>
    ytmApi.getSearchSuggestions(input)
  );
  ipcMain.handle('ytm:getAlbum', (_e, browseId: string) => ytmApi.getAlbum(browseId));
  ipcMain.handle('ytm:getPlaylist', (_e, id: string) => ytmApi.getPlaylist(id));
  ipcMain.handle('ytm:getArtist', (_e, browseId: string) => ytmApi.getArtist(browseId));
  ipcMain.handle('ytm:getRadioQueue', (_e, videoId: string) => ytmApi.getRadioQueue(videoId));
  ipcMain.handle('ytm:getQueueAndLyrics', (_e, videoId: string, playlistId?: string) =>
    ytmApi.getQueueAndLyrics(videoId, playlistId)
  );
  ipcMain.handle('ytm:rateTrack', (_e, videoId: string, rating: LikeStatus) =>
    ytmApi.rateTrack(videoId, rating)
  );
  ipcMain.handle(
    'ytm:createPlaylist',
    (_e, title: string, description?: string, videoIds?: string[]) =>
      ytmApi.createPlaylist(title, description, videoIds)
  );
  ipcMain.handle('ytm:addTrackToPlaylist', (_e, playlistId: string, videoId: string) =>
    ytmApi.addTrackToPlaylist(playlistId, videoId)
  );
  ipcMain.handle(
    'ytm:removeTrackFromPlaylist',
    (_e, playlistId: string, videoId: string, setVideoId: string) =>
      ytmApi.removeTrackFromPlaylist(playlistId, videoId, setVideoId)
  );
  ipcMain.handle('ytm:renamePlaylist', (_e, playlistId: string, newTitle: string) =>
    ytmApi.renamePlaylist(playlistId, newTitle)
  );

  // Lyrics & Translation
  ipcMain.handle(
    'lyrics:get',
    (_e, params: { videoId: string; title: string; artist: string; durationSec?: number }) =>
      getLyricsForTrack(params)
  );
  ipcMain.handle('lyrics:translate', (_e, videoId: string, lines: string[]) =>
    translateLyricsLines(videoId, lines)
  );

  // Discord Rich Presence
  ipcMain.on('discord:update', (_e, payload: DiscordActivityPayload) => {
    discordRpc.update(payload);
  });

  // Save Quote Card PNG
  ipcMain.handle('quote:savePng', async (_e, dataUrl: string, suggestedName: string) => {
    if (!mainWindow || !dataUrl.startsWith('data:image/png;base64,')) return { ok: false };
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Сохранить карточку цитаты',
      defaultPath: suggestedName || 'sonora-quote.png',
      filters: [{ name: 'PNG Image', extensions: ['png'] }],
    });
    if (canceled || !filePath) return { ok: false };
    const buf = Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
    fs.writeFileSync(filePath, buf);
    return { ok: true, filePath };
  });

  // Backup Export / Import
  ipcMain.handle('backup:export', async () => {
    if (!mainWindow) return { ok: false };
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Экспорт резервной копии Sonora',
      defaultPath: 'sonora-backup.json',
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
    });
    if (canceled || !filePath) return { ok: false };
    fs.writeFileSync(filePath, JSON.stringify(storageService.exportBackup(), null, 2), 'utf-8');
    return { ok: true, filePath };
  });
  ipcMain.handle('backup:import', async () => {
    if (!mainWindow) return { ok: false };
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Импорт резервной копии Sonora',
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths[0]) return { ok: false };
    try {
      const raw = JSON.parse(fs.readFileSync(filePaths[0], 'utf-8'));
      const res = storageService.importBackup(raw);
      return { ok: true, settings: res.settings, stats: res.stats };
    } catch {
      return { ok: false, error: 'Не удалось прочитать файл резервной копии' };
    }
  });

  // Playback Engine Commands
  ipcMain.handle(
    'player:load',
    (_e, videoId: string, opts?: { quality?: AudioQuality; crossfadeSec?: number }) => {
      const s = storageService.getSettings();
      engineState.videoId = videoId;
      engineState.playing = true;
      const currentUrl = engineView?.webContents.getURL() || '';
      if (engineView && !currentUrl.includes('/watch')) {
        // Navigate straight to /watch so #movie_player mounts immediately (zero 6s stall)
        void engineView.webContents.loadURL(`${YTM_ORIGIN}/watch?v=${encodeURIComponent(videoId)}`);
      } else {
        sendEngineCmd({
          type: 'load',
          videoId,
          volume: s.muted ? 0 : s.volume,
          quality: opts?.quality ?? s.audioQuality,
          crossfadeSec: opts?.crossfadeSec ?? s.crossfadeSec,
        });
      }
      return true;
    }
  );
  ipcMain.handle('player:play', () => {
    engineState.playing = true;
    sendEngineCmd({ type: 'play' });
    return true;
  });
  ipcMain.handle('player:pause', () => {
    engineState.playing = false;
    sendEngineCmd({ type: 'pause' });
    return true;
  });
  ipcMain.handle('player:seek', (_e, seconds: number) => {
    sendEngineCmd({ type: 'seek', seconds });
    return true;
  });
  ipcMain.handle('player:setVolume', (_e, vol: number) => {
    sendEngineCmd({ type: 'volume', volume: vol });
    return true;
  });
  ipcMain.handle('player:setQuality', (_e, quality: AudioQuality) => {
    sendEngineCmd({ type: 'quality', quality });
    return true;
  });
  ipcMain.handle('player:setEq', (_e, eq: EqSettings) => {
    sendEngineCmd({ type: 'eq', eq });
    return true;
  });
  ipcMain.handle('player:setNormalization', (_e, enabled: boolean) => {
    sendEngineCmd({ type: 'normalization', enabled });
    return true;
  });
  ipcMain.handle('player:setSpatial', (_e, enabled: boolean) => {
    sendEngineCmd({ type: 'spatial', enabled });
    return true;
  });
  ipcMain.handle('player:setVocalReduction', (_e, enabled: boolean) => {
    sendEngineCmd({ type: 'vocalReduction', enabled });
    return true;
  });
  ipcMain.handle('player:setRate', (_e, rate: number) => {
    sendEngineCmd({ type: 'rate', rate });
    return true;
  });
  ipcMain.handle('player:setAudioDevice', (_e, deviceId: string) => {
    sendEngineCmd({ type: 'audioDevice', deviceId });
    return true;
  });
  ipcMain.handle('player:setVisualizerActive', (_e, active: boolean) => {
    sendEngineCmd({ type: 'visualizer', active });
    return true;
  });

  // Dock/undock embedded video player (keep visible=true offscreen so audio never suspends)
  ipcMain.handle(
    'video:setBounds',
    (_e, bounds: { x: number; y: number; width: number; height: number; visible: boolean }) => {
      if (!engineView) return;
      if (bounds.visible && bounds.width > 40 && bounds.height > 40) {
        engineView.setBounds({
          x: Math.round(bounds.x),
          y: Math.round(bounds.y),
          width: Math.round(bounds.width),
          height: Math.round(bounds.height),
        });
        engineView.setVisible(true);
      } else {
        engineView.setBounds({ x: -2400, y: -2400, width: 640, height: 360 });
        engineView.setVisible(true);
      }
    }
  );

  ipcMain.handle('mobile:getInfo', () => mobileServer.getInfo());

  // Custom wallpaper image picker
  ipcMain.handle('appearance:pickWallpaper', async () => {
    if (!mainWindow) return { ok: false };
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Выбрать фоновое изображение',
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths[0]) return { ok: false };
    try {
      const stat = fs.statSync(filePaths[0]);
      if (stat.size > 10 * 1024 * 1024) {
        return { ok: false, error: 'Файл больше 10 МБ — выберите изображение поменьше' };
      }
      const ext = path.extname(filePaths[0]).toLowerCase();
      const mime =
        ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      const buf = fs.readFileSync(filePaths[0]);
      return { ok: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}` };
    } catch {
      return { ok: false, error: 'Не удалось загрузить изображение' };
    }
  });

  // Settings & Stats
  ipcMain.handle('settings:get', () => storageService.getSettings());
  ipcMain.handle('settings:save', (_e, partial: Partial<AppSettings>) => {
    const next = storageService.saveSettings(partial);
    if (partial.volume !== undefined || partial.muted !== undefined) {
      sendEngineCmd({ type: 'volume', volume: next.muted ? 0 : next.volume });
    }
    if (partial.audioQuality !== undefined) {
      sendEngineCmd({ type: 'quality', quality: next.audioQuality });
    }
    if (partial.eq !== undefined) {
      sendEngineCmd({ type: 'eq', eq: next.eq });
    }
    if (partial.normalization !== undefined) {
      sendEngineCmd({ type: 'normalization', enabled: next.normalization });
    }
    if (partial.spatialAudio !== undefined) {
      sendEngineCmd({ type: 'spatial', enabled: next.spatialAudio });
    }
    if (partial.vocalReduction !== undefined) {
      sendEngineCmd({ type: 'vocalReduction', enabled: next.vocalReduction });
    }
    if (partial.playbackRate !== undefined) {
      sendEngineCmd({ type: 'rate', rate: next.playbackRate });
    }
    if (partial.audioDeviceId !== undefined) {
      sendEngineCmd({ type: 'audioDevice', deviceId: next.audioDeviceId });
    }
    if (partial.windowMaterial !== undefined) {
      applyWindowMaterial(mainWindow, next.windowMaterial);
    }
    if (partial.discordRpc === false) {
      discordRpc.update({ enabled: false });
    }
    return next;
  });

  ipcMain.handle('stats:get', () => storageService.getListeningStats());
  ipcMain.handle('stats:smartPlaylist', (_e, id: SmartPlaylistId) =>
    storageService.getSmartPlaylistTracks(id)
  );
  ipcMain.handle('stats:recordPlay', (_e, event: PlayEventRecord) =>
    storageService.recordPlay(event)
  );
  ipcMain.handle('stats:clear', () => storageService.clearStats());

  // CORS-free artwork bytes fetch for cover-art color extraction
  ipcMain.handle('art:fetchDataUrl', async (_e, url: string) => {
    if (!url) return null;
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
      const h = u.hostname.toLowerCase();
      if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.startsWith('169.254.') || h.startsWith('10.') || h.startsWith('192.168.')) {
        return null;
      }
      const res = await fetch(u.toString(), {
        headers: { 'User-Agent': CHROME_UA },
        redirect: 'error',
      });
      if (!res.ok) return null;
      const mime = (res.headers.get('content-type') || '').toLowerCase();
      if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'].includes(mime.split(';')[0].trim())) {
        return null;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 10 * 1024 * 1024) return null;
      return `data:${mime};base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  });
}

app.whenReady().then(() => {
  registerIpc();
  void mobileServer.start().catch(() => {
    // ignore if LAN port unavailable
  });
  createMainWindow();

  // Periodic Google session expiry check (every 30 min)
  setInterval(async () => {
    try {
      const st = await ytmApi.getAuthState();
      if (!st.signedIn) {
        mainWindow?.webContents.send('auth:expired');
      }
    } catch {}
  }, 1000 * 60 * 30);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('before-quit', () => {
  mobileServer.stop();
  discordRpc.disconnect();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

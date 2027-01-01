import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import {
  AppSettings,
  DEFAULT_CUSTOM,
  DEFAULT_SETTINGS,
  ListeningStats,
  LyricsResult,
  PlayEventRecord,
  SmartPlaylistId,
  Track,
} from './types';

interface StoredStatsData {
  totalPlays: number;
  totalSeconds: number;
  hourlyDistribution: number[];
  tracks: Record<
    string,
    {
      videoId: string;
      title: string;
      artist: string;
      thumbnail: string;
      plays: number;
      seconds: number;
    }
  >;
  artists: Record<
    string,
    {
      artist: string;
      plays: number;
      seconds: number;
      thumbnail: string;
    }
  >;
  recentPlays: PlayEventRecord[];
}

const EMPTY_STATS: StoredStatsData = {
  totalPlays: 0,
  totalSeconds: 0,
  hourlyDistribution: new Array(24).fill(0),
  tracks: {},
  artists: {},
  recentPlays: [],
};

function getDataPath(fileName: string): string {
  const dir = app.getPath('userData');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, fileName);
}

function readJson<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

export class StorageService {
  private settingsCache: AppSettings | null = null;
  private statsCache: StoredStatsData | null = null;
  private lyricsCache: Record<string, { savedAt: number; result: LyricsResult }> | null = null;
  private translationCache: Record<string, { savedAt: number; lines: string[] }> | null = null;

  getSettings(): AppSettings {
    if (this.settingsCache) return this.settingsCache;
    const saved = readJson<Partial<AppSettings>>(getDataPath('settings.json'), {});
    const merged: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...saved,
      lyricOffsets: { ...(saved.lyricOffsets ?? {}) },
      custom: {
        ...DEFAULT_CUSTOM,
        ...(saved.custom ?? {}),
      },
      eq: {
        ...DEFAULT_SETTINGS.eq,
        ...(saved.eq ?? {}),
        bands:
          Array.isArray(saved.eq?.bands) && saved.eq!.bands.length === 10
            ? saved.eq!.bands
            : [...DEFAULT_SETTINGS.eq.bands],
      },
    };
    this.settingsCache = merged;
    return merged;
  }

  saveSettings(partial: Partial<AppSettings>): AppSettings {
    const current = this.getSettings();
    const next: AppSettings = {
      ...current,
      ...partial,
      lyricOffsets: partial.lyricOffsets
        ? { ...partial.lyricOffsets }
        : { ...current.lyricOffsets },
      custom: partial.custom
        ? { ...current.custom, ...partial.custom }
        : { ...current.custom },
      eq: partial.eq
        ? {
            ...current.eq,
            ...partial.eq,
            bands:
              Array.isArray(partial.eq.bands) && partial.eq.bands.length === 10
                ? [...partial.eq.bands]
                : [...current.eq.bands],
          }
        : current.eq,
    };
    this.settingsCache = next;
    try {
      writeJsonAtomic(getDataPath('settings.json'), next);
    } catch {
      // ignore disk errors
    }
    return next;
  }

  private getStatsData(): StoredStatsData {
    if (this.statsCache) return this.statsCache;
    const saved = readJson<Partial<StoredStatsData>>(getDataPath('stats.json'), {});
    const data: StoredStatsData = {
      totalPlays: saved.totalPlays ?? 0,
      totalSeconds: saved.totalSeconds ?? 0,
      hourlyDistribution:
        Array.isArray(saved.hourlyDistribution) && saved.hourlyDistribution.length === 24
          ? saved.hourlyDistribution
          : new Array(24).fill(0),
      tracks: saved.tracks ?? {},
      artists: saved.artists ?? {},
      recentPlays: Array.isArray(saved.recentPlays) ? saved.recentPlays : [],
    };
    this.statsCache = data;
    return data;
  }

  recordPlay(event: PlayEventRecord): ListeningStats {
    const data = this.getStatsData();
    const secs = Math.max(0, Math.round(event.listenedSec));
    if (secs < 10) return this.getListeningStats();

    data.totalPlays += 1;
    data.totalSeconds += secs;

    const hour = new Date(event.playedAt).getHours();
    if (hour >= 0 && hour < 24) {
      data.hourlyDistribution[hour] = (data.hourlyDistribution[hour] ?? 0) + 1;
    }

    const existingTrack = data.tracks[event.videoId];
    if (existingTrack) {
      existingTrack.plays += 1;
      existingTrack.seconds += secs;
      existingTrack.thumbnail = event.thumbnail || existingTrack.thumbnail;
    } else {
      data.tracks[event.videoId] = {
        videoId: event.videoId,
        title: event.title,
        artist: event.artist,
        thumbnail: event.thumbnail,
        plays: 1,
        seconds: secs,
      };
    }

    const primaryArtist = (event.artist || 'Неизвестный исполнитель').split(',')[0].trim();
    const existingArtist = data.artists[primaryArtist];
    if (existingArtist) {
      existingArtist.plays += 1;
      existingArtist.seconds += secs;
      existingArtist.thumbnail = event.thumbnail || existingArtist.thumbnail;
    } else {
      data.artists[primaryArtist] = {
        artist: primaryArtist,
        plays: 1,
        seconds: secs,
        thumbnail: event.thumbnail,
      };
    }

    data.recentPlays.unshift(event);
    if (data.recentPlays.length > 200) {
      data.recentPlays.length = 200;
    }

    try {
      writeJsonAtomic(getDataPath('stats.json'), data);
    } catch {
      // ignore
    }
    return this.getListeningStats();
  }

  getListeningStats(): ListeningStats {
    const data = this.getStatsData();
    const topTracks = Object.values(data.tracks)
      .sort((a, b) => b.plays - a.plays || b.seconds - a.seconds)
      .slice(0, 15);
    const topArtists = Object.values(data.artists)
      .sort((a, b) => b.plays - a.plays || b.seconds - a.seconds)
      .slice(0, 10);
    return {
      totalPlays: data.totalPlays,
      totalSeconds: data.totalSeconds,
      uniqueArtists: Object.keys(data.artists).length,
      topTracks,
      topArtists,
      hourlyDistribution: [...data.hourlyDistribution],
      recentPlays: data.recentPlays.slice(0, 50),
    };
  }

  clearStats(): ListeningStats {
    this.statsCache = {
      ...EMPTY_STATS,
      hourlyDistribution: new Array(24).fill(0),
      tracks: {},
      artists: {},
      recentPlays: [],
    };
    try {
      writeJsonAtomic(getDataPath('stats.json'), this.statsCache);
    } catch {
      // ignore
    }
    return this.getListeningStats();
  }

  getSmartPlaylistTracks(id: SmartPlaylistId): Track[] {
    const data = this.getStatsData();
    if (id === 'top') {
      return Object.values(data.tracks)
        .sort((a, b) => b.plays - a.plays || b.seconds - a.seconds)
        .slice(0, 30)
        .map((t) => ({
          videoId: t.videoId,
          title: t.title,
          artists: [{ name: t.artist }],
          durationSec: 0,
          durationText: '',
          thumbnail: t.thumbnail,
          plays: `${t.plays}×`,
        }));
    }

    const seen = new Set<string>();
    const out: Track[] = [];
    const now = Date.now();
    const weekMs = 1000 * 60 * 60 * 24 * 7;

    for (const ev of data.recentPlays) {
      if (seen.has(ev.videoId)) continue;
      if (id === 'night') {
        const hour = new Date(ev.playedAt).getHours();
        if (hour < 22 && hour >= 5) continue;
      } else if (id === 'recent') {
        if (now - ev.playedAt > weekMs) continue;
      }
      seen.add(ev.videoId);
      out.push({
        videoId: ev.videoId,
        title: ev.title,
        artists: [{ name: ev.artist }],
        durationSec: ev.durationSec || 0,
        durationText: '',
        thumbnail: ev.thumbnail,
      });
      if (out.length >= 40) break;
    }
    return out;
  }

  exportBackup(): {
    version: number;
    exportedAt: number;
    settings: AppSettings;
    stats: StoredStatsData;
  } {
    return {
      version: 2,
      exportedAt: Date.now(),
      settings: this.getSettings(),
      stats: this.getStatsData(),
    };
  }

  importBackup(raw: unknown): { ok: boolean; settings: AppSettings; stats: ListeningStats } {
    if (!raw || typeof raw !== 'object') {
      throw new Error('Некорректный файл резервной копии');
    }
    const payload = raw as { settings?: Partial<AppSettings>; stats?: Partial<StoredStatsData> };
    if (payload.settings && typeof payload.settings === 'object') {
      this.saveSettings(payload.settings);
    }
    if (payload.stats && typeof payload.stats === 'object') {
      const s = payload.stats;
      const merged: StoredStatsData = {
        totalPlays: Number(s.totalPlays) || 0,
        totalSeconds: Number(s.totalSeconds) || 0,
        hourlyDistribution:
          Array.isArray(s.hourlyDistribution) && s.hourlyDistribution.length === 24
            ? s.hourlyDistribution
            : new Array(24).fill(0),
        tracks: s.tracks && typeof s.tracks === 'object' ? s.tracks : {},
        artists: s.artists && typeof s.artists === 'object' ? s.artists : {},
        recentPlays: Array.isArray(s.recentPlays) ? s.recentPlays.slice(0, 200) : [],
      };
      this.statsCache = merged;
      writeJsonAtomic(getDataPath('stats.json'), merged);
    }
    return { ok: true, settings: this.getSettings(), stats: this.getListeningStats() };
  }

  private getTranslationStore(): Record<string, { savedAt: number; lines: string[] }> {
    if (this.translationCache) return this.translationCache;
    this.translationCache = readJson<Record<string, { savedAt: number; lines: string[] }>>(
      getDataPath('lyrics-translations.json'),
      {}
    );
    return this.translationCache;
  }

  getCachedTranslation(key: string): string[] | null {
    const store = this.getTranslationStore();
    const entry = store[key];
    if (!entry) return null;
    if (Date.now() - entry.savedAt > 1000 * 60 * 60 * 24 * 30) return null;
    return entry.lines;
  }

  saveCachedTranslation(key: string, lines: string[]): void {
    const store = this.getTranslationStore();
    store[key] = { savedAt: Date.now(), lines };
    const keys = Object.keys(store);
    if (keys.length > 300) {
      keys
        .sort((a, b) => store[a].savedAt - store[b].savedAt)
        .slice(0, keys.length - 250)
        .forEach((k) => delete store[k]);
    }
    try {
      writeJsonAtomic(getDataPath('lyrics-translations.json'), store);
    } catch {
      // ignore
    }
  }

  private getLyricsStore(): Record<string, { savedAt: number; result: LyricsResult }> {
    if (this.lyricsCache) return this.lyricsCache;
    this.lyricsCache = readJson<Record<string, { savedAt: number; result: LyricsResult }>>(
      getDataPath('lyrics-cache.json'),
      {}
    );
    return this.lyricsCache;
  }

  getCachedLyrics(key: string): LyricsResult | null {
    const store = this.getLyricsStore();
    const entry = store[key];
    if (!entry) return null;
    const ttl = entry.result.synced ? 1000 * 60 * 60 * 24 * 30 : 1000 * 60 * 60 * 24 * 3;
    if (Date.now() - entry.savedAt > ttl) return null;
    return entry.result;
  }

  saveCachedLyrics(key: string, result: LyricsResult): void {
    const store = this.getLyricsStore();
    store[key] = { savedAt: Date.now(), result };
    const keys = Object.keys(store);
    if (keys.length > 400) {
      keys
        .sort((a, b) => store[a].savedAt - store[b].savedAt)
        .slice(0, keys.length - 350)
        .forEach((k) => delete store[k]);
    }
    try {
      writeJsonAtomic(getDataPath('lyrics-cache.json'), store);
    } catch {
      // ignore
    }
  }
}

export const storageService = new StorageService();

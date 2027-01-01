import type { LyricsResult } from './types';
import { storageService } from './storageService';
import { ytmApi } from './ytmApi';
import {
  buildWordTimingsForLine,
  cleanArtistName,
  cleanTrackTitle,
  parseSyncedLrcToKaraoke,
  plainTextToLyricsLines,
} from '../../src/providers/lyricsCore';

export { buildWordTimingsForLine, parseSyncedLrcToKaraoke };

async function fetchJsonWithTimeout(url: string, timeoutMs = 6000): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'SonoraDesktop/2.0 (Windows WebView2 client)',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface LrcLibItem {
  trackName?: string;
  artistName?: string;
  duration?: number;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
}

export async function getLyricsForTrack(params: {
  videoId: string;
  title: string;
  artist: string;
  durationSec?: number;
}): Promise<LyricsResult> {
  const cacheKey = `${params.videoId}`;
  const cached = storageService.getCachedLyrics(cacheKey);
  if (cached) return cached;

  const cleanTitle = cleanTrackTitle(params.title);
  const cleanArtist = cleanArtistName(params.artist);
  const dur = Math.round(params.durationSec ?? 0);

  // 1) Try LRCLIB exact match
  const exactQs = new URLSearchParams({
    track_name: cleanTitle,
    artist_name: cleanArtist,
  });
  if (dur > 0) exactQs.set('duration', String(dur));
  let hit = (await fetchJsonWithTimeout(`https://lrclib.net/api/get?${exactQs}`)) as LrcLibItem | null;

  // 2) Fallback to LRCLIB search for slightly different titles/artists
  if (!hit?.syncedLyrics) {
    const searchQs = new URLSearchParams({
      q: `${cleanArtist} ${cleanTitle}`.trim(),
    });
    const list = (await fetchJsonWithTimeout(`https://lrclib.net/api/search?${searchQs}`)) as
      | LrcLibItem[]
      | null;
    if (Array.isArray(list) && list.length > 0) {
      const scored = list
        .map((item) => {
          let score = 0;
          if (item.syncedLyrics) score += 50;
          if (item.plainLyrics) score += 10;
          if (dur > 0 && typeof item.duration === 'number') {
            const diff = Math.abs(item.duration - dur);
            if (diff <= 3) score += 30;
            else if (diff <= 10) score += 15;
            else if (diff > 30) score -= 20;
          }
          if (item.trackName && item.trackName.toLowerCase().includes(cleanTitle.toLowerCase())) {
            score += 15;
          }
          return { item, score };
        })
        .sort((a, b) => b.score - a.score);
      if (!hit || (scored[0]?.item.syncedLyrics && !hit.syncedLyrics)) {
        hit = scored[0]?.item ?? hit;
      }
    }
  }

  if (hit?.syncedLyrics) {
    const hasWordTimings = /<\d{1,2}:\d{2}(?:\.\d{1,3})?>/.test(hit.syncedLyrics);
    const lines = parseSyncedLrcToKaraoke(hit.syncedLyrics, dur);
    if (lines.length > 0) {
      const result: LyricsResult = {
        source: 'lrclib',
        synced: true,
        hasWordTimings,
        lines,
        plainText: hit.plainLyrics || lines.filter((l) => l.text).map((l) => l.text).join('\n'),
      };
      storageService.saveCachedLyrics(cacheKey, result);
      return result;
    }
  }

  if (hit?.plainLyrics) {
    const lines = plainTextToLyricsLines(hit.plainLyrics);
    const result: LyricsResult = {
      source: 'lrclib',
      synced: false,
      hasWordTimings: false,
      lines,
      plainText: hit.plainLyrics,
    };
    storageService.saveCachedLyrics(cacheKey, result);
    return result;
  }

  // 3) Fallback to YouTube Music native lyrics via InnerTube MPLYt_...
  try {
    const next = await ytmApi.getQueueAndLyrics(params.videoId);
    if (next.lyricsBrowseId) {
      const plain = await ytmApi.getYtmLyrics(next.lyricsBrowseId);
      if (plain) {
        const lines = plain
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((text) => ({ startTime: 0, endTime: 0, text, words: [] }));
        const result: LyricsResult = {
          source: 'ytm',
          synced: false,
          hasWordTimings: false,
          lines,
          plainText: plain,
        };
        storageService.saveCachedLyrics(cacheKey, result);
        return result;
      }
    }
  } catch {
    // ignore fallback failure
  }

  const none: LyricsResult = {
    source: 'none',
    synced: false,
    hasWordTimings: false,
    lines: [],
    plainText: '',
  };
  storageService.saveCachedLyrics(cacheKey, none);
  return none;
}

export async function translateLyricsLines(videoId: string, lines: string[]): Promise<string[]> {
  if (!lines.length) return [];
  const cacheKey = `ru:${videoId}`;
  const cached = storageService.getCachedTranslation(cacheKey);
  if (cached && cached.length === lines.length) return cached;

  // Preserve empty/instrumental indices while translating only non-empty text lines
  const nonEmptyIndices: number[] = [];
  const nonEmptyTexts: string[] = [];
  lines.forEach((txt, idx) => {
    const clean = txt.trim();
    if (clean) {
      nonEmptyIndices.push(idx);
      nonEmptyTexts.push(clean);
    }
  });

  if (nonEmptyTexts.length === 0) return lines.map(() => '');

  const out = lines.map(() => '');
  const chunkSize = 18;

  try {
    for (let start = 0; start < nonEmptyTexts.length; start += chunkSize) {
      const slice = nonEmptyTexts.slice(start, start + chunkSize);
      const joined = slice.join('\n');
      const url =
        `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=ru&dt=t&q=${encodeURIComponent(joined)}`;
      const json = (await fetchJsonWithTimeout(url, 8000)) as unknown[] | null;
      if (!Array.isArray(json) || !Array.isArray(json[0])) continue;
      const fullTranslated = (json[0] as Array<[string, string]>)
        .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
        .join('');
      const translatedLines = fullTranslated.split('\n');
      for (let i = 0; i < slice.length; i++) {
        const targetIdx = nonEmptyIndices[start + i];
        const tr = (translatedLines[i] || '').trim();
        // Skip duplicate echo when song is already in Russian
        out[targetIdx] = tr.toLowerCase() === slice[i].toLowerCase() ? '' : tr;
      }
    }
    storageService.saveCachedTranslation(cacheKey, out);
  } catch {
    // Graceful empty fallback if translation endpoint unavailable
  }

  return out;
}

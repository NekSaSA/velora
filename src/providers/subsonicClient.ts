import type { AlbumSummary, PlaylistSummary, Track } from '../../electron/services/types';

export interface SubsonicConfig {
  url: string;
  username: string;
  password: string;
}

/* Compact RFC 1321 MD5 for Subsonic token auth (t = md5(password + salt)) */
export function md5Hex(input: string): string {
  const utf8 = unescape(encodeURIComponent(input));
  const n = utf8.length;
  const words: number[] = [];
  for (let i = 0; i < n; i++) {
    words[i >> 2] = (words[i >> 2] || 0) | (utf8.charCodeAt(i) << ((i % 4) * 8));
  }
  words[n >> 2] = (words[n >> 2] || 0) | (0x80 << ((n % 4) * 8));
  const bitLen = n * 8;
  const paddedLen = (((n + 8) >> 6) + 1) << 4;
  while (words.length < paddedLen) words.push(0);
  words[paddedLen - 2] = bitLen >>> 0;
  words[paddedLen - 1] = Math.floor(bitLen / 0x100000000) >>> 0;

  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K: number[] = [];
  for (let i = 0; i < 64; i++) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let i = 0; i < words.length; i += 16) {
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let j = 0; j < 64; j++) {
      let F = 0;
      let g = 0;
      if (j < 16) {
        F = (B & C) | (~B & D);
        g = j;
      } else if (j < 32) {
        F = (D & B) | (~D & C);
        g = (5 * j + 1) % 16;
      } else if (j < 48) {
        F = B ^ C ^ D;
        g = (3 * j + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * j) % 16;
      }
      F = (F + A + K[j] + (words[i + g] | 0)) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + ((F << s[j]) | (F >>> (32 - s[j])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const toHexLE = (num: number) => {
    let hex = '';
    for (let b = 0; b < 4; b++) {
      hex += ((num >>> (b * 8)) & 0xff).toString(16).padStart(2, '0');
    }
    return hex;
  };
  return toHexLE(a0) + toHexLE(b0) + toHexLE(c0) + toHexLE(d0);
}

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function generateSalt(): string {
  const bytes = new Uint8Array(9);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function buildSubsonicUrl(
  cfg: SubsonicConfig,
  endpoint: string,
  extraParams?: Record<string, string | number>,
  salt?: string
): string {
  const baseUri = new URL(cfg.url);
  if (baseUri.protocol !== 'https:' && baseUri.protocol !== 'http:') {
    throw new Error('Subsonic URL must use http:// or https://');
  }
  const cleanSalt = salt || generateSalt();
  const token = md5Hex(cfg.password + cleanSalt);
  const basePath = baseUri.pathname.replace(/\/+$/, '');
  const u = new URL(`${baseUri.origin}${basePath}/rest/${endpoint.replace(/^\/+/, '')}`);
  u.searchParams.set('u', cfg.username);
  u.searchParams.set('t', token);
  u.searchParams.set('s', cleanSalt);
  u.searchParams.set('v', '1.16.1');
  u.searchParams.set('c', 'Velora');
  u.searchParams.set('f', 'json');
  if (extraParams) {
    for (const [k, v] of Object.entries(extraParams)) {
      u.searchParams.set(k, String(v));
    }
  }
  return u.toString();
}

function toArray<T>(val: T | T[] | undefined | null): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

export function parseSubsonicSongs(raw: unknown, cfg: SubsonicConfig): Track[] {
  const root = (raw as { 'subsonic-response'?: Record<string, any> })?.['subsonic-response'];
  const list = toArray<any>(
    root?.randomSongs?.song ||
    root?.searchResult3?.song ||
    root?.album?.song ||
    root?.playlist?.entry
  );
  return list
    .filter((s) => s && s.id)
    .map((s) => {
      const id = String(s.id);
      const cover = s.coverArt
        ? buildSubsonicUrl(cfg, 'getCoverArt.view', { id: String(s.coverArt), size: 500 })
        : '';
      const streamUrl = buildSubsonicUrl(cfg, 'stream.view', { id });
      const dur = Number(s.duration) || 0;
      const mm = Math.floor(dur / 60);
      const ss = String(Math.floor(dur % 60)).padStart(2, '0');
      return {
        videoId: `nav:${id}`,
        title: String(s.title || 'Untitled'),
        artists: [{ name: String(s.artist || 'Unknown Artist'), id: s.artistId ? `nav:${s.artistId}` : undefined }],
        album: s.album ? { name: String(s.album), id: s.albumId ? `nav:${s.albumId}` : undefined } : undefined,
        durationSec: dur,
        durationText: `${mm}:${ss}`,
        thumbnail: cover,
        streamUrl,
        source: 'navidrome',
      } satisfies Track;
    });
}

export function parseSubsonicAlbums(raw: unknown, cfg: SubsonicConfig): AlbumSummary[] {
  const root = (raw as { 'subsonic-response'?: Record<string, any> })?.['subsonic-response'];
  const list = toArray<any>(root?.albumList2?.album || root?.searchResult3?.album);
  return list
    .filter((a) => a && a.id)
    .map((a) => ({
      browseId: `nav:${a.id}`,
      title: String(a.name || a.title || 'Album'),
      artist: String(a.artist || ''),
      year: a.year ? String(a.year) : undefined,
      thumbnail: a.coverArt
        ? buildSubsonicUrl(cfg, 'getCoverArt.view', { id: String(a.coverArt), size: 400 })
        : '',
    }));
}

export function parseSubsonicPlaylists(raw: unknown, cfg: SubsonicConfig): PlaylistSummary[] {
  const root = (raw as { 'subsonic-response'?: Record<string, any> })?.['subsonic-response'];
  const list = toArray<any>(root?.playlists?.playlist);
  return list
    .filter((p) => p && p.id)
    .map((p) => ({
      browseId: `nav:${p.id}`,
      playlistId: String(p.id),
      title: String(p.name || 'Playlist'),
      subtitle: p.songCount ? `${p.songCount} tracks` : '',
      thumbnail: p.coverArt
        ? buildSubsonicUrl(cfg, 'getCoverArt.view', { id: String(p.coverArt), size: 400 })
        : '',
      isEditable: false,
    }));
}

import type {
  AlbumDetail,
  AlbumSummary,
  ArtistDetail,
  ArtistSummary,
  HomeData,
  LyricsResult,
  MediaCardItem,
  SearchResults,
  Shelf,
  Track,
} from '../../electron/services/types';
import {
  cleanArtistName,
  cleanTrackTitle,
  parseSyncedLrcToKaraoke,
  plainTextToLyricsLines,
} from '../providers/lyricsCore';
import {
  buildSubsonicUrl,
  isSafeHttpUrl,
  parseSubsonicSongs,
  type SubsonicConfig,
} from '../providers/subsonicClient';

export type StandaloneStorefront = 'de' | 'us' | 'gb' | 'fr' | 'pl' | 'ua' | 'kz' | 'jp';
export type MobileLang = 'ru' | 'en';
export type StreamSourceKind = 'full' | 'radio' | 'local' | 'navidrome' | 'preview' | 'none';

export interface MobileAlbumSummary extends AlbumSummary {
  artistId?: string;
}

export interface MobileMediaCardItem extends MediaCardItem {
  artistId?: string;
  previewUrl?: string;
  streamUrl?: string;
  source?: Track['source'];
}

export interface LocalPlaylist {
  id: string;
  title: string;
  tracks: Track[];
  createdAt: number;
}

export interface RadioStationItem {
  id: string;
  name: string;
  streamUrl: string;
  favicon: string;
  country: string;
  tags: string;
  bitrate: number;
  votes: number;
}

export interface ResolvedStream {
  url: string;
  source: StreamSourceKind;
  youtubeVideoId?: string;
  isLive?: boolean;
}

export interface StandalonePersistedState {
  likedTracks: Track[];
  historyTracks: Track[];
  customPlaylists: LocalPlaylist[];
  storefront: StandaloneStorefront;
  showRomanization: boolean;
  lang: MobileLang;
  navidrome: SubsonicConfig;
  bridgeUrl: string;
}

export const STOREFRONTS: Array<{ code: StandaloneStorefront; label: string }> = [
  { code: 'de', label: 'Germany (DE)' },
  { code: 'us', label: 'United States (US)' },
  { code: 'gb', label: 'United Kingdom (GB)' },
  { code: 'fr', label: 'France (FR)' },
  { code: 'pl', label: 'Poland (PL)' },
  { code: 'ua', label: 'Ukraine (UA)' },
  { code: 'kz', label: 'Kazakhstan (KZ)' },
  { code: 'jp', label: 'Japan (JP)' },
];

export const DEFAULT_MOBILE_STATE: StandalonePersistedState = {
  likedTracks: [],
  historyTracks: [],
  customPlaylists: [],
  storefront: 'de',
  showRomanization: false,
  lang: 'ru',
  navidrome: { url: '', username: '', password: '' },
  bridgeUrl: '',
};

const STORAGE_KEY = 'velora_ios_state_v1';
const IDB_NAME = 'velora_ios_tracks';
const IDB_STORE = 'tracks';
const IDB_VERSION = 1;

const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.tokhmi.xyz',
  'https://pipedapi.moomoo.me',
  'https://api.piped.yt',
];

const INVIDIOUS_INSTANCES = [
  'https://inv.nadeko.net',
  'https://yewtu.be',
  'https://invidious.nerdvpn.de',
];

const RADIO_MIRRORS = [
  'https://de1.api.radio-browser.info',
  'https://fr1.api.radio-browser.info',
  'https://at1.api.radio-browser.info',
];

const CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
const catalogCache = new Map<string, { at: number; value: unknown }>();
const resolvedStreamCache = new Map<string, ResolvedStream>();
const MAX_BLOB_URLS = 4;
const blobUrlCache = new Map<string, string>();

// ---------------------------------------------------------------------------
// Mode detection & URL helpers (pure, unit-testable)
// ---------------------------------------------------------------------------

export function isLanOrLocalHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  if (!h || h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]') return true;
  if (h.endsWith('.local')) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  return false;
}

export function shouldUseStandaloneMode(
  hostname: string,
  protocol: string,
  bridgeUrl = ''
): boolean {
  if (bridgeUrl.trim().length > 0) return false;
  const h = hostname.trim().toLowerCase();
  if (h === 'github.io' || h.endsWith('.github.io')) return true;
  if (protocol === 'https:' && !isLanOrLocalHostname(h)) return true;
  return false;
}

export function normalizeBridgeUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return isSafeHttpUrl(trimmed) ? trimmed : '';
}

export function upscaleItunesArtwork(url?: string, size = 600): string {
  if (!url || typeof url !== 'string') return '';
  const safe = url.trim().replace(/^http:\/\//i, 'https://');
  return safe.replace(/\/\d+x\d+bb(\.(?:jpg|jpeg|webp|png))$/i, `/${size}x${size}bb.jpg`);
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function splitArtistNames(raw?: string): string[] {
  if (!raw) return [];
  const parts = raw
    .split(/(?:,\s*|\s+&\s+|\s+feat\.\s+|\s+ft\.\s+|\s+×\s+)/i)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts : [raw.trim()].filter(Boolean);
}

// ---------------------------------------------------------------------------
// Pure normalizers (exported for unit tests)
// ---------------------------------------------------------------------------

export function normalizeItunesTrack(item: any): Track | null {
  if (!item || !item.trackId || !item.trackName) return null;
  const durationSec = Math.max(0, Math.round((Number(item.trackTimeMillis) || 0) / 1000));
  const art = upscaleItunesArtwork(item.artworkUrl100 || item.artworkUrl60, 600);
  const artistName = String(item.artistName || 'Unknown Artist').trim();
  const artistId = item.artistId ? `itunes:${String(item.artistId)}` : undefined;
  const albumId = item.collectionId ? `itunes:${String(item.collectionId)}` : undefined;
  return {
    videoId: `itunes:${String(item.trackId)}`,
    catalogId: String(item.trackId),
    title: String(item.trackName).trim(),
    artists: [{ name: artistName, id: artistId }],
    album: item.collectionName
      ? { name: String(item.collectionName).trim(), id: albumId }
      : undefined,
    durationSec,
    durationText: formatDuration(durationSec),
    thumbnail: art,
    previewUrl: typeof item.previewUrl === 'string' && item.previewUrl.startsWith('http')
      ? item.previewUrl.replace(/^http:\/\//i, 'https://')
      : undefined,
    isExplicit: item.trackExplicitness === 'explicit',
    source: 'apple',
    provider: 'apple',
  };
}

export function normalizeItunesAlbum(item: any): MobileAlbumSummary | null {
  if (!item || !item.collectionId || !(item.collectionName || item.title)) return null;
  const yearMatch = typeof item.releaseDate === 'string' ? item.releaseDate.match(/^\d{4}/) : null;
  return {
    browseId: `itunes:${String(item.collectionId)}`,
    title: String(item.collectionName || item.title).trim(),
    artist: String(item.artistName || '').trim(),
    artistId: item.artistId ? `itunes:${String(item.artistId)}` : undefined,
    year: yearMatch ? yearMatch[0] : undefined,
    thumbnail: upscaleItunesArtwork(item.artworkUrl100 || item.artworkUrl60, 600),
  };
}

export function normalizeItunesArtist(item: any): ArtistSummary | null {
  if (!item || !item.artistId || !item.artistName) return null;
  return {
    browseId: `itunes:${String(item.artistId)}`,
    name: String(item.artistName).trim(),
    subscribers: item.primaryGenreName ? String(item.primaryGenreName) : undefined,
    thumbnail: upscaleItunesArtwork(item.artworkUrl100 || item.artworkUrl60, 600),
  };
}

export function normalizeRadioStation(item: any): RadioStationItem | null {
  if (!item || !item.stationuuid) return null;
  const stream = String(item.url_resolved || item.url || '').trim();
  if (!isSafeHttpUrl(stream)) return null;
  const name = String(item.name || '').trim();
  if (!name) return null;
  const rawFavicon = typeof item.favicon === 'string' ? item.favicon.trim() : '';
  const favicon = rawFavicon.startsWith('https://') ? rawFavicon : '';
  return {
    id: String(item.stationuuid),
    name,
    streamUrl: stream,
    favicon,
    country: String(item.countrycode || item.country || '').trim(),
    tags: String(item.tags || '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 2)
      .join(' · '),
    bitrate: Number(item.bitrate) || 0,
    votes: Number(item.votes) || 0,
  };
}

export function extractPipedAudioStream(data: any): string | null {
  const streams: any[] = Array.isArray(data?.audioStreams) ? data.audioStreams : [];
  if (!streams.length) return null;
  const iosFriendly = streams
    .filter((s) => {
      const url = String(s?.url || '');
      const mime = String(s?.mimeType || '').toLowerCase();
      const fmt = String(s?.format || '').toLowerCase();
      if (!isSafeHttpUrl(url)) return false;
      return mime.includes('mp4') || mime.includes('aac') || mime.includes('mpeg') || fmt === 'm4a';
    })
    .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
  return iosFriendly[0]?.url ? String(iosFriendly[0].url) : null;
}

export function extractInvidiousAudioStream(data: any): string | null {
  const adaptive: any[] = Array.isArray(data?.adaptiveFormats) ? data.adaptiveFormats : [];
  const audioOnly = adaptive
    .filter((f) => {
      const url = String(f?.url || '');
      const type = String(f?.type || '').toLowerCase();
      return isSafeHttpUrl(url) && type.startsWith('audio/mp4');
    })
    .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
  if (audioOnly[0]?.url) return String(audioOnly[0].url);

  const muxed: any[] = Array.isArray(data?.formatStreams) ? data.formatStreams : [];
  const mp4 = muxed.find((f) => isSafeHttpUrl(String(f?.url || '')) && String(f?.container || '').toLowerCase() === 'mp4');
  return mp4?.url ? String(mp4.url) : null;
}

export function extractPipedVideoId(data: any): string | null {
  const items: any[] = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
  for (const item of items) {
    const rawUrl = String(item?.url || '');
    const m = rawUrl.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
    if (m) return m[1];
  }
  return null;
}

export function extractInvidiousVideoId(data: any): string | null {
  const items: any[] = Array.isArray(data) ? data : [];
  for (const item of items) {
    const id = String(item?.videoId || '');
    if (/^[a-zA-Z0-9_-]{11}$/.test(id)) return id;
  }
  return null;
}

export function isYouTubeId(id?: string): boolean {
  return Boolean(id && /^[a-zA-Z0-9_-]{11}$/.test(id));
}

// ---------------------------------------------------------------------------
// Fetch helpers with fast timeout
// ---------------------------------------------------------------------------

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 6000): Promise<T> {
  const ctrl = new AbortController();
  const timer = globalThis.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function cachedFetch<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const hit = catalogCache.get(key);
  if (hit && Date.now() - hit.at < CATALOG_CACHE_TTL_MS) {
    return hit.value as T;
  }
  const value = await loader();
  catalogCache.set(key, { at: Date.now(), value });
  return value;
}

// ---------------------------------------------------------------------------
// PC Bridge probe (skipped in 0ms on *.github.io / public HTTPS)
// ---------------------------------------------------------------------------

export async function probePcBridge(bridgeUrl: string, timeoutMs = 1500): Promise<HomeData | null> {
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  const proto = typeof window !== 'undefined' ? window.location.protocol : 'https:';
  const cleanBridge = normalizeBridgeUrl(bridgeUrl);
  if (shouldUseStandaloneMode(host, proto, cleanBridge)) return null;
  try {
    const url = cleanBridge ? `${cleanBridge}/api/home` : '/api/home';
    return await fetchJsonWithTimeout<HomeData>(url, timeoutMs);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Apple iTunes Search & Lookup (CORS-native, $0)
// ---------------------------------------------------------------------------

async function itunesSearch(
  term: string,
  storefront: StandaloneStorefront,
  entity: 'song' | 'album' | 'musicArtist',
  limit = 20
): Promise<any[]> {
  const qs = new URLSearchParams({
    term,
    country: storefront,
    media: 'music',
    entity,
    limit: String(limit),
  });
  const key = `itunes:search:${qs.toString()}`;
  return cachedFetch(key, async () => {
    const data = await fetchJsonWithTimeout<{ results?: any[] }>(
      `https://itunes.apple.com/search?${qs.toString()}`,
      8000
    );
    return Array.isArray(data.results) ? data.results : [];
  });
}

async function itunesLookup(
  id: string,
  storefront: StandaloneStorefront,
  entity?: 'song' | 'album',
  limit = 40
): Promise<any[]> {
  const qs = new URLSearchParams({ id, country: storefront });
  if (entity) {
    qs.set('entity', entity);
    qs.set('limit', String(limit));
  }
  const key = `itunes:lookup:${qs.toString()}`;
  return cachedFetch(key, async () => {
    const data = await fetchJsonWithTimeout<{ results?: any[] }>(
      `https://itunes.apple.com/lookup?${qs.toString()}`,
      8000
    );
    return Array.isArray(data.results) ? data.results : [];
  });
}

function trackToCard(t: Track): MobileMediaCardItem {
  return {
    id: t.videoId,
    kind: 'track',
    title: t.title,
    subtitle: t.artists.map((a) => a.name).join(', '),
    thumbnail: t.thumbnail,
    videoId: t.videoId,
    artists: t.artists,
    artistId: t.artists[0]?.id,
    durationSec: t.durationSec,
    durationText: t.durationText,
    previewUrl: t.previewUrl,
    streamUrl: t.streamUrl,
    source: t.source,
  };
}

function albumToCard(a: MobileAlbumSummary): MobileMediaCardItem {
  return {
    id: a.browseId,
    kind: 'album',
    title: a.title,
    subtitle: a.artist,
    thumbnail: a.thumbnail,
    browseId: a.browseId,
    artistId: a.artistId,
    artists: a.artist ? [{ name: a.artist, id: a.artistId }] : [],
  };
}

function dedupeTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const t of tracks) {
    if (seen.has(t.videoId)) continue;
    seen.add(t.videoId);
    out.push(t);
  }
  return out;
}

export async function fetchItunesHome(
  storefront: StandaloneStorefront,
  lang: MobileLang
): Promise<HomeData> {
  const ru = lang === 'ru';
  const [trendingRaw, albumsRaw, hiphopRaw, electronicRaw, indieRaw] = await Promise.all([
    itunesSearch('top hits 2025', storefront, 'song', 24).catch(() => []),
    itunesSearch('pop album 2025', storefront, 'album', 18).catch(() => []),
    itunesSearch('hip hop hits', storefront, 'song', 16).catch(() => []),
    itunesSearch('electronic dance', storefront, 'song', 16).catch(() => []),
    itunesSearch('indie rock', storefront, 'song', 16).catch(() => []),
  ]);

  const trending = dedupeTracks(trendingRaw.map(normalizeItunesTrack).filter(Boolean) as Track[]);
  const albums = albumsRaw.map(normalizeItunesAlbum).filter(Boolean) as MobileAlbumSummary[];
  const hiphop = dedupeTracks(hiphopRaw.map(normalizeItunesTrack).filter(Boolean) as Track[]);
  const electronic = dedupeTracks(electronicRaw.map(normalizeItunesTrack).filter(Boolean) as Track[]);
  const indie = dedupeTracks(indieRaw.map(normalizeItunesTrack).filter(Boolean) as Track[]);

  const shelves: Shelf[] = [];
  if (trending.length) {
    shelves.push({
      id: 'ios-trending',
      title: ru ? 'Популярные треки' : 'Trending Songs',
      layout: 'hero',
      items: trending.slice(0, 14).map(trackToCard),
    });
  }
  if (albums.length) {
    shelves.push({
      id: 'ios-albums',
      title: ru ? 'Новые альбомы' : 'Top Albums',
      layout: 'carousel',
      items: albums.slice(0, 14).map(albumToCard),
    });
  }
  if (hiphop.length) {
    shelves.push({
      id: 'ios-hiphop',
      title: ru ? 'Хип-хоп' : 'Hip-Hop',
      layout: 'carousel',
      items: hiphop.slice(0, 12).map(trackToCard),
    });
  }
  if (electronic.length) {
    shelves.push({
      id: 'ios-electronic',
      title: ru ? 'Электроника' : 'Electronic',
      layout: 'carousel',
      items: electronic.slice(0, 12).map(trackToCard),
    });
  }
  if (indie.length) {
    shelves.push({
      id: 'ios-indie',
      title: ru ? 'Инди и рок' : 'Indie & Rock',
      layout: 'carousel',
      items: indie.slice(0, 12).map(trackToCard),
    });
  }

  return {
    shelves,
    likedTracks: trending.slice(0, 20),
    authenticated: false,
  };
}

export async function searchItunes(
  query: string,
  storefront: StandaloneStorefront,
  filter = 'all'
): Promise<SearchResults> {
  const q = query.trim();
  if (!q) {
    return { query: '', tracks: [], albums: [], artists: [], playlists: [], videos: [] };
  }
  const wantSongs = filter === 'all' || filter === 'songs';
  const wantAlbums = filter === 'all' || filter === 'albums';
  const wantArtists = filter === 'all' || filter === 'artists';

  const [songsRaw, albumsRaw, artistsRaw] = await Promise.all([
    wantSongs ? itunesSearch(q, storefront, 'song', 25).catch(() => []) : Promise.resolve([]),
    wantAlbums ? itunesSearch(q, storefront, 'album', 14).catch(() => []) : Promise.resolve([]),
    wantArtists ? itunesSearch(q, storefront, 'musicArtist', 12).catch(() => []) : Promise.resolve([]),
  ]);

  const tracks = dedupeTracks(songsRaw.map(normalizeItunesTrack).filter(Boolean) as Track[]);
  const albums = albumsRaw.map(normalizeItunesAlbum).filter(Boolean) as MobileAlbumSummary[];
  const artists = (artistsRaw.map(normalizeItunesArtist).filter(Boolean) as ArtistSummary[]).map((ar) => {
    if (ar.thumbnail) return ar;
    const matchAlbum = albums.find((al) => al.artistId === ar.browseId || al.artist.toLowerCase() === ar.name.toLowerCase());
    const matchTrack = tracks.find((t) => t.artists.some((a) => a.id === ar.browseId || a.name.toLowerCase() === ar.name.toLowerCase()));
    return { ...ar, thumbnail: matchAlbum?.thumbnail || matchTrack?.thumbnail || '' };
  });

  return {
    query: q,
    tracks,
    albums,
    artists,
    playlists: [],
    videos: [],
  };
}

export async function fetchItunesAlbumDetail(
  browseId: string,
  storefront: StandaloneStorefront
): Promise<AlbumDetail | null> {
  const numericId = browseId.replace(/^itunes:/, '').trim();
  if (!/^\d+$/.test(numericId)) return null;
  const results = await itunesLookup(numericId, storefront, 'song', 100);
  if (!results.length) return null;
  const col = results.find((r) => r.wrapperType === 'collection') || results[0];
  const tracks = results
    .filter((r) => r.wrapperType === 'track' || (r.kind === 'song' && r.trackId))
    .map(normalizeItunesTrack)
    .filter(Boolean) as Track[];
  const yearMatch = typeof col.releaseDate === 'string' ? col.releaseDate.match(/^\d{4}/) : null;
  const art = upscaleItunesArtwork(col.artworkUrl100 || col.artworkUrl60, 600);
  return {
    browseId: `itunes:${numericId}`,
    title: String(col.collectionName || col.title || 'Album'),
    artists: [{ name: String(col.artistName || 'Unknown Artist'), id: col.artistId ? `itunes:${col.artistId}` : undefined }],
    year: yearMatch ? yearMatch[0] : undefined,
    thumbnail: art || tracks[0]?.thumbnail || '',
    tracks,
  };
}

export async function fetchItunesArtistDetail(
  browseId: string,
  storefront: StandaloneStorefront
): Promise<ArtistDetail | null> {
  let numericId = '';
  let fallbackName = '';

  if (browseId.startsWith('lookup:')) {
    const rawLookup = browseId.slice('lookup:'.length);
    try {
      fallbackName = decodeURIComponent(rawLookup).trim();
    } catch {
      fallbackName = rawLookup.trim();
    }
    if (!fallbackName) return null;
    const matchedArtists = await itunesSearch(fallbackName, storefront, 'musicArtist', 8).catch(() => []);
    const lower = fallbackName.toLowerCase();
    const exact = matchedArtists.find((a) => String(a.artistName || '').trim().toLowerCase() === lower);
    const chosen = exact || matchedArtists[0];
    if (chosen?.artistId) numericId = String(chosen.artistId);
  } else {
    numericId = browseId.replace(/^itunes:/, '').trim();
  }

  if (numericId && /^\d+$/.test(numericId)) {
    const [songRows, albumRows] = await Promise.all([
      itunesLookup(numericId, storefront, 'song', 25).catch(() => []),
      itunesLookup(numericId, storefront, 'album', 20).catch(() => []),
    ]);
    const artistRow = songRows.find((r) => r.wrapperType === 'artist') || albumRows.find((r) => r.wrapperType === 'artist');
    const topTracks = dedupeTracks(
      songRows
        .filter((r) => r.wrapperType === 'track' || r.kind === 'song')
        .map(normalizeItunesTrack)
        .filter(Boolean) as Track[]
    );
    const albums = albumRows
      .filter((r) => r.wrapperType === 'collection' && r.collectionId)
      .map(normalizeItunesAlbum)
      .filter(Boolean) as MobileAlbumSummary[];
    const name = String(artistRow?.artistName || topTracks[0]?.artists[0]?.name || albums[0]?.artist || fallbackName || 'Artist');
    const thumbnail = albums[0]?.thumbnail || topTracks[0]?.thumbnail || '';
    if (topTracks.length || albums.length || artistRow) {
      return {
        browseId: `itunes:${numericId}`,
        name,
        subscribers: artistRow?.primaryGenreName ? String(artistRow.primaryGenreName) : undefined,
        thumbnail,
        topTracks,
        albums,
        singles: [],
        relatedArtists: [],
      };
    }
  }

  // Synthesize rich fallback page when no catalog artist ID exists
  if (fallbackName) {
    const [songRows, albumRows] = await Promise.all([
      itunesSearch(fallbackName, storefront, 'song', 20).catch(() => []),
      itunesSearch(fallbackName, storefront, 'album', 12).catch(() => []),
    ]);
    const topTracks = dedupeTracks(songRows.map(normalizeItunesTrack).filter(Boolean) as Track[]);
    const albums = albumRows.map(normalizeItunesAlbum).filter(Boolean) as MobileAlbumSummary[];
    return {
      browseId: `lookup:${fallbackName}`,
      name: fallbackName,
      thumbnail: albums[0]?.thumbnail || topTracks[0]?.thumbnail || '',
      topTracks,
      albums,
      singles: [],
      relatedArtists: [],
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Full-length cloud audio & YouTube videoId resolver (Piped / Invidious race)
// ---------------------------------------------------------------------------

function buildTrackSearchQuery(track: Track): string {
  const artist = cleanArtistName(track.artists.map((a) => a.name).join(', '));
  const title = cleanTrackTitle(track.title);
  return `${artist} ${title}`.trim();
}

async function fetchPipedVideoId(base: string, q: string, signal: AbortSignal): Promise<string> {
  const res = await fetch(`${base}/search?q=${encodeURIComponent(q)}&filter=music_songs`, { signal });
  if (!res.ok) throw new Error('piped search failed');
  const id = extractPipedVideoId(await res.json());
  if (!id) throw new Error('no piped videoId');
  return id;
}

async function fetchInvidiousVideoId(base: string, q: string, signal: AbortSignal): Promise<string> {
  const res = await fetch(`${base}/api/v1/search?q=${encodeURIComponent(q)}&type=video`, { signal });
  if (!res.ok) throw new Error('invidious search failed');
  const id = extractInvidiousVideoId(await res.json());
  if (!id) throw new Error('no invidious videoId');
  return id;
}

async function fetchPipedStream(base: string, videoId: string, signal: AbortSignal): Promise<string> {
  const res = await fetch(`${base}/streams/${encodeURIComponent(videoId)}`, { signal });
  if (!res.ok) throw new Error('piped stream failed');
  const url = extractPipedAudioStream(await res.json());
  if (!url) throw new Error('no m4a stream');
  return url;
}

async function fetchInvidiousStream(base: string, videoId: string, signal: AbortSignal): Promise<string> {
  const res = await fetch(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, { signal });
  if (!res.ok) throw new Error('invidious stream failed');
  const url = extractInvidiousAudioStream(await res.json());
  if (!url) throw new Error('no m4a stream');
  return url;
}

export async function findYouTubeVideoId(track: Track, timeoutMs = 3500): Promise<string | null> {
  if (isYouTubeId(track.videoId)) return track.videoId;
  const cached = resolvedStreamCache.get(track.videoId);
  if (cached?.youtubeVideoId) return cached.youtubeVideoId;

  const q = buildTrackSearchQuery(track);
  if (!q) return null;

  const ctrl = new AbortController();
  const timer = globalThis.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const tasks: Array<Promise<string>> = [
      ...PIPED_INSTANCES.map((b) => fetchPipedVideoId(b, q, ctrl.signal)),
      ...INVIDIOUS_INSTANCES.map((b) => fetchInvidiousVideoId(b, q, ctrl.signal)),
    ];
    return await Promise.any(tasks);
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timer);
    ctrl.abort();
  }
}

export async function resolveFullStream(track: Track, timeoutMs = 3500): Promise<ResolvedStream> {
  if (track.source === 'local' || track.videoId.startsWith('local:')) {
    const url = await getLocalTrackBlobUrl(track.videoId);
    return { url: url || '', source: url ? 'local' : 'none' };
  }
  if (track.source === 'navidrome' && track.streamUrl) {
    return { url: track.streamUrl, source: 'navidrome' };
  }
  if (track.source === 'radio' && track.streamUrl) {
    return { url: track.streamUrl, source: 'radio', isLive: true };
  }

  const cached = resolvedStreamCache.get(track.videoId);
  if (cached) return cached;

  const deadline = Date.now() + timeoutMs;
  const ytId = isYouTubeId(track.videoId)
    ? track.videoId
    : await findYouTubeVideoId(track, Math.max(1200, Math.floor(timeoutMs * 0.55)));

  const remaining = deadline - Date.now();
  if (ytId && remaining > 400) {
    const ctrl = new AbortController();
    const timer = globalThis.setTimeout(() => ctrl.abort(), remaining);
    try {
      const tasks: Array<Promise<string>> = [
        ...PIPED_INSTANCES.map((b) => fetchPipedStream(b, ytId, ctrl.signal)),
        ...INVIDIOUS_INSTANCES.map((b) => fetchInvidiousStream(b, ytId, ctrl.signal)),
      ];
      const streamUrl = await Promise.any(tasks);
      const resolved: ResolvedStream = { url: streamUrl, source: 'full', youtubeVideoId: ytId };
      resolvedStreamCache.set(track.videoId, resolved);
      return resolved;
    } catch {
      // Fall through cleanly to Apple AAC previewUrl
    } finally {
      globalThis.clearTimeout(timer);
      ctrl.abort();
    }
  }

  if (track.previewUrl) {
    return { url: track.previewUrl, source: 'preview', youtubeVideoId: ytId || undefined };
  }
  return { url: '', source: 'none', youtubeVideoId: ytId || undefined };
}

// ---------------------------------------------------------------------------
// Live Global Internet Radio (Radio Browser API, CORS-native)
// ---------------------------------------------------------------------------

function filterStationsForPage(rows: any[]): RadioStationItem[] {
  const isHttpsPage = typeof window !== 'undefined' && window.location.protocol === 'https:';
  const normalized = rows.map(normalizeRadioStation).filter(Boolean) as RadioStationItem[];
  const httpsOnly = isHttpsPage
    ? normalized.filter((s) => s.streamUrl.startsWith('https://'))
    : normalized;
  return httpsOnly.length ? httpsOnly : normalized;
}

export async function fetchTopRadioStations(limit = 40): Promise<RadioStationItem[]> {
  return cachedFetch(`radio:top:${limit}`, async () => {
    for (const mirror of RADIO_MIRRORS) {
      try {
        const rows = await fetchJsonWithTimeout<any[]>(
          `${mirror}/json/stations/topvote/${limit}?hidebroken=true`,
          6000
        );
        const parsed = filterStationsForPage(Array.isArray(rows) ? rows : []);
        if (parsed.length) return parsed;
      } catch {
        // try next mirror
      }
    }
    return [];
  });
}

export async function searchRadioStations(query: string, limit = 30): Promise<RadioStationItem[]> {
  const q = query.trim();
  if (!q) return fetchTopRadioStations(40);
  for (const mirror of RADIO_MIRRORS) {
    try {
      const rows = await fetchJsonWithTimeout<any[]>(
        `${mirror}/json/stations/search?name=${encodeURIComponent(q)}&limit=${limit}&hidebroken=true&order=votes&reverse=true`,
        6000
      );
      const parsed = filterStationsForPage(Array.isArray(rows) ? rows : []);
      if (parsed.length) return parsed;
    } catch {
      // try next mirror
    }
  }
  return [];
}

export function radioStationToTrack(station: RadioStationItem): Track {
  return {
    videoId: `radio:${station.id}`,
    title: station.name,
    artists: [{ name: station.tags || station.country || 'Internet Radio' }],
    durationSec: 0,
    durationText: 'LIVE',
    thumbnail: station.favicon,
    streamUrl: station.streamUrl,
    source: 'radio',
  };
}

// ---------------------------------------------------------------------------
// Offline iPhone Audio Files (IndexedDB: velora_ios_tracks)
// ---------------------------------------------------------------------------

interface StoredLocalRecord {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  mimeType: string;
  size: number;
  addedAt: number;
  blob: Blob;
}

function openTracksDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function parseFilenameMeta(filename: string): { title: string; artist: string } {
  const base = filename.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  const dashIdx = base.indexOf(' - ');
  if (dashIdx > 0) {
    return {
      artist: base.slice(0, dashIdx).trim(),
      title: base.slice(dashIdx + 3).trim(),
    };
  }
  return { title: base || 'Track', artist: 'Local File' };
}

function probeBlobDuration(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') return resolve(0);
    const url = URL.createObjectURL(blob);
    const audio = document.createElement('audio');
    const done = (sec: number) => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(sec) && sec > 0 ? Math.round(sec) : 0);
    };
    const timer = globalThis.setTimeout(() => done(0), 2500);
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      globalThis.clearTimeout(timer);
      done(audio.duration);
    };
    audio.onerror = () => {
      globalThis.clearTimeout(timer);
      done(0);
    };
    audio.src = url;
  });
}

function recordToTrack(rec: StoredLocalRecord): Track {
  return {
    videoId: rec.id,
    title: rec.title,
    artists: [{ name: rec.artist }],
    album: rec.album ? { name: rec.album } : undefined,
    durationSec: rec.durationSec,
    durationText: formatDuration(rec.durationSec),
    thumbnail: '',
    source: 'local',
    format: rec.mimeType.split('/')[1]?.toUpperCase() || 'AUDIO',
  };
}

export async function importLocalAudioFiles(files: FileList | File[]): Promise<Track[]> {
  const list = Array.from(files);
  if (!list.length) return [];
  const db = await openTracksDb();
  const created: Track[] = [];
  for (const file of list) {
    const meta = parseFilenameMeta(file.name);
    const durationSec = await probeBlobDuration(file);
    const id = `local:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const rec: StoredLocalRecord = {
      id,
      title: meta.title,
      artist: meta.artist,
      album: '',
      durationSec,
      mimeType: file.type || 'audio/mpeg',
      size: file.size,
      addedAt: Date.now(),
      blob: file,
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    created.push(recordToTrack(rec));
  }
  db.close();
  return created;
}

export async function listLocalTracks(): Promise<Track[]> {
  try {
    const db = await openTracksDb();
    const rows = await new Promise<StoredLocalRecord[]>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve((req.result as StoredLocalRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    rows.sort((a, b) => b.addedAt - a.addedAt);
    return rows.map(recordToTrack);
  } catch {
    return [];
  }
}

export async function deleteLocalTrack(videoId: string): Promise<void> {
  const existingUrl = blobUrlCache.get(videoId);
  if (existingUrl) {
    URL.revokeObjectURL(existingUrl);
    blobUrlCache.delete(videoId);
  }
  const db = await openTracksDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(videoId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function getLocalTrackBlobUrl(videoId: string): Promise<string | null> {
  const cached = blobUrlCache.get(videoId);
  if (cached) {
    // Refresh LRU position
    blobUrlCache.delete(videoId);
    blobUrlCache.set(videoId, cached);
    return cached;
  }
  try {
    const db = await openTracksDb();
    const rec = await new Promise<StoredLocalRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(videoId);
      req.onsuccess = () => resolve(req.result as StoredLocalRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!rec?.blob) return null;
    while (blobUrlCache.size >= MAX_BLOB_URLS) {
      const oldestKey = blobUrlCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestUrl = blobUrlCache.get(oldestKey);
      if (oldestUrl) URL.revokeObjectURL(oldestUrl);
      blobUrlCache.delete(oldestKey);
    }
    const url = URL.createObjectURL(rec.blob);
    blobUrlCache.set(videoId, url);
    return url;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Cloud Navidrome / Subsonic Server (reuses shared subsonicClient.ts)
// ---------------------------------------------------------------------------

export async function testNavidromeConnection(cfg: SubsonicConfig): Promise<boolean> {
  if (!cfg.url || !cfg.username || !cfg.password || !isSafeHttpUrl(cfg.url)) return false;
  try {
    const url = buildSubsonicUrl(cfg, 'ping.view');
    const data = await fetchJsonWithTimeout<{ 'subsonic-response'?: { status?: string } }>(url, 6000);
    return data?.['subsonic-response']?.status === 'ok';
  } catch {
    return false;
  }
}

export async function fetchNavidromeTracks(cfg: SubsonicConfig, query = ''): Promise<Track[]> {
  if (!cfg.url || !cfg.username || !cfg.password || !isSafeHttpUrl(cfg.url)) return [];
  try {
    const url = query.trim()
      ? buildSubsonicUrl(cfg, 'search3.view', { query: query.trim(), songCount: 60, albumCount: 0, artistCount: 0 })
      : buildSubsonicUrl(cfg, 'getRandomSongs.view', { size: 50 });
    const raw = await fetchJsonWithTimeout<unknown>(url, 8000);
    return parseSubsonicSongs(raw, cfg);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Synced Karaoke Lyrics via LRCLIB (CORS-native)
// ---------------------------------------------------------------------------

export async function fetchStandaloneLyrics(track: Track): Promise<LyricsResult> {
  const empty: LyricsResult = {
    source: 'none',
    synced: false,
    hasWordTimings: false,
    lines: [],
    plainText: '',
  };
  if (track.source === 'radio') return empty;

  const title = cleanTrackTitle(track.title);
  const artist = cleanArtistName(track.artists.map((a) => a.name).join(', '));
  if (!title) return empty;

  const toResult = (row: any): LyricsResult | null => {
    if (!row) return null;
    if (typeof row.syncedLyrics === 'string' && row.syncedLyrics.trim()) {
      const lines = parseSyncedLrcToKaraoke(row.syncedLyrics, track.durationSec || 0);
      if (lines.length) {
        return {
          source: 'lrclib',
          synced: true,
          hasWordTimings: lines.some((l) => l.words.length > 0),
          lines,
          plainText: row.plainLyrics || lines.map((l) => l.text).join('\n'),
        };
      }
    }
    if (typeof row.plainLyrics === 'string' && row.plainLyrics.trim()) {
      return {
        source: 'lrclib',
        synced: false,
        hasWordTimings: false,
        lines: plainTextToLyricsLines(row.plainLyrics),
        plainText: row.plainLyrics,
      };
    }
    return null;
  };

  try {
    const qs = new URLSearchParams({ track_name: title, artist_name: artist });
    if (track.durationSec > 0) qs.set('duration', String(Math.round(track.durationSec)));
    const exact = await fetchJsonWithTimeout<any>(`https://lrclib.net/api/get?${qs.toString()}`, 6000);
    const parsed = toResult(exact);
    if (parsed) return parsed;
  } catch {
    // fallback to search
  }

  try {
    const qs = new URLSearchParams({ q: `${artist} ${title}`.trim() });
    const rows = await fetchJsonWithTimeout<any[]>(`https://lrclib.net/api/search?${qs.toString()}`, 6000);
    if (Array.isArray(rows)) {
      const syncedRow = rows.find((r) => typeof r?.syncedLyrics === 'string' && r.syncedLyrics.trim());
      const parsed = toResult(syncedRow || rows[0]);
      if (parsed) return parsed;
    }
  } catch {
    // ignore
  }
  return empty;
}

// ---------------------------------------------------------------------------
// Persistent iPhone Library (localStorage)
// ---------------------------------------------------------------------------

const NAV_PASS_SESSION_KEY = 'velora_ios_nav_pass';

function sanitizePersistedTrack(t: Track): Track {
  if (t.source !== 'navidrome') return t;
  const stripToken = (u?: string) => (u && /[?&](?:t|s|p)=/i.test(u) ? undefined : u);
  return {
    ...t,
    streamUrl: stripToken(t.streamUrl),
    thumbnail: stripToken(t.thumbnail) || '',
  };
}

export function loadMobileState(): StandalonePersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MOBILE_STATE };
    const parsed = JSON.parse(raw) as Partial<StandalonePersistedState>;
    const validSf = STOREFRONTS.some((s) => s.code === parsed.storefront)
      ? (parsed.storefront as StandaloneStorefront)
      : 'de';
    let sessionPass = '';
    try {
      sessionPass = sessionStorage.getItem(NAV_PASS_SESSION_KEY) || '';
    } catch {
      sessionPass = '';
    }
    return {
      likedTracks: Array.isArray(parsed.likedTracks) ? parsed.likedTracks : [],
      historyTracks: Array.isArray(parsed.historyTracks) ? parsed.historyTracks.slice(0, 120) : [],
      customPlaylists: Array.isArray(parsed.customPlaylists) ? parsed.customPlaylists : [],
      storefront: validSf,
      showRomanization: Boolean(parsed.showRomanization),
      lang: parsed.lang === 'en' ? 'en' : 'ru',
      navidrome: {
        url: typeof parsed.navidrome?.url === 'string' ? parsed.navidrome.url : '',
        username: typeof parsed.navidrome?.username === 'string' ? parsed.navidrome.username : '',
        password: sessionPass,
      },
      bridgeUrl: typeof parsed.bridgeUrl === 'string' ? parsed.bridgeUrl : '',
    };
  } catch {
    return { ...DEFAULT_MOBILE_STATE };
  }
}

export function saveMobileState(state: StandalonePersistedState): void {
  try {
    try {
      if (state.navidrome?.password) {
        sessionStorage.setItem(NAV_PASS_SESSION_KEY, state.navidrome.password);
      } else {
        sessionStorage.removeItem(NAV_PASS_SESSION_KEY);
      }
    } catch {
      // ignore sessionStorage restrictions
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      ...state,
      likedTracks: state.likedTracks.map(sanitizePersistedTrack),
      historyTracks: state.historyTracks.slice(0, 120).map(sanitizePersistedTrack),
      customPlaylists: state.customPlaylists.map((pl) => ({
        ...pl,
        tracks: pl.tracks.map(sanitizePersistedTrack),
      })),
      navidrome: {
        url: state.navidrome?.url || '',
        username: state.navidrome?.username || '',
        password: '',
      },
    }));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

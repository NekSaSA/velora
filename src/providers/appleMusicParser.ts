import type {
  AlbumDetail,
  AlbumSummary,
  AppleStorefront,
  ArtistDetail,
  ArtistRef,
  ArtistSummary,
  HomeData,
  MediaCardItem,
  PlaylistDetail,
  PlaylistSummary,
  RadioStation,
  SearchResults,
  Shelf,
  Track,
} from '../../electron/services/types';

export interface AppleArtwork {
  url?: string;
  width?: number;
  height?: number;
}

export interface AppleResource {
  id: string;
  type: string;
  attributes?: Record<string, any>;
  relationships?: Record<string, { data?: AppleResource[] }>;
}

const VALID_STOREFRONTS = new Set(['de', 'us', 'gb', 'kz', 'tr', 'ua', 'pl', 'fr', 'jp']);

export function resolveStorefront(
  setting: AppleStorefront | undefined,
  accountStorefront?: string
): string {
  if (setting && setting !== 'auto' && VALID_STOREFRONTS.has(setting)) {
    return setting;
  }
  const acct = (accountStorefront || '').trim().toLowerCase().slice(0, 2);
  if (acct && /^[a-z]{2}$/.test(acct)) {
    return acct;
  }
  return 'de';
}

export function formatDurationText(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function upscaleAppleArtwork(art: AppleArtwork | undefined | null, size = 600): string {
  const url = art?.url;
  if (!url || typeof url !== 'string') return '';
  return url
    .replace(/\{w\}/g, String(size))
    .replace(/\{h\}/g, String(size))
    .replace(/\{f\}/g, 'jpg');
}

function getResourceId(item: AppleResource): { id: string; catalogId?: string; isLibrary: boolean } {
  const rawId = String(item?.id || '');
  const type = String(item?.type || '');
  const isLibrary =
    type.startsWith('library-') ||
    rawId.startsWith('i.') ||
    rawId.startsWith('l.') ||
    rawId.startsWith('p.');
  const catalogId =
    item?.attributes?.playParams?.catalogId ||
    (!isLibrary ? rawId : undefined);
  return { id: rawId, catalogId: catalogId ? String(catalogId) : undefined, isLibrary };
}

function mapAppleArtists(item: AppleResource, fallbackName: string): ArtistRef[] {
  const rels = Array.isArray(item?.relationships?.artists?.data)
    ? item.relationships!.artists!.data!.filter(Boolean)
    : [];
  const fb = (fallbackName || '').trim();
  if (rels.length === 0) {
    return fb ? [{ name: fb }] : [];
  }
  const allNamed = rels.every((r) => Boolean(r.attributes?.name));
  if (allNamed) {
    return rels.map((r) => ({
      name: String(r.attributes!.name),
      id: r.id ? String(r.id) : undefined,
    }));
  }
  if (rels.length === 1) {
    const name = String(rels[0].attributes?.name || fb || '');
    return name ? [{ name, id: rels[0].id ? String(rels[0].id) : undefined }] : [];
  }
  const splitParts = fb
    ? fb.split(/\s*(?:,\s+|\s+&\s+|\s+feat\.\s+|\s+ft\.\s+|\s+×\s+)\s*/i).filter(Boolean)
    : [];
  if (splitParts.length === rels.length) {
    return rels.map((r, idx) => ({
      name: String(r.attributes?.name || splitParts[idx]),
      id: r.id ? String(r.id) : undefined,
    }));
  }
  const mapped = rels
    .map((r, idx) => {
      const name = String(r.attributes?.name || (idx === 0 ? fb : '')).trim();
      return name ? { name, id: r.id ? String(r.id) : undefined } : null;
    })
    .filter(Boolean) as ArtistRef[];
  return mapped.length > 0 ? mapped : fb ? [{ name: fb }] : [];
}

export function normalizeAppleSong(item: AppleResource, artSize = 600): Track | null {
  if (!item || !item.id || !item.attributes) return null;
  const a = item.attributes;
  const durationMs = Number(a.durationInMillis || 0);
  const durationSec = Math.round(durationMs / 1000);
  const { id, catalogId, isLibrary } = getResourceId(item);
  const artistName = String(a.artistName || 'Неизвестный исполнитель');
  const artists = mapAppleArtists(item, artistName);
  const albumRel = item.relationships?.albums?.data?.[0];
  const previewUrl =
    Array.isArray(a.previews) && a.previews[0]?.url ? String(a.previews[0].url) : undefined;

  return {
    videoId: id,
    title: String(a.name || 'Без названия'),
    artists: artists.length > 0 ? artists : [{ name: artistName }],
    album: a.albumName
      ? { name: String(a.albumName), id: albumRel?.id ? String(albumRel.id) : undefined }
      : undefined,
    durationSec,
    durationText: durationSec > 0 ? formatDurationText(durationSec) : '0:00',
    thumbnail: upscaleAppleArtwork(a.artwork, artSize),
    isExplicit: a.contentRating === 'explicit',
    isVideo: item.type === 'music-videos',
    provider: 'apple',
    catalogId,
    isLibrary,
    previewUrl,
  };
}

export function normalizeAppleAlbumSummary(item: AppleResource, artSize = 600): AlbumSummary | null {
  if (!item || !item.id || !item.attributes) return null;
  const a = item.attributes;
  const releaseYear = a.releaseDate ? String(a.releaseDate).slice(0, 4) : undefined;
  const artistRel = item.relationships?.artists?.data?.[0];
  return {
    browseId: String(item.id),
    title: String(a.name || 'Альбом'),
    artist: String(a.artistName || ''),
    artistId: artistRel?.id ? String(artistRel.id) : undefined,
    year: releaseYear,
    thumbnail: upscaleAppleArtwork(a.artwork, artSize),
  };
}

export function normalizeApplePlaylistSummary(
  item: AppleResource,
  artSize = 600
): PlaylistSummary | null {
  if (!item || !item.id || !item.attributes) return null;
  const a = item.attributes;
  const isLib = item.type === 'library-playlists' || String(item.id).startsWith('p.');
  return {
    playlistId: String(item.id),
    browseId: String(item.id),
    title: String(a.name || 'Плейлист'),
    subtitle: String(a.curatorName || a.description?.short || (isLib ? 'Медиатека' : 'Apple Music')),
    thumbnail: upscaleAppleArtwork(a.artwork, artSize),
    isEditable: Boolean(a.canEdit),
  };
}

export function normalizeAppleArtistSummary(
  item: AppleResource,
  artSize = 600
): ArtistSummary | null {
  if (!item || !item.id || !item.attributes) return null;
  const a = item.attributes;
  return {
    browseId: String(item.id),
    name: String(a.name || 'Исполнитель'),
    thumbnail: upscaleAppleArtwork(a.artwork, artSize),
  };
}

export function normalizeAppleCard(item: AppleResource, artSize = 600): MediaCardItem | null {
  if (!item || !item.id || !item.attributes) return null;
  const a = item.attributes;
  const t = String(item.type || '');
  const thumb = upscaleAppleArtwork(a.artwork, artSize);

  if (t === 'songs' || t === 'library-songs') {
    const song = normalizeAppleSong(item, artSize);
    if (!song) return null;
    return {
      id: song.videoId,
      kind: 'track',
      title: song.title,
      subtitle: song.artists.map((x) => x.name).join(', '),
      thumbnail: song.thumbnail,
      videoId: song.videoId,
      artists: song.artists,
      artistId: song.artists[0]?.id,
      catalogId: song.catalogId,
      isLibrary: song.isLibrary,
      previewUrl: song.previewUrl,
      durationSec: song.durationSec,
      durationText: song.durationText,
    };
  }
  if (t === 'albums' || t === 'library-albums') {
    const rawArtist = String(a.artistName || '');
    const artists = mapAppleArtists(item, rawArtist);
    const artistRel = item.relationships?.artists?.data?.[0];
    return {
      id: String(item.id),
      kind: 'album',
      title: String(a.name || 'Альбом'),
      subtitle: rawArtist || 'Альбом',
      thumbnail: thumb,
      browseId: String(item.id),
      artists: artists.length > 0 ? artists : undefined,
      artistId: artists[0]?.id || (artistRel?.id ? String(artistRel.id) : undefined),
    };
  }
  if (t === 'playlists' || t === 'library-playlists') {
    return {
      id: String(item.id),
      kind: 'playlist',
      title: String(a.name || 'Плейлист'),
      subtitle: String(a.curatorName || 'Apple Music'),
      thumbnail: thumb,
      playlistId: String(item.id),
      browseId: String(item.id),
    };
  }
  if (t === 'artists' || t === 'library-artists') {
    return {
      id: String(item.id),
      kind: 'artist',
      title: String(a.name || 'Исполнитель'),
      subtitle: 'Исполнитель',
      thumbnail: thumb,
      browseId: String(item.id),
    };
  }
  return null;
}

export function parseAppleChartsToShelves(payload: any): { shelves: Shelf[]; topTracks: Track[] } {
  const results = payload?.results || {};
  const shelves: Shelf[] = [];
  let topTracks: Track[] = [];

  const songChart = Array.isArray(results.songs) ? results.songs[0] : null;
  if (songChart?.data?.length) {
    topTracks = songChart.data
      .map((r: AppleResource) => normalizeAppleSong(r, 600))
      .filter(Boolean) as Track[];
    const items = songChart.data
      .map((r: AppleResource) => normalizeAppleCard(r, 600))
      .filter(Boolean) as MediaCardItem[];
    if (items.length) {
      shelves.push({
        id: 'apple-top-songs',
        title: songChart.name || 'Топ-песни',
        layout: 'carousel',
        items,
      });
    }
  }

  const albumChart = Array.isArray(results.albums) ? results.albums[0] : null;
  if (albumChart?.data?.length) {
    const items = albumChart.data
      .map((r: AppleResource) => normalizeAppleCard(r, 600))
      .filter(Boolean) as MediaCardItem[];
    if (items.length) {
      shelves.push({
        id: 'apple-top-albums',
        title: albumChart.name || 'Топ-альбомы',
        layout: 'carousel',
        items,
      });
    }
  }

  const playlistChart = Array.isArray(results.playlists) ? results.playlists[0] : null;
  if (playlistChart?.data?.length) {
    const items = playlistChart.data
      .map((r: AppleResource) => normalizeAppleCard(r, 600))
      .filter(Boolean) as MediaCardItem[];
    if (items.length) {
      shelves.push({
        id: 'apple-top-playlists',
        title: playlistChart.name || 'Популярные плейлисты',
        layout: 'carousel',
        items,
      });
    }
  }

  return { shelves, topTracks };
}

export function parseAppleRecommendationsToShelves(payload: any): Shelf[] {
  const list: AppleResource[] = Array.isArray(payload?.data) ? payload.data : [];
  const shelves: Shelf[] = [];

  for (const group of list) {
    const contents = group?.relationships?.contents?.data;
    if (!Array.isArray(contents) || contents.length === 0) continue;
    const title = String(group.attributes?.title?.stringForDisplay || 'Для вас');
    const items = contents
      .map((r) => normalizeAppleCard(r, 600))
      .filter(Boolean) as MediaCardItem[];
    if (items.length > 0) {
      shelves.push({
        id: `apple-rec-${group.id}`,
        title,
        layout: 'carousel',
        items,
      });
    }
  }

  return shelves;
}

export function buildAppleHomeData(params: {
  authenticated: boolean;
  chartsPayload?: any;
  recommendationsPayload?: any;
  librarySongs?: Track[];
}): HomeData {
  const recShelves = params.recommendationsPayload
    ? parseAppleRecommendationsToShelves(params.recommendationsPayload)
    : [];
  const { shelves: chartShelves, topTracks } = params.chartsPayload
    ? parseAppleChartsToShelves(params.chartsPayload)
    : { shelves: [], topTracks: [] };

  const shelves = [...recShelves, ...chartShelves];
  const likedTracks =
    params.librarySongs && params.librarySongs.length > 0 ? params.librarySongs : topTracks;

  return {
    shelves,
    likedTracks,
    authenticated: params.authenticated,
  };
}

export function parseAppleSearch(query: string, payload: any): SearchResults {
  const r = payload?.results || {};
  const tracks = (Array.isArray(r.songs?.data) ? r.songs.data : [])
    .map((x: AppleResource) => normalizeAppleSong(x, 600))
    .filter(Boolean) as Track[];
  const albums = (Array.isArray(r.albums?.data) ? r.albums.data : [])
    .map((x: AppleResource) => normalizeAppleAlbumSummary(x, 600))
    .filter(Boolean) as AlbumSummary[];
  const artists = (Array.isArray(r.artists?.data) ? r.artists.data : [])
    .map((x: AppleResource) => normalizeAppleArtistSummary(x, 600))
    .filter(Boolean) as ArtistSummary[];
  const playlists = (Array.isArray(r.playlists?.data) ? r.playlists.data : [])
    .map((x: AppleResource) => normalizeApplePlaylistSummary(x, 600))
    .filter(Boolean) as PlaylistSummary[];

  let topResult: MediaCardItem | undefined;
  const topRaw = r.top?.data?.[0];
  if (topRaw) {
    topResult = normalizeAppleCard(topRaw, 600) || undefined;
  } else if (tracks[0]) {
    topResult = {
      id: tracks[0].videoId,
      kind: 'track',
      title: tracks[0].title,
      subtitle: tracks[0].artists.map((x) => x.name).join(', '),
      thumbnail: tracks[0].thumbnail,
      videoId: tracks[0].videoId,
      artists: tracks[0].artists,
      durationSec: tracks[0].durationSec,
      durationText: tracks[0].durationText,
    };
  }

  return {
    query,
    topResult,
    tracks,
    albums,
    artists,
    playlists,
    videos: [],
  };
}

export function parseAppleAlbumDetail(item: AppleResource): AlbumDetail {
  const a = item?.attributes || {};
  const rawTracks: AppleResource[] = Array.isArray(item?.relationships?.tracks?.data)
    ? item.relationships!.tracks!.data!
    : [];
  const albumArt = upscaleAppleArtwork(a.artwork, 1080);
  const tracks = rawTracks
    .map((t) => {
      const song = normalizeAppleSong(t, 600);
      if (!song) return null;
      if (!song.thumbnail) song.thumbnail = upscaleAppleArtwork(a.artwork, 600);
      if (!song.album && a.name) song.album = { name: String(a.name), id: String(item.id) };
      return song;
    })
    .filter(Boolean) as Track[];

  const albumArtists = mapAppleArtists(item, String(a.artistName || ''));
  return {
    browseId: String(item.id),
    title: String(a.name || 'Альбом'),
    artists:
      albumArtists.length > 0
        ? albumArtists
        : [{ name: String(a.artistName || ''), id: item.relationships?.artists?.data?.[0]?.id }],
    year: a.releaseDate ? String(a.releaseDate).slice(0, 4) : undefined,
    description: a.editorialNotes?.standard || a.editorialNotes?.short || undefined,
    thumbnail: albumArt,
    tracks,
  };
}

export function parseApplePlaylistDetail(item: AppleResource): PlaylistDetail {
  const a = item?.attributes || {};
  const rawTracks: AppleResource[] = Array.isArray(item?.relationships?.tracks?.data)
    ? item.relationships!.tracks!.data!
    : [];
  const tracks = rawTracks
    .map((t) => normalizeAppleSong(t, 600))
    .filter(Boolean) as Track[];

  return {
    playlistId: String(item.id),
    browseId: String(item.id),
    title: String(a.name || 'Плейлист'),
    author: String(a.curatorName || 'Apple Music'),
    description: a.description?.standard || a.description?.short || undefined,
    thumbnail: upscaleAppleArtwork(a.artwork, 1080),
    trackCount: tracks.length,
    isEditable: Boolean(a.canEdit),
    tracks,
  };
}

export function parseAppleArtistDetail(item: AppleResource): ArtistDetail {
  const a = item?.attributes || {};
  const topSongsRaw: AppleResource[] =
    item?.relationships?.['top-songs']?.data ||
    item?.relationships?.songs?.data ||
    [];
  const albumsRaw: AppleResource[] = item?.relationships?.albums?.data || [];

  const topTracks = topSongsRaw
    .map((t) => normalizeAppleSong(t, 600))
    .filter(Boolean) as Track[];
  const allAlbums = albumsRaw
    .map((al) => normalizeAppleAlbumSummary(al, 600))
    .filter(Boolean) as AlbumSummary[];

  const albums = allAlbums.filter((al) => !/\bSingle\b|\bEP\b/i.test(al.title));
  const singles = allAlbums.filter((al) => /\bSingle\b|\bEP\b/i.test(al.title));

  return {
    browseId: String(item.id),
    name: String(a.name || 'Исполнитель'),
    description: a.editorialNotes?.standard || a.editorialNotes?.short || undefined,
    thumbnail: upscaleAppleArtwork(a.artwork, 1080),
    topTracks,
    albums: albums.length ? albums : allAlbums,
    singles,
    relatedArtists: [],
  };
}

export function parseAppleStations(payload: any): RadioStation[] {
  const list: AppleResource[] = Array.isArray(payload?.data)
    ? payload.data
    : Array.isArray(payload?.results?.stations)
      ? payload.results.stations
      : [];
  return list
    .filter((item) => item?.id && item?.attributes)
    .map((item) => {
      const a = item.attributes!;
      return {
        id: String(item.id),
        title: String(a.name || 'Радиостанция'),
        subtitle: String(a.editorialNotes?.short || a.kind || 'Apple Music Radio'),
        thumbnail: upscaleAppleArtwork(a.artwork, 600),
        isLive: Boolean(a.isLive),
      };
    });
}

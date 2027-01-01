import type {
  AlbumDetail,
  AlbumSummary,
  ArtistDetail,
  ArtistRef,
  ArtistSummary,
  LikeStatus,
  MediaCardItem,
  PlaylistDetail,
  PlaylistSummary,
  SearchResults,
  Shelf,
  Track,
} from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */

const MEDIA_TYPE_LABEL_RE =
  /^(Песня|Композиция|Трек|Song|Track|Видео|Видеоклип|Video|Music Video|Клип|Эпизод|Выпуск|Episode|Подкаст|Podcast|Сингл|Single|Альбом|Album|EP|Titel|Lied|Musikvideo|Folge)$/i;

export function upscaleThumbnail(url: string | undefined, size = 544): string {
  if (!url) return '';
  if (url.startsWith('//')) url = `https:${url}`;
  if (url.includes('googleusercontent.com') || url.includes('ggpht.com')) {
    // Strip trailing =wXX-hYY... params and force crisp square Hi-Res
    if (/=w\d+-h\d+/.test(url)) {
      return url.replace(/=w\d+-h\d+[^?&#]*/, `=w${size}-h${size}-l90-rj`);
    }
    if (/=s\d+/.test(url)) {
      return url.replace(/=s\d+[^?&#]*/, `=s${size}`);
    }
  }
  if (url.includes('i.ytimg.com/vi/')) {
    if (size >= 720) {
      return url.replace(/\/(hqdefault|mqdefault|sddefault|default)\.jpg/, '/maxresdefault.jpg');
    }
    return url.replace(/\/(mqdefault|default)\.jpg/, '/hqdefault.jpg');
  }
  return url;
}

export function getBestThumbnail(obj: any, size = 544): string {
  const thumbs: any[] =
    obj?.thumbnails ||
    obj?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ||
    obj?.thumbnail?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails ||
    obj?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails ||
    obj?.thumbnail?.thumbnails ||
    [];
  if (!Array.isArray(thumbs) || thumbs.length === 0) return '';
  const sorted = [...thumbs].sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
  return upscaleThumbnail(sorted[0]?.url, size);
}

export function joinRuns(node: any): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (typeof node.simpleText === 'string') return node.simpleText;
  if (Array.isArray(node.runs)) {
    return node.runs.map((r: any) => r.text ?? '').join('');
  }
  return '';
}

export function parseDurationToSeconds(text: string): number {
  if (!text) return 0;
  const clean = text.trim();
  const match = clean.match(/(?:(\d+):)?(\d+):(\d+)/);
  if (!match) return 0;
  const hours = match[1] ? Number(match[1]) : 0;
  const mins = Number(match[2]);
  const secs = Number(match[3]);
  return hours * 3600 + mins * 60 + secs;
}

export function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function getBrowseId(endpoint: any): string | undefined {
  return endpoint?.browseEndpoint?.browseId;
}

function getPageType(endpoint: any): string | undefined {
  return endpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs
    ?.browseEndpointContextMusicConfig?.pageType;
}

function isDurationToken(s: string): boolean {
  return /^\d+:\d{2}(:\d{2})?$/.test(s.trim());
}

function parseLikeStatus(item: any): LikeStatus | undefined {
  const buttons: any[] = item?.menu?.menuRenderer?.topLevelButtons ?? [];
  for (const b of buttons) {
    const status = b?.likeButtonRenderer?.likeStatus;
    if (status === 'LIKE' || status === 'DISLIKE' || status === 'INDIFFERENT') return status;
  }
  return undefined;
}

function hasExplicitBadge(item: any): boolean {
  const badges: any[] = item?.badges ?? [];
  return badges.some(
    (b) => b?.musicInlineBadgeRenderer?.icon?.iconType === 'MUSIC_EXPLICIT_BADGE'
  );
}

function extractVideoIdFromListItem(item: any): string | undefined {
  return (
    item?.playlistItemData?.videoId ||
    item?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
      ?.playNavigationEndpoint?.watchEndpoint?.videoId ||
    item?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]
      ?.navigationEndpoint?.watchEndpoint?.videoId ||
    item?.navigationEndpoint?.watchEndpoint?.videoId
  );
}

export function parseTrackFromListItem(item: any, fallbackAlbum?: { name: string; id?: string }, fallbackThumb?: string): Track | null {
  if (!item) return null;
  const videoId = extractVideoIdFromListItem(item);
  if (!videoId) return null;

  const flexCols: any[] = item.flexColumns ?? [];
  const fixedCols: any[] = item.fixedColumns ?? [];

  const titleRuns = flexCols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
  const title = titleRuns.map((r: any) => r.text ?? '').join('').trim();
  if (!title) return null;

  const artists: ArtistRef[] = [];
  let album = fallbackAlbum;
  let durationText = '';
  let plays = '';

  const col1Runs = flexCols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
  const col2Runs = flexCols[2]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
  const allMetaRuns = [...col1Runs, ...col2Runs];

  for (const run of allMetaRuns) {
    const text = (run.text ?? '').trim();
    if (!text || text === '•' || text === '·' || text === ',' || text === '&' || text === 'и') continue;
    const ep = run.navigationEndpoint;
    const pageType = getPageType(ep);
    const bId = getBrowseId(ep);
    if (pageType === 'MUSIC_PAGE_TYPE_ARTIST' || pageType === 'MUSIC_PAGE_TYPE_USER_CHANNEL') {
      if (!artists.some((a) => a.name === text)) {
        artists.push({ name: text, id: bId });
      }
    } else if (pageType === 'MUSIC_PAGE_TYPE_ALBUM') {
      album = { name: text, id: bId };
    } else if (isDurationToken(text)) {
      durationText = text;
    } else if (/просмотр|views|plays|прослуш/i.test(text)) {
      plays = text;
    } else if (artists.length === 0 && !MEDIA_TYPE_LABEL_RE.test(text)) {
      artists.push({ name: text });
    }
  }

  for (const fc of fixedCols) {
    const t = joinRuns(fc?.musicResponsiveListItemFixedColumnRenderer?.text).trim();
    if (isDurationToken(t)) {
      durationText = t;
    }
  }

  const thumb = getBestThumbnail(item, 544) || fallbackThumb || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  const durationSec = parseDurationToSeconds(durationText);
  const playlistId =
    item?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
      ?.playNavigationEndpoint?.watchEndpoint?.playlistId;
  const setVideoId = item?.playlistItemData?.playlistSetVideoId;

  const isVideo =
    col1Runs.some((r: any) => /^(Видео|Video|Клип)$/i.test((r.text ?? '').trim())) ||
    Boolean(
      item?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
        ?.playNavigationEndpoint?.watchEndpoint?.watchEndpointMusicSupportedConfigs
        ?.watchEndpointMusicConfig?.musicVideoType?.includes('OMV')
    );

  return {
    videoId,
    title,
    artists: artists.length > 0 ? artists : [{ name: 'Неизвестный исполнитель' }],
    album,
    durationSec,
    durationText: durationText || (durationSec ? formatSeconds(durationSec) : ''),
    thumbnail: thumb,
    isExplicit: hasExplicitBadge(item),
    isVideo,
    setVideoId,
    playlistId,
    likeStatus: parseLikeStatus(item),
    plays: plays || undefined,
  };
}

export function parseMediaCardFromTwoRow(item: any): MediaCardItem | null {
  if (!item) return null;
  const title = joinRuns(item.title).trim();
  if (!title) return null;
  const subtitle = joinRuns(item.subtitle).trim();
  const thumbnail = getBestThumbnail(item, 544);
  const nav = item.navigationEndpoint;
  const watchVideoId =
    nav?.watchEndpoint?.videoId ||
    item?.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
      ?.playNavigationEndpoint?.watchEndpoint?.videoId;
  const browseId = getBrowseId(nav);
  const pageType = getPageType(nav);
  const playlistId =
    item?.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
      ?.playNavigationEndpoint?.watchPlaylistEndpoint?.playlistId ||
    nav?.watchEndpoint?.playlistId ||
    (browseId?.startsWith('VL') ? browseId.slice(2) : undefined);

  if (pageType === 'MUSIC_PAGE_TYPE_ARTIST' || pageType === 'MUSIC_PAGE_TYPE_USER_CHANNEL') {
    return {
      id: browseId || title,
      kind: 'artist',
      title,
      subtitle: subtitle || 'Исполнитель',
      thumbnail,
      browseId,
    };
  }
  if (pageType === 'MUSIC_PAGE_TYPE_ALBUM') {
    return {
      id: browseId || title,
      kind: 'album',
      title,
      subtitle,
      thumbnail,
      browseId,
      playlistId,
    };
  }
  if (pageType === 'MUSIC_PAGE_TYPE_PLAYLIST' || browseId?.startsWith('VL') || browseId?.startsWith('RD')) {
    return {
      id: browseId || playlistId || title,
      kind: 'playlist',
      title,
      subtitle,
      thumbnail,
      browseId: browseId || (playlistId ? `VL${playlistId}` : undefined),
      playlistId,
    };
  }
  if (watchVideoId) {
    const subRuns: any[] = item.subtitle?.runs ?? [];
    const artists: ArtistRef[] = [];
    for (const r of subRuns) {
      const t = (r.text ?? '').trim();
      if (!t || t === '•' || t === '·' || t === ',') continue;
      if (/^(Песня|Song|Видео|Video)$/i.test(t) || MEDIA_TYPE_LABEL_RE.test(t) || /просмотр|views|plays/i.test(t)) continue;
      const pt = getPageType(r.navigationEndpoint);
      if (pt === 'MUSIC_PAGE_TYPE_ARTIST') {
        artists.push({ name: t, id: getBrowseId(r.navigationEndpoint) });
      } else if (artists.length === 0) {
        artists.push({ name: t });
      }
    }
    return {
      id: watchVideoId,
      kind: 'track',
      title,
      subtitle,
      thumbnail: thumbnail || `https://i.ytimg.com/vi/${watchVideoId}/hqdefault.jpg`,
      videoId: watchVideoId,
      playlistId,
      artists: artists.length ? artists : [{ name: subtitle.split('•')[0].trim() || 'Исполнитель' }],
    };
  }

  return null;
}

export function parseShelvesFromContents(contents: any[]): Shelf[] {
  const shelves: Shelf[] = [];
  if (!Array.isArray(contents)) return shelves;

  for (let i = 0; i < contents.length; i++) {
    const entry = contents[i];
    const carousel = entry?.musicCarouselShelfRenderer;
    const grid = entry?.gridRenderer;
    if (carousel) {
      const title =
        joinRuns(carousel.header?.musicCarouselShelfBasicHeaderRenderer?.title).trim() ||
        'Подборка';
      const items: MediaCardItem[] = [];
      let trackCount = 0;

      for (const raw of carousel.contents ?? []) {
        if (raw.musicTwoRowItemRenderer) {
          const card = parseMediaCardFromTwoRow(raw.musicTwoRowItemRenderer);
          if (card) items.push(card);
        } else if (raw.musicResponsiveListItemRenderer) {
          const track = parseTrackFromListItem(raw.musicResponsiveListItemRenderer);
          if (track) {
            trackCount += 1;
            items.push({
              id: track.videoId,
              kind: track.isVideo ? 'video' : 'track',
              title: track.title,
              subtitle: track.artists.map((a) => a.name).join(', '),
              thumbnail: track.thumbnail,
              videoId: track.videoId,
              artists: track.artists,
              durationSec: track.durationSec,
              durationText: track.durationText,
              playlistId: track.playlistId,
            });
          }
        }
      }

      if (items.length > 0) {
        const isTrackList = trackCount > items.length / 2;
        shelves.push({
          id: `shelf-${i}-${title.slice(0, 16)}`,
          title,
          layout: i === 0 && !isTrackList ? 'hero' : isTrackList ? 'list' : 'carousel',
          items,
        });
      }
    } else if (grid) {
      const title = joinRuns(grid.header?.gridHeaderRenderer?.title).trim() || 'Каталог';
      const items: MediaCardItem[] = [];
      for (const raw of grid.items ?? []) {
        if (raw.musicTwoRowItemRenderer) {
          const card = parseMediaCardFromTwoRow(raw.musicTwoRowItemRenderer);
          if (card) items.push(card);
        }
      }
      if (items.length > 0) {
        shelves.push({ id: `grid-${i}`, title, layout: 'carousel', items });
      }
    }
  }
  return shelves;
}

function getSectionListContents(json: any): any[] {
  return (
    json?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents ||
    json?.contents?.twoColumnBrowseResultsRenderer?.secondaryContents?.sectionListRenderer
      ?.contents ||
    json?.continuationContents?.sectionListContinuation?.contents ||
    []
  );
}

export function parseHomeResponse(json: any): { shelves: Shelf[]; continuation?: string } {
  const sections = getSectionListContents(json);
  const shelves = parseShelvesFromContents(sections);
  const cont =
    json?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.continuations?.[0]?.nextContinuationData?.continuation;
  return { shelves, continuation: cont };
}

export function parsePlaylistTracks(json: any): Track[] {
  const tracks: Track[] = [];
  const sections = getSectionListContents(json);
  for (const s of sections) {
    const items =
      s?.musicPlaylistShelfRenderer?.contents ||
      s?.musicShelfRenderer?.contents ||
      [];
    for (const raw of items) {
      if (raw.musicResponsiveListItemRenderer) {
        const t = parseTrackFromListItem(raw.musicResponsiveListItemRenderer);
        if (t) tracks.push(t);
      }
    }
  }
  const contItems = json?.onResponseReceivedActions?.[0]?.appendContinuationItemsAction?.continuationItems;
  if (Array.isArray(contItems)) {
    for (const raw of contItems) {
      if (raw.musicResponsiveListItemRenderer) {
        const t = parseTrackFromListItem(raw.musicResponsiveListItemRenderer);
        if (t) tracks.push(t);
      }
    }
  }
  return tracks;
}

export function parseLibraryPlaylists(json: any): PlaylistSummary[] {
  const out: PlaylistSummary[] = [];
  const sections = getSectionListContents(json);
  for (const s of sections) {
    const items = s?.gridRenderer?.items || s?.musicShelfRenderer?.contents || [];
    for (const raw of items) {
      const r = raw?.musicTwoRowItemRenderer;
      if (!r) continue;
      const browseId = getBrowseId(r.navigationEndpoint);
      const title = joinRuns(r.title).trim();
      if (!title || !browseId) continue;
      const playlistId = browseId.startsWith('VL') ? browseId.slice(2) : browseId;
      out.push({
        playlistId,
        browseId,
        title,
        subtitle: joinRuns(r.subtitle).trim(),
        thumbnail: getBestThumbnail(r, 544),
        isEditable: playlistId !== 'LM' && playlistId !== 'SE' && !playlistId.startsWith('RD'),
      });
    }
  }
  return out;
}

export function parseLibraryAlbums(json: any): AlbumSummary[] {
  const out: AlbumSummary[] = [];
  const sections = getSectionListContents(json);
  for (const s of sections) {
    const items = s?.gridRenderer?.items || s?.musicShelfRenderer?.contents || [];
    for (const raw of items) {
      const r = raw?.musicTwoRowItemRenderer;
      if (!r) continue;
      const browseId = getBrowseId(r.navigationEndpoint);
      const title = joinRuns(r.title).trim();
      if (!title || !browseId) continue;
      const sub = joinRuns(r.subtitle).trim();
      const parts = sub.split('•').map((p) => p.trim()).filter(Boolean);
      const year = parts.find((p) => /^\d{4}$/.test(p));
      const artist = parts.filter((p) => !/^(Альбом|Album|EP|Сингл|Single|\d{4})$/i.test(p)).join(', ');
      out.push({
        browseId,
        title,
        artist: artist || sub,
        year,
        thumbnail: getBestThumbnail(r, 544),
      });
    }
  }
  return out;
}

export function parseLibraryArtists(json: any): ArtistSummary[] {
  const out: ArtistSummary[] = [];
  const sections = getSectionListContents(json);
  for (const s of sections) {
    const items = s?.musicShelfRenderer?.contents || s?.gridRenderer?.items || [];
    for (const raw of items) {
      if (raw.musicResponsiveListItemRenderer) {
        const li = raw.musicResponsiveListItemRenderer;
        const browseId = getBrowseId(li.navigationEndpoint);
        const name = joinRuns(li.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text).trim();
        const subscribers = joinRuns(li.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text).trim();
        if (name && browseId) {
          out.push({ browseId, name, subscribers, thumbnail: getBestThumbnail(li, 544) });
        }
      } else if (raw.musicTwoRowItemRenderer) {
        const r = raw.musicTwoRowItemRenderer;
        const browseId = getBrowseId(r.navigationEndpoint);
        const name = joinRuns(r.title).trim();
        if (name && browseId) {
          out.push({
            browseId,
            name,
            subscribers: joinRuns(r.subtitle).trim(),
            thumbnail: getBestThumbnail(r, 544),
          });
        }
      }
    }
  }
  return out;
}

export function parseHistoryTracks(json: any): Track[] {
  return parsePlaylistTracks(json);
}

export function parseSearchSuggestions(json: any): string[] {
  const out: string[] = [];
  const contents: any[] = json?.contents ?? [];
  for (const section of contents) {
    const items = section?.searchSuggestionsSectionRenderer?.contents ?? [];
    for (const it of items) {
      const text = joinRuns(it?.searchSuggestionRenderer?.suggestion).trim();
      if (text && !out.includes(text)) out.push(text);
    }
  }
  return out.slice(0, 8);
}

export function parseSearchResponse(json: any, query: string): SearchResults {
  const result: SearchResults = {
    query,
    tracks: [],
    albums: [],
    artists: [],
    playlists: [],
    videos: [],
  };

  const tabs = json?.contents?.tabbedSearchResultsRenderer?.tabs ?? [];
  const sections: any[] =
    tabs[0]?.tabRenderer?.content?.sectionListRenderer?.contents ?? [];

  for (const section of sections) {
    const card = section?.musicCardShelfRenderer;
    if (card && !result.topResult) {
      const title = joinRuns(card.title).trim();
      const subtitle = joinRuns(card.subtitle).trim();
      const thumb = getBestThumbnail(card, 544);
      const nav = card.title?.runs?.[0]?.navigationEndpoint || card.onTap;
      const videoId = nav?.watchEndpoint?.videoId;
      const browseId = getBrowseId(nav);
      const pt = getPageType(nav);
      if (title) {
        let kind: MediaCardItem['kind'] = 'track';
        if (pt === 'MUSIC_PAGE_TYPE_ARTIST') kind = 'artist';
        else if (pt === 'MUSIC_PAGE_TYPE_ALBUM') kind = 'album';
        else if (pt === 'MUSIC_PAGE_TYPE_PLAYLIST') kind = 'playlist';
        else if (!videoId && browseId) kind = 'album';
        result.topResult = {
          id: videoId || browseId || title,
          kind,
          title,
          subtitle,
          thumbnail: thumb,
          videoId,
          browseId,
        };
      }
      for (const sub of card.contents ?? []) {
        if (sub.musicResponsiveListItemRenderer) {
          const tr = parseTrackFromListItem(sub.musicResponsiveListItemRenderer);
          if (tr) result.tracks.push(tr);
        }
      }
      continue;
    }

    const shelf = section?.musicShelfRenderer;
    if (!shelf) continue;
    const shelfTitle = joinRuns(shelf.title).trim().toLowerCase();

    for (const raw of shelf.contents ?? []) {
      const li = raw?.musicResponsiveListItemRenderer;
      if (!li) continue;

      const pt = getPageType(li.navigationEndpoint);
      const bId = getBrowseId(li.navigationEndpoint);
      const col0 = joinRuns(li.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text).trim();
      const col1 = joinRuns(li.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text).trim();

      if (
        pt === 'MUSIC_PAGE_TYPE_ARTIST' ||
        /исполнител|artist/.test(shelfTitle)
      ) {
        if (bId && col0 && !result.artists.some((a) => a.browseId === bId)) {
          result.artists.push({
            browseId: bId,
            name: col0,
            subscribers: col1,
            thumbnail: getBestThumbnail(li, 544),
          });
        }
      } else if (pt === 'MUSIC_PAGE_TYPE_ALBUM' || /альбом|album/.test(shelfTitle)) {
        if (bId && col0 && !result.albums.some((a) => a.browseId === bId)) {
          const parts = col1.split('•').map((p) => p.trim()).filter(Boolean);
          const year = parts.find((p) => /^\d{4}$/.test(p));
          const artist = parts.filter((p) => !/^(Альбом|Album|EP|Сингл|Single|\d{4})$/i.test(p)).join(', ');
          result.albums.push({
            browseId: bId,
            title: col0,
            artist: artist || col1,
            year,
            thumbnail: getBestThumbnail(li, 544),
          });
        }
      } else if (pt === 'MUSIC_PAGE_TYPE_PLAYLIST' || /плейлист|playlist/.test(shelfTitle)) {
        if (bId && col0 && !result.playlists.some((p) => p.browseId === bId)) {
          result.playlists.push({
            playlistId: bId.startsWith('VL') ? bId.slice(2) : bId,
            browseId: bId,
            title: col0,
            subtitle: col1,
            thumbnail: getBestThumbnail(li, 544),
          });
        }
      } else {
        const track = parseTrackFromListItem(li);
        if (track) {
          if (/видео|клип|video/.test(shelfTitle) || track.isVideo) {
            if (!result.videos.some((v) => v.videoId === track.videoId)) {
              result.videos.push({ ...track, isVideo: true });
            }
          } else if (!result.tracks.some((t) => t.videoId === track.videoId)) {
            result.tracks.push(track);
          }
        }
      }
    }
  }

  return result;
}

function getHeaderRenderer(json: any): any {
  return (
    json?.header?.musicResponsiveHeaderRenderer ||
    json?.header?.musicDetailHeaderRenderer ||
    json?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents?.[0]?.musicResponsiveHeaderRenderer ||
    json?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents?.[0]?.musicEditablePlaylistDetailHeaderRenderer?.header
      ?.musicResponsiveHeaderRenderer ||
    json?.header?.musicEditablePlaylistDetailHeaderRenderer?.header?.musicResponsiveHeaderRenderer
  );
}

export function parseAlbumDetail(json: any, browseId: string): AlbumDetail {
  const header = getHeaderRenderer(json) ?? {};
  const title = joinRuns(header.title).trim() || 'Альбом';
  const thumbnail = getBestThumbnail(header, 1080);
  const subRuns: any[] = header.subtitle?.runs ?? [];
  const strapRuns: any[] = header.straplineTextOne?.runs ?? [];
  const artists: ArtistRef[] = [];
  let year: string | undefined;

  for (const r of [...strapRuns, ...subRuns]) {
    const t = (r.text ?? '').trim();
    if (!t || t === '•' || t === '·' || t === ',') continue;
    if (/^\d{4}$/.test(t)) {
      year = t;
    } else if (getPageType(r.navigationEndpoint) === 'MUSIC_PAGE_TYPE_ARTIST') {
      if (!artists.some((a) => a.name === t)) {
        artists.push({ name: t, id: getBrowseId(r.navigationEndpoint) });
      }
    } else if (
      artists.length === 0 &&
      !MEDIA_TYPE_LABEL_RE.test(t)
    ) {
      artists.push({ name: t });
    }
  }

  const description = joinRuns(
    header.description?.musicDescriptionShelfRenderer?.description || header.description
  ).trim();

  const sections = getSectionListContents(json);
  const tracks: Track[] = [];
  for (const s of sections) {
    const items = s?.musicShelfRenderer?.contents ?? [];
    for (const raw of items) {
      if (raw.musicResponsiveListItemRenderer) {
        const t = parseTrackFromListItem(
          raw.musicResponsiveListItemRenderer,
          { name: title, id: browseId },
          thumbnail
        );
        if (t) {
          if (t.artists.length === 1 && t.artists[0].name === 'Неизвестный исполнитель' && artists.length) {
            t.artists = artists;
          }
          tracks.push(t);
        }
      }
    }
  }

  const playlistId = tracks[0]?.playlistId;
  return {
    browseId,
    title,
    artists: artists.length ? artists : [{ name: 'Исполнитель' }],
    year,
    description: description || undefined,
    thumbnail,
    playlistId,
    tracks,
  };
}

export function parsePlaylistDetail(json: any, browseId: string): PlaylistDetail {
  const isEditable = Boolean(
    json?.header?.musicEditablePlaylistDetailHeaderRenderer ||
      json?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
        ?.sectionListRenderer?.contents?.[0]?.musicEditablePlaylistDetailHeaderRenderer
  );
  const header = getHeaderRenderer(json) ?? {};
  const title = joinRuns(header.title).trim() || 'Плейлист';
  const author = joinRuns(header.straplineTextOne || header.subtitle).trim() || 'YouTube Music';
  const description = joinRuns(
    header.description?.musicDescriptionShelfRenderer?.description || header.description
  ).trim();
  const thumbnail = getBestThumbnail(header, 1080);
  const tracks = parsePlaylistTracks(json);
  const playlistId = browseId.startsWith('VL') ? browseId.slice(2) : browseId;

  return {
    playlistId,
    browseId,
    title,
    author,
    description: description || undefined,
    thumbnail: thumbnail || tracks[0]?.thumbnail || '',
    trackCount: tracks.length,
    isEditable: isEditable || (playlistId !== 'LM' && playlistId !== 'SE' && !playlistId.startsWith('RD')),
    tracks,
  };
}

export function parseArtistDetail(json: any, browseId: string): ArtistDetail {
  const header =
    json?.header?.musicImmersiveHeaderRenderer ||
    json?.header?.musicVisualHeaderRenderer ||
    {};
  const name = joinRuns(header.title).trim() || 'Исполнитель';
  const description = joinRuns(header.description).trim();
  const subscribers = joinRuns(
    header.subscriptionButton?.subscribeButtonRenderer?.subscriberCountText
  ).trim();
  const thumbnail = getBestThumbnail(header, 1080);

  const topTracks: Track[] = [];
  const albums: AlbumSummary[] = [];
  const singles: AlbumSummary[] = [];
  const relatedArtists: ArtistSummary[] = [];

  const sections = getSectionListContents(json);
  for (const s of sections) {
    if (s.musicShelfRenderer) {
      for (const raw of s.musicShelfRenderer.contents ?? []) {
        if (raw.musicResponsiveListItemRenderer) {
          const t = parseTrackFromListItem(raw.musicResponsiveListItemRenderer);
          if (t) topTracks.push(t);
        }
      }
    } else if (s.musicCarouselShelfRenderer) {
      const shelfTitle = joinRuns(
        s.musicCarouselShelfRenderer.header?.musicCarouselShelfBasicHeaderRenderer?.title
      )
        .trim()
        .toLowerCase();
      for (const raw of s.musicCarouselShelfRenderer.contents ?? []) {
        const r = raw.musicTwoRowItemRenderer;
        if (!r) continue;
        const card = parseMediaCardFromTwoRow(r);
        if (!card || !card.browseId) continue;
        if (/сингл|single|ep/.test(shelfTitle)) {
          singles.push({
            browseId: card.browseId,
            title: card.title,
            artist: name,
            year: card.subtitle.match(/\d{4}/)?.[0],
            thumbnail: card.thumbnail,
          });
        } else if (/альбом|album/.test(shelfTitle)) {
          albums.push({
            browseId: card.browseId,
            title: card.title,
            artist: name,
            year: card.subtitle.match(/\d{4}/)?.[0],
            thumbnail: card.thumbnail,
          });
        } else if (card.kind === 'artist' || /похож|поклонник|related|fans/.test(shelfTitle)) {
          relatedArtists.push({
            browseId: card.browseId,
            name: card.title,
            subscribers: card.subtitle,
            thumbnail: card.thumbnail,
          });
        }
      }
    }
  }

  return {
    browseId,
    name,
    description: description || undefined,
    subscribers: subscribers || undefined,
    thumbnail,
    topTracks,
    albums,
    singles,
    relatedArtists,
  };
}

export function parseNextQueueResponse(json: any): {
  tracks: Track[];
  lyricsBrowseId?: string;
  relatedBrowseId?: string;
} {
  const tracks: Track[] = [];
  const tabs: any[] =
    json?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer
      ?.watchNextTabbedResultsRenderer?.tabs ?? [];

  let lyricsBrowseId: string | undefined;
  let relatedBrowseId: string | undefined;

  for (const tab of tabs) {
    const tr = tab?.tabRenderer;
    if (!tr) continue;
    const epBrowseId = tr?.endpoint?.browseEndpoint?.browseId;
    if (typeof epBrowseId === 'string') {
      if (epBrowseId.startsWith('MPLYt_')) lyricsBrowseId = epBrowseId;
      if (epBrowseId.startsWith('MPTRt_')) relatedBrowseId = epBrowseId;
    }

    const queueContents =
      tr?.content?.musicQueueRenderer?.content?.playlistPanelRenderer?.contents ?? [];
    for (const entry of queueContents) {
      const p = entry?.playlistPanelVideoRenderer;
      if (!p?.videoId) continue;
      const title = joinRuns(p.title).trim();
      if (!title) continue;
      const bylineRuns: any[] = p.longBylineText?.runs ?? p.shortBylineText?.runs ?? [];
      const artists: ArtistRef[] = [];
      let album: { name: string; id?: string } | undefined;
      for (const r of bylineRuns) {
        const text = (r.text ?? '').trim();
        if (!text || text === '•' || text === '·' || text === ',') continue;
        const pt = getPageType(r.navigationEndpoint);
        if (pt === 'MUSIC_PAGE_TYPE_ALBUM') {
          album = { name: text, id: getBrowseId(r.navigationEndpoint) };
        } else if (pt === 'MUSIC_PAGE_TYPE_ARTIST') {
          artists.push({ name: text, id: getBrowseId(r.navigationEndpoint) });
        } else if (!/^\d{4}$/.test(text) && !/просмотр|views|plays/i.test(text) && !MEDIA_TYPE_LABEL_RE.test(text) && artists.length === 0) {
          artists.push({ name: text });
        }
      }
      const durationText = joinRuns(p.lengthText).trim();
      tracks.push({
        videoId: p.videoId,
        title,
        artists: artists.length ? artists : [{ name: 'Неизвестный исполнитель' }],
        album,
        durationSec: parseDurationToSeconds(durationText),
        durationText,
        thumbnail: getBestThumbnail(p, 544) || `https://i.ytimg.com/vi/${p.videoId}/hqdefault.jpg`,
      });
    }
  }

  return { tracks, lyricsBrowseId, relatedBrowseId };
}

export function parseYtmLyricsText(json: any): string {
  const sections = getSectionListContents(json);
  for (const s of sections) {
    const text = joinRuns(s?.musicDescriptionShelfRenderer?.description).trim();
    if (text) return text;
  }
  return '';
}

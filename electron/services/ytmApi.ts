import type {
  AlbumDetail,
  AlbumSummary,
  ArtistDetail,
  ArtistSummary,
  AuthState,
  HomeData,
  LikeStatus,
  PlaylistDetail,
  PlaylistSummary,
  SearchResults,
  Shelf,
  Track,
} from './types';
import {
  buildSapisidHash,
  checkAuthStatus,
  CHROME_UA,
  getYtmSession,
  YTM_ORIGIN,
} from './ytmSession';
import {
  parseAlbumDetail,
  parseArtistDetail,
  parseHistoryTracks,
  parseHomeResponse,
  parseLibraryAlbums,
  parseLibraryArtists,
  parseLibraryPlaylists,
  parseNextQueueResponse,
  parsePlaylistDetail,
  parsePlaylistTracks,
  parseSearchResponse,
  parseSearchSuggestions,
  parseYtmLyricsText,
  upscaleThumbnail,
} from './ytmParser';

interface BootstrapConfig {
  apiKey: string;
  clientVersion: string;
  visitorData: string;
  fetchedAt: number;
}

const DEFAULT_CLIENT_VERSION = '1.20260401.01.00';

const SEARCH_FILTER_PARAMS: Record<string, string> = {
  songs: 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D',
  videos: 'EgWKAQIQAWoKEAkQChAFEAMQBA%3D%3D',
  albums: 'EgWKAQIYAWoKEAkQChAFEAMQBA%3D%3D',
  artists: 'EgWKAQIgAWoKEAkQChAFEAMQBA%3D%3D',
  playlists: 'EgWKAQIoAWoKEAkQChAFEAMQBA%3D%3D',
};

export class YtmApiService {
  private config: BootstrapConfig | null = null;
  private bootstrapPromise: Promise<BootstrapConfig> | null = null;

  invalidateConfig(): void {
    this.config = null;
  }

  private async ensureConfig(): Promise<BootstrapConfig> {
    if (this.config && Date.now() - this.config.fetchedAt < 1000 * 60 * 30) {
      return this.config;
    }
    if (this.bootstrapPromise) return this.bootstrapPromise;

    this.bootstrapPromise = (async () => {
      try {
        const ses = getYtmSession();
        const res = await ses.fetch(YTM_ORIGIN, {
          headers: {
            'User-Agent': CHROME_UA,
            'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
          },
        });
        const html = await res.text();
        const apiKey =
          html.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1] ||
          html.match(/INNERTUBE_API_KEY['"]?\s*[:=]\s*['"]([^'"]+)['"]/)?.[1] ||
          '';
        const clientVersion =
          html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1] || DEFAULT_CLIENT_VERSION;
        const visitorData = html.match(/"VISITOR_DATA":"([^"]+)"/)?.[1] || '';
        const cfg: BootstrapConfig = {
          apiKey,
          clientVersion,
          visitorData,
          fetchedAt: Date.now(),
        };
        this.config = cfg;
        return cfg;
      } catch {
        return {
          apiKey: '',
          clientVersion: DEFAULT_CLIENT_VERSION,
          visitorData: '',
          fetchedAt: Date.now(),
        };
      } finally {
        this.bootstrapPromise = null;
      }
    })();

    return this.bootstrapPromise;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async request(endpoint: string, body: Record<string, unknown>): Promise<any> {
    const cfg = await this.ensureConfig();
    const { signedIn, sapisid } = await checkAuthStatus();
    const ses = getYtmSession();

    const url = cfg.apiKey
      ? `${YTM_ORIGIN}/youtubei/v1/${endpoint}?key=${encodeURIComponent(cfg.apiKey)}&prettyPrint=false`
      : `${YTM_ORIGIN}/youtubei/v1/${endpoint}?prettyPrint=false`;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': CHROME_UA,
      'X-YouTube-Client-Name': '67',
      'X-YouTube-Client-Version': cfg.clientVersion,
      'X-Origin': YTM_ORIGIN,
      Referer: `${YTM_ORIGIN}/`,
      Origin: YTM_ORIGIN,
      'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
    };

    if (cfg.visitorData) {
      headers['X-Goog-Visitor-Id'] = cfg.visitorData;
    }

    if (signedIn && sapisid) {
      headers['Authorization'] = buildSapisidHash(sapisid, YTM_ORIGIN);
      headers['X-Goog-AuthUser'] = '0';
    }

    const payload = {
      context: {
        client: {
          clientName: 'WEB_REMIX',
          clientVersion: cfg.clientVersion,
          hl: 'ru',
          gl: 'DE',
          ...(cfg.visitorData ? { visitorData: cfg.visitorData } : {}),
        },
        user: { lockedSafetyMode: false },
      },
      ...body,
    };

    const res = await ses.fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`YouTube Music API ${endpoint} failed with ${res.status}`);
    }
    return await res.json();
  }

  async getAuthState(): Promise<AuthState> {
    const { signedIn } = await checkAuthStatus();
    if (!signedIn) return { signedIn: false };
    try {
      const json = await this.request('account/account_menu', {});
      const header =
        json?.actions?.[0]?.openPopupAction?.popup?.multiPageMenuRenderer?.header
          ?.activeAccountHeaderRenderer;
      const accountName = header?.accountName?.runs?.[0]?.text;
      const accountEmail = header?.email?.runs?.[0]?.text;
      const thumbs = header?.accountPhoto?.thumbnails ?? [];
      const rawAvatar = thumbs[thumbs.length - 1]?.url;
      return {
        signedIn: true,
        accountName: accountName || 'Аккаунт Google',
        accountEmail,
        avatarUrl: rawAvatar ? upscaleThumbnail(rawAvatar, 128) : undefined,
      };
    } catch {
      return { signedIn: true, accountName: 'Аккаунт Google' };
    }
  }

  async getHome(): Promise<HomeData> {
    const { signedIn } = await checkAuthStatus();
    const [homeRes, likedRes] = await Promise.allSettled([
      this.request('browse', { browseId: 'FEmusic_home' }),
      signedIn
        ? this.request('browse', { browseId: 'FEmusic_liked_videos' })
        : Promise.resolve(null),
    ]);

    let shelves: Shelf[] = [];
    if (homeRes.status === 'fulfilled' && homeRes.value) {
      shelves = parseHomeResponse(homeRes.value).shelves;
    }

    // Fallback to Explore if Home returned empty (common for anonymous regions)
    if (shelves.length === 0) {
      try {
        const exp = await this.getExplore();
        shelves = exp;
      } catch {
        // ignore
      }
    }

    let likedTracks: Track[] = [];
    if (likedRes.status === 'fulfilled' && likedRes.value) {
      likedTracks = parsePlaylistTracks(likedRes.value);
    }

    // If user isn't signed in or has no liked tracks yet, surface real tracks from Home or top featured playlist
    if (likedTracks.length === 0) {
      const trackShelf = shelves.find((s) => s.layout === 'list');
      if (trackShelf) {
        likedTracks = trackShelf.items
          .filter((it) => it.videoId)
          .map((it) => ({
            videoId: it.videoId!,
            title: it.title,
            artists: it.artists ?? [{ name: it.subtitle || 'Исполнитель' }],
            durationSec: it.durationSec ?? 0,
            durationText: it.durationText ?? '',
            thumbnail: it.thumbnail,
            isVideo: it.kind === 'video',
            playlistId: it.playlistId,
          }));
      }
    }

    if (likedTracks.length === 0) {
      const firstPlaylist = shelves
        .flatMap((s) => s.items)
        .find((it) => it.kind === 'playlist' && (it.browseId || it.playlistId));
      if (firstPlaylist) {
        try {
          const plDetail = await this.getPlaylist(
            firstPlaylist.browseId || firstPlaylist.playlistId!
          );
          likedTracks = plDetail.tracks.slice(0, 25);
        } catch {
          // ignore
        }
      }
    }

    return { shelves, likedTracks, authenticated: signedIn };
  }

  async getExplore(): Promise<Shelf[]> {
    const json = await this.request('browse', { browseId: 'FEmusic_explore' });
    return parseHomeResponse(json).shelves;
  }

  async getLikedSongs(): Promise<Track[]> {
    const json = await this.request('browse', { browseId: 'FEmusic_liked_videos' });
    return parsePlaylistTracks(json);
  }

  async getHistory(): Promise<Track[]> {
    const json = await this.request('browse', { browseId: 'FEmusic_history' });
    return parseHistoryTracks(json);
  }

  async getLibraryPlaylists(): Promise<PlaylistSummary[]> {
    const json = await this.request('browse', { browseId: 'FEmusic_liked_playlists' });
    return parseLibraryPlaylists(json);
  }

  async getLibraryAlbums(): Promise<AlbumSummary[]> {
    const json = await this.request('browse', { browseId: 'FEmusic_liked_albums' });
    return parseLibraryAlbums(json);
  }

  async getLibraryArtists(): Promise<ArtistSummary[]> {
    const json = await this.request('browse', { browseId: 'FEmusic_library_corpus_track_artists' });
    return parseLibraryArtists(json);
  }

  async search(query: string, filter?: string): Promise<SearchResults> {
    const body: Record<string, unknown> = { query };
    if (filter && SEARCH_FILTER_PARAMS[filter]) {
      body.params = decodeURIComponent(SEARCH_FILTER_PARAMS[filter]);
    }
    const json = await this.request('search', body);
    return parseSearchResponse(json, query);
  }

  async getSearchSuggestions(input: string): Promise<string[]> {
    if (!input.trim()) return [];
    const json = await this.request('music/get_search_suggestions', { input });
    return parseSearchSuggestions(json);
  }

  async getAlbum(browseId: string): Promise<AlbumDetail> {
    const json = await this.request('browse', { browseId });
    return parseAlbumDetail(json, browseId);
  }

  async getPlaylist(playlistIdOrBrowseId: string): Promise<PlaylistDetail> {
    const browseId =
      playlistIdOrBrowseId.startsWith('VL') ||
      playlistIdOrBrowseId.startsWith('FE') ||
      playlistIdOrBrowseId.startsWith('MP')
        ? playlistIdOrBrowseId
        : `VL${playlistIdOrBrowseId}`;
    const json = await this.request('browse', { browseId });
    return parsePlaylistDetail(json, browseId);
  }

  async getArtist(browseId: string): Promise<ArtistDetail> {
    if (browseId.startsWith('lookup:')) {
      let name = browseId.slice('lookup:'.length);
      try {
        name = decodeURIComponent(name);
      } catch {
        // keep raw name when literal '%' is present
      }
      const clean = name.trim();
      if (!clean) throw new Error('Artist not found');
      const search = await this.search(clean);
      const lower = clean.toLowerCase();
      const matched =
        search.artists.find((a) => a.name.toLowerCase() === lower) ||
        search.artists[0];
      if (matched && matched.browseId && !matched.browseId.startsWith('lookup:')) {
        return this.getArtist(matched.browseId);
      }
      return {
        browseId,
        name: clean,
        thumbnail: search.tracks[0]?.thumbnail || search.albums[0]?.thumbnail || '',
        topTracks: search.tracks.slice(0, 15),
        albums: search.albums.slice(0, 12),
        singles: [],
        relatedArtists: [],
      };
    }
    const json = await this.request('browse', { browseId });
    return parseArtistDetail(json, browseId);
  }

  async getQueueAndLyrics(
    videoId: string,
    playlistId?: string
  ): Promise<{ tracks: Track[]; lyricsBrowseId?: string; relatedBrowseId?: string }> {
    const body: Record<string, unknown> = { videoId };
    if (playlistId) body.playlistId = playlistId;
    const json = await this.request('next', body);
    return parseNextQueueResponse(json);
  }

  async getRadioQueue(videoId: string): Promise<Track[]> {
    const json = await this.request('next', {
      videoId,
      playlistId: `RDAMVM${videoId}`,
      isAudioOnly: true,
    });
    return parseNextQueueResponse(json).tracks;
  }

  async getYtmLyrics(lyricsBrowseId: string): Promise<string> {
    const json = await this.request('browse', { browseId: lyricsBrowseId });
    return parseYtmLyricsText(json);
  }

  async rateTrack(videoId: string, rating: LikeStatus): Promise<boolean> {
    const endpoint =
      rating === 'LIKE'
        ? 'like/like'
        : rating === 'DISLIKE'
          ? 'like/dislike'
          : 'like/removelike';
    await this.request(endpoint, { target: { videoId } });
    return true;
  }

  async createPlaylist(
    title: string,
    description = '',
    videoIds: string[] = []
  ): Promise<{ playlistId: string }> {
    const json = await this.request('playlist/create', {
      title,
      description,
      privacyStatus: 'PRIVATE',
      ...(videoIds.length > 0 ? { videoIds } : {}),
    });
    const playlistId = json?.playlistId ?? '';
    return { playlistId };
  }

  async addTrackToPlaylist(playlistId: string, videoId: string): Promise<boolean> {
    const cleanId = playlistId.startsWith('VL') ? playlistId.slice(2) : playlistId;
    await this.request('browse/edit_playlist', {
      playlistId: cleanId,
      actions: [{ addedVideoId: videoId, action: 'ACTION_ADD_VIDEO' }],
    });
    return true;
  }

  async removeTrackFromPlaylist(
    playlistId: string,
    videoId: string,
    setVideoId: string
  ): Promise<boolean> {
    const cleanId = playlistId.startsWith('VL') ? playlistId.slice(2) : playlistId;
    await this.request('browse/edit_playlist', {
      playlistId: cleanId,
      actions: [{ setVideoId, removedVideoId: videoId, action: 'ACTION_REMOVE_VIDEO' }],
    });
    return true;
  }

  async renamePlaylist(playlistId: string, newTitle: string): Promise<boolean> {
    const cleanId = playlistId.startsWith('VL') ? playlistId.slice(2) : playlistId;
    await this.request('browse/edit_playlist', {
      playlistId: cleanId,
      actions: [{ action: 'ACTION_SET_PLAYLIST_NAME', playlistName: newTitle }],
    });
    return true;
  }
}

export const ytmApi = new YtmApiService();

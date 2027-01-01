import type {
  YtChannelDetail,
  YtChapter,
  YtComment,
  YtPlaylistItem,
  YtVideoCard,
  YtWatchDetails,
} from '../../electron/services/types';

function textOf(node: any): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (typeof node.simpleText === 'string') return node.simpleText;
  if (typeof node.content === 'string') return node.content;
  if (Array.isArray(node.runs)) {
    return node.runs.map((r: any) => r?.text || '').join('');
  }
  return '';
}

function bestThumb(node: any, videoId?: string): string {
  const list: any[] = Array.isArray(node)
    ? node
    : Array.isArray(node?.thumbnails)
      ? node.thumbnails
      : Array.isArray(node?.sources)
        ? node.sources
        : Array.isArray(node?.image?.sources)
          ? node.image.sources
          : [];
  if (list.length > 0) {
    const sorted = [...list]
      .filter((t) => typeof t?.url === 'string' && t.url.length > 0)
      .sort((a, b) => (b.width || 0) - (a.width || 0));
    if (sorted[0]?.url) {
      const u: string = sorted[0].url;
      return u.startsWith('//') ? `https:${u}` : u;
    }
  }
  if (videoId) {
    return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  }
  return '';
}

function parseDurationFromOverlays(overlays: any[]): { durationText?: string; isLive?: boolean } {
  if (!Array.isArray(overlays)) return {};
  for (const ov of overlays) {
    const status = ov?.thumbnailOverlayTimeStatusRenderer;
    if (status) {
      if (status.style === 'LIVE') return { isLive: true, durationText: 'LIVE' };
      const t = textOf(status.text).trim();
      if (t) return { durationText: t };
    }
    const badge = ov?.thumbnailBottomOverlayViewModel?.badges;
    if (Array.isArray(badge)) {
      for (const b of badge) {
        const txt = b?.thumbnailBadgeViewModel?.text;
        if (txt) return { durationText: String(txt), isLive: /live|эфир/i.test(String(txt)) };
      }
    }
  }
  return {};
}

function parseSingleVideoRenderer(r: any): YtVideoCard | null {
  if (!r || !r.videoId) return null;
  const videoId = String(r.videoId);
  const title = textOf(r.title).trim();
  if (!title) return null;
  const channelRun =
    r.ownerText?.runs?.[0] ||
    r.longBylineText?.runs?.[0] ||
    r.shortBylineText?.runs?.[0];
  const channelName =
    textOf(r.ownerText || r.longBylineText || r.shortBylineText).trim() || '';
  const channelId = channelRun?.navigationEndpoint?.browseEndpoint?.browseId;
  const channelAvatar = bestThumb(
    r.channelThumbnailSupportedRenderers?.channelThumbnailWithLinkRenderer?.thumbnail ||
      r.channelThumbnail
  );
  const { durationText: ovDur, isLive } = parseDurationFromOverlays(r.thumbnailOverlays);
  const durationText = ovDur || textOf(r.lengthText).trim() || undefined;
  const viewCountText = textOf(r.shortViewCountText || r.viewCountText).trim() || undefined;
  const publishedText = textOf(r.publishedTimeText).trim() || undefined;
  const thumbnail = bestThumb(r.thumbnail, videoId);

  return {
    videoId,
    title,
    channelName,
    channelId: channelId ? String(channelId) : undefined,
    channelAvatar: channelAvatar || undefined,
    thumbnail,
    durationText,
    viewCountText,
    publishedText,
    isLive,
  };
}

function parseLockupViewModel(l: any): YtVideoCard | null {
  if (!l || !l.contentId) return null;
  const contentType = String(l.contentType || '');
  if (contentType && contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') return null;
  const videoId = String(l.contentId);
  const meta = l.metadata?.lockupMetadataViewModel;
  const title = textOf(meta?.title).trim();
  if (!title) return null;

  let channelName = '';
  let viewCountText: string | undefined;
  let publishedText: string | undefined;
  let channelId: string | undefined;

  const rows: any[] = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
  rows.forEach((row, rIdx) => {
    const parts: any[] = row?.metadataParts || [];
    parts.forEach((p, pIdx) => {
      const txt = textOf(p?.text).trim();
      if (!txt) return;
      if (rIdx === 0 && pIdx === 0) {
        channelName = txt;
        const ep = p?.text?.commandRuns?.[0]?.onTap?.innertubeCommand?.browseEndpoint;
        if (ep?.browseId) channelId = String(ep.browseId);
      } else if (!viewCountText && /view|просм|watching|смотрят|\d/i.test(txt) && !/ago|назад|vor/i.test(txt)) {
        viewCountText = txt;
      } else if (!publishedText) {
        publishedText = txt;
      }
    });
  });

  const avatar = bestThumb(
    meta?.image?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image
  );
  const thumbVm = l.contentImage?.thumbnailViewModel;
  const thumbnail = bestThumb(thumbVm?.image, videoId);
  const { durationText, isLive } = parseDurationFromOverlays(thumbVm?.overlays || []);

  return {
    videoId,
    title,
    channelName,
    channelId,
    channelAvatar: avatar || undefined,
    thumbnail,
    durationText,
    viewCountText,
    publishedText,
    isLive,
  };
}

function walkCollect(node: any, out: YtVideoCard[], seen: Set<string>, depth = 0): void {
  if (!node || typeof node !== 'object' || depth > 22) return;
  if (Array.isArray(node)) {
    for (const item of node) walkCollect(item, out, seen, depth + 1);
    return;
  }

  const candidate =
    node.videoRenderer ||
    node.gridVideoRenderer ||
    node.compactVideoRenderer ||
    node.playlistVideoRenderer;
  if (candidate) {
    const card = parseSingleVideoRenderer(candidate);
    if (card && !seen.has(card.videoId)) {
      seen.add(card.videoId);
      out.push(card);
    }
    return;
  }

  if (node.lockupViewModel) {
    const card = parseLockupViewModel(node.lockupViewModel);
    if (card && !seen.has(card.videoId)) {
      seen.add(card.videoId);
      out.push(card);
    }
    return;
  }

  for (const key of Object.keys(node)) {
    if (key === 'reelShelfRenderer' || key === 'reelItemRenderer') continue;
    walkCollect(node[key], out, seen, depth + 1);
  }
}

export function parseYtVideoFeed(json: any): YtVideoCard[] {
  const out: YtVideoCard[] = [];
  const seen = new Set<string>();
  walkCollect(json, out, seen, 0);
  return out;
}

export function parseTimecodeToSec(tc: string): number {
  const parts = tc.trim().split(':').map((n) => Number(n));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

export function parseChaptersFromDescription(description: string): YtChapter[] {
  if (!description) return [];
  const lines = description.split(/\r?\n/);
  const out: YtChapter[] = [];
  const re = /^\s*(?:\[)?(\d{1,2}:\d{2}(?::\d{2})?)(?:\])?\s*[-–—|:.]*\s*(.+?)\s*$/;
  for (const line of lines) {
    const m = line.match(re);
    if (!m) continue;
    const timeText = m[1];
    const title = m[2].trim();
    if (!title || title.length > 100) continue;
    out.push({
      title,
      startSec: parseTimecodeToSec(timeText),
      timeText,
    });
  }
  // Only treat as real chapters if there are at least 2 timestamps in ascending order
  if (out.length < 2) return [];
  out.sort((a, b) => a.startSec - b.startSec);
  return out;
}

function findContinuationByTitle(node: any, pattern: RegExp, depth = 0): string | undefined {
  if (!node || typeof node !== 'object' || depth > 20) return undefined;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findContinuationByTitle(item, pattern, depth + 1);
      if (hit) return hit;
    }
    return undefined;
  }
  if (node.itemSectionRenderer) {
    const section = node.itemSectionRenderer;
    const sid = String(section.sectionIdentifier || '');
    const token =
      section.contents?.[0]?.continuationItemRenderer?.continuationEndpoint
        ?.continuationCommand?.token;
    if (token && (pattern.test(sid) || sid.includes('comment'))) {
      return String(token);
    }
  }
  for (const k of Object.keys(node)) {
    const hit = findContinuationByTitle(node[k], pattern, depth + 1);
    if (hit) return hit;
  }
  return undefined;
}

function extractStructuredChapters(nextJson: any): YtChapter[] {
  const out: YtChapter[] = [];
  const walk = (node: any, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 20) return;
    if (Array.isArray(node)) {
      node.forEach((x) => walk(x, depth + 1));
      return;
    }
    if (node.macroMarkersListItemRenderer) {
      const item = node.macroMarkersListItemRenderer;
      const title = textOf(item.title).trim();
      const timeText = textOf(item.timeDescription).trim();
      if (title && timeText) {
        out.push({
          title,
          startSec: parseTimecodeToSec(timeText),
          timeText,
          thumbnail: bestThumb(item.thumbnail) || undefined,
        });
      }
      return;
    }
    if (node.chapterRenderer) {
      const ch = node.chapterRenderer;
      const title = textOf(ch.title).trim();
      const startSec = Math.round(Number(ch.timeRangeStartMillis || 0) / 1000);
      const m = Math.floor(startSec / 60);
      const s = startSec % 60;
      if (title) {
        out.push({
          title,
          startSec,
          timeText: `${m}:${String(s).padStart(2, '0')}`,
        });
      }
      return;
    }
    for (const k of Object.keys(node)) walk(node[k], depth + 1);
  };
  walk(nextJson);
  return out;
}

export function parseYtWatchDetails(nextJson: any, videoId: string): YtWatchDetails {
  const primaryResults: any[] =
    nextJson?.contents?.twoColumnWatchNextResults?.results?.results?.contents || [];
  let primary: any = null;
  let secondary: any = null;
  for (const c of primaryResults) {
    if (c?.videoPrimaryInfoRenderer) primary = c.videoPrimaryInfoRenderer;
    if (c?.videoSecondaryInfoRenderer) secondary = c.videoSecondaryInfoRenderer;
  }

  const title = textOf(primary?.title).trim() || 'Видео';
  const viewCountText =
    textOf(
      primary?.viewCount?.videoViewCountRenderer?.viewCount ||
        primary?.viewCount?.videoViewCountRenderer?.shortViewCount
    ).trim() || undefined;
  const dateText = textOf(primary?.relativeDateText || primary?.dateText).trim() || undefined;

  // Like count button
  let likeCountText: string | undefined;
  const topActions: any[] = primary?.videoActions?.menuRenderer?.topLevelButtons || [];
  for (const btn of topActions) {
    const seg = btn?.segmentedLikeDislikeButtonViewModel?.likeButtonViewModel?.likeButtonViewModel?.toggleButtonViewModel?.toggleButtonViewModel?.defaultButtonViewModel?.buttonViewModel;
    if (seg?.title && /^\d/.test(String(seg.title))) {
      likeCountText = String(seg.title);
      break;
    }
    const oldTxt = textOf(btn?.segmentedLikeDislikeButtonRenderer?.likeButton?.toggleButtonRenderer?.defaultText);
    if (oldTxt) {
      likeCountText = oldTxt;
      break;
    }
  }

  const owner = secondary?.owner?.videoOwnerRenderer;
  const channelName = textOf(owner?.title).trim() || '';
  const channelId = owner?.navigationEndpoint?.browseEndpoint?.browseId;
  const channelAvatar = bestThumb(owner?.thumbnail) || undefined;
  const subscriberText = textOf(owner?.subscriberCountText).trim() || undefined;
  const description = textOf(secondary?.attributedDescription || secondary?.description).trim();

  const structuredChapters = extractStructuredChapters(nextJson);
  const chapters =
    structuredChapters.length >= 2 ? structuredChapters : parseChaptersFromDescription(description);

  const secondaryResults = nextJson?.contents?.twoColumnWatchNextResults?.secondaryResults;
  const related = parseYtVideoFeed(secondaryResults).filter((v) => v.videoId !== videoId);
  const commentsContinuation = findContinuationByTitle(primaryResults, /comment/i);

  return {
    videoId,
    title,
    channelName,
    channelId: channelId ? String(channelId) : undefined,
    channelAvatar,
    subscriberText,
    viewCountText,
    dateText,
    likeCountText,
    description,
    chapters,
    related,
    commentsContinuation,
  };
}

export function parseYtComments(json: any): { comments: YtComment[]; nextContinuation?: string } {
  const comments: YtComment[] = [];
  const seen = new Set<string>();
  let nextContinuation: string | undefined;

  // Modern YouTube entityBatchUpdate format (commentEntityPayload)
  const mutations: any[] = json?.frameworkUpdates?.entityBatchUpdate?.mutations || [];
  for (const m of mutations) {
    const p = m?.payload?.commentEntityPayload;
    if (!p?.properties?.content?.content) continue;
    const id = String(p.properties.commentId || m.entityKey || Math.random());
    if (seen.has(id)) continue;
    seen.add(id);
    comments.push({
      id,
      author: String(p.author?.displayName || 'Пользователь'),
      avatar: p.author?.avatarThumbnailUrl || undefined,
      text: String(p.properties.content.content),
      publishedText: p.properties.publishedTime || undefined,
      likeCount: p.toolbar?.likeCountNotliked || p.toolbar?.likeCountLiked || undefined,
      isHearted: Boolean(p.toolbar?.heartActiveTooltip),
    });
  }

  // Classic commentThreadRenderer fallback + continuation token extraction
  const walk = (node: any, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 18) return;
    if (Array.isArray(node)) {
      node.forEach((x) => walk(x, depth + 1));
      return;
    }
    if (node.commentRenderer) {
      const c = node.commentRenderer;
      const id = String(c.commentId || '');
      const text = textOf(c.contentText).trim();
      if (id && text && !seen.has(id)) {
        seen.add(id);
        comments.push({
          id,
          author: textOf(c.authorText).trim() || 'Пользователь',
          avatar: bestThumb(c.authorThumbnail) || undefined,
          text,
          publishedText: textOf(c.publishedTimeText).trim() || undefined,
          likeCount: textOf(c.voteCount).trim() || undefined,
        });
      }
      return;
    }
    if (node.continuationItemRenderer) {
      const token =
        node.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
      if (token && !nextContinuation) nextContinuation = String(token);
      return;
    }
    for (const k of Object.keys(node)) walk(node[k], depth + 1);
  };
  walk(json);

  return { comments, nextContinuation };
}

export function parseYtChannel(json: any, browseId: string): YtChannelDetail {
  const hdrMeta = json?.metadata?.channelMetadataRenderer;
  const c4 = json?.header?.c4TabbedHeaderRenderer;
  const ph = json?.header?.pageHeaderRenderer;
  const phvm = ph?.content?.pageHeaderViewModel;

  const name =
    textOf(c4?.title) ||
    textOf(ph?.pageTitle) ||
    textOf(phvm?.title?.dynamicTextViewModel?.text) ||
    textOf(hdrMeta?.title) ||
    'Канал';
  const handle = textOf(c4?.channelHandleText) || undefined;
  const subscribers = textOf(c4?.subscriberCountText) || undefined;
  const description = textOf(hdrMeta?.description) || undefined;
  const banner = bestThumb(c4?.banner || phvm?.banner?.imageBannerViewModel?.image) || undefined;
  const avatar =
    bestThumb(
      c4?.avatar ||
        phvm?.image?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image ||
        hdrMeta?.avatar
    ) || undefined;

  const videos = parseYtVideoFeed(json?.contents);
  return {
    browseId,
    name,
    handle,
    subscribers,
    banner,
    avatar,
    description,
    videos,
  };
}

export function parseYtPlaylists(json: any): YtPlaylistItem[] {
  const out: YtPlaylistItem[] = [];
  const seen = new Set<string>();
  const walk = (node: any, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 20) return;
    if (Array.isArray(node)) {
      node.forEach((x) => walk(x, depth + 1));
      return;
    }
    if (node.gridPlaylistRenderer || node.playlistRenderer) {
      const r = node.gridPlaylistRenderer || node.playlistRenderer;
      const pid = String(r.playlistId || '');
      const title = textOf(r.title).trim();
      if (pid && title && !seen.has(pid)) {
        seen.add(pid);
        out.push({
          playlistId: pid,
          title,
          subtitle: textOf(r.shortBylineText || r.longBylineText).trim() || undefined,
          thumbnail: bestThumb(r.thumbnail || r.thumbnails?.[0]) || '',
          videoCountText: textOf(r.videoCountShortText || r.videoCountText).trim() || undefined,
        });
      }
      return;
    }
    if (node.lockupViewModel && node.lockupViewModel.contentType === 'LOCKUP_CONTENT_TYPE_PLAYLIST') {
      const l = node.lockupViewModel;
      const pid = String(l.contentId || '');
      const title = textOf(l.metadata?.lockupMetadataViewModel?.title).trim();
      if (pid && title && !seen.has(pid)) {
        seen.add(pid);
        const thumb = bestThumb(
          l.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.image ||
            l.contentImage?.thumbnailViewModel?.image
        );
        out.push({
          playlistId: pid,
          title,
          thumbnail: thumb,
        });
      }
      return;
    }
    for (const k of Object.keys(node)) walk(node[k], depth + 1);
  };
  walk(json);
  return out;
}

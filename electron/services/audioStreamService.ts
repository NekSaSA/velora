export interface ResolvedAudioStream {
  url: string;
  mimeType: string;
  contentLength?: number;
  expiresAt: number;
  userAgent: string;
}

const IOS_CLIENT_VERSION = '20.10.4';
export const IOS_USER_AGENT =
  'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)';

const CACHE_TTL_MS = 1000 * 60 * 15; // 15 min
const streamCache = new Map<string, ResolvedAudioStream>();

interface AdaptiveFormat {
  itag?: number;
  url?: string;
  mimeType?: string;
  bitrate?: number;
  contentLength?: string;
}

interface PlayerResponse {
  playabilityStatus?: {
    status?: string;
    reason?: string;
  };
  streamingData?: {
    adaptiveFormats?: AdaptiveFormat[];
  };
}

export function evictStreamCache(videoId: string): void {
  streamCache.delete(videoId);
}

export async function resolveIosAudioStream(
  videoId: string,
  forceRefresh = false
): Promise<ResolvedAudioStream> {
  if (!videoId || !/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) {
    throw new Error('Invalid videoId');
  }

  if (!forceRefresh) {
    const cached = streamCache.get(videoId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached;
    }
  }

  const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': IOS_USER_AGENT,
    },
    body: JSON.stringify({
      videoId,
      context: {
        client: {
          clientName: 'IOS',
          clientVersion: IOS_CLIENT_VERSION,
          hl: 'ru',
          gl: 'DE',
        },
      },
      contentCheckOk: true,
      racyCheckOk: true,
    }),
  });

  if (!res.ok) {
    throw new Error(`Player request failed (${res.status})`);
  }

  const data = (await res.json()) as PlayerResponse;
  const formats = data.streamingData?.adaptiveFormats ?? [];
  const mp4Audio = formats.filter(
    (f) => Boolean(f.url) && typeof f.mimeType === 'string' && f.mimeType.includes('audio/mp4')
  );

  if (mp4Audio.length === 0) {
    const status = data.playabilityStatus?.status || 'UNKNOWN';
    const reason = data.playabilityStatus?.reason || 'No audio/mp4 stream available';
    throw new Error(`Stream unavailable (${status}): ${reason}`);
  }

  // Prefer itag 141 (256kbps AAC), then 140 (128kbps AAC), then highest bitrate audio/mp4
  mp4Audio.sort((a, b) => {
    const score = (f: AdaptiveFormat) => {
      if (f.itag === 141) return 1_000_000;
      if (f.itag === 140) return 500_000;
      return f.bitrate ?? 0;
    };
    return score(b) - score(a);
  });

  const best = mp4Audio[0];
  const resolved: ResolvedAudioStream = {
    url: best.url!,
    mimeType: 'audio/mp4',
    contentLength: best.contentLength ? Number(best.contentLength) : undefined,
    expiresAt: Date.now() + CACHE_TTL_MS,
    userAgent: IOS_USER_AGENT,
  };

  streamCache.set(videoId, resolved);
  return resolved;
}

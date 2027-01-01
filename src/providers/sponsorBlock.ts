export interface YtSponsorSegment {
  uuid: string;
  startSec: number;
  endSec: number;
  category: string;
}

export const SPONSOR_CATEGORY_COLORS: Record<string, string> = {
  sponsor: '#22C55E',
  intro: '#3B82F6',
  outro: '#6366F1',
  selfpromo: '#F59E0B',
  interaction: '#EC4899',
};

export const SPONSOR_CATEGORY_LABELS: Record<string, string> = {
  sponsor: 'Sponsor',
  intro: 'Intro',
  outro: 'Outro',
  selfpromo: 'Self-promo',
  interaction: 'Interaction',
};

export function parseSponsorSegments(raw: unknown): YtSponsorSegment[] {
  if (!Array.isArray(raw)) return [];
  const out: YtSponsorSegment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { UUID?: string; uuid?: string; segment?: number[]; category?: string };
    const seg = rec.segment;
    if (!Array.isArray(seg) || seg.length < 2) continue;
    const startSec = Number(seg[0]);
    const endSec = Number(seg[1]);
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec - startSec < 1) continue;
    out.push({
      uuid: String(rec.UUID || rec.uuid || `${startSec}-${endSec}`),
      startSec: Math.max(0, startSec),
      endSec,
      category: String(rec.category || 'sponsor'),
    });
  }
  out.sort((a, b) => a.startSec - b.startSec);
  return out;
}

export function findActiveSponsorSegment(
  segments: YtSponsorSegment[],
  currentSec: number
): YtSponsorSegment | null {
  for (const s of segments) {
    if (currentSec >= s.startSec && currentSec < s.endSec - 0.35) {
      return s;
    }
  }
  return null;
}

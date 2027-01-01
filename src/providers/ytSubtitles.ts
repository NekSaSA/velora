import type { YtDualCue, YtSubtitleCue } from '../../electron/services/types';

export function decodeHtmlEntities(str: string): string {
  if (!str) return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    });
}

function normalizeText(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/<[^>]+>/g, '')
    .replace(/\u200b/g, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses YouTube timedtext JSON3 payload ({ events: [{ tStartMs, dDurationMs, segs: [{ utf8 }] }] })
 */
export function parseJson3Captions(raw: unknown): YtSubtitleCue[] {
  const data = raw as { events?: Array<{ tStartMs?: number; dDurationMs?: number; segs?: Array<{ utf8?: string }> }> } | null;
  if (!data || !Array.isArray(data.events)) return [];

  const parsed: YtSubtitleCue[] = [];
  for (const ev of data.events) {
    if (!ev || !Array.isArray(ev.segs) || typeof ev.tStartMs !== 'number') continue;
    const joined = ev.segs.map((s) => (s && typeof s.utf8 === 'string' ? s.utf8 : '')).join('');
    const text = normalizeText(joined);
    if (!text) continue;
    const startMs = Math.max(0, Math.round(ev.tStartMs));
    const dur = typeof ev.dDurationMs === 'number' && ev.dDurationMs > 0 ? Math.round(ev.dDurationMs) : 2500;
    const endMs = startMs + Math.min(8000, Math.max(500, dur));
    parsed.push({ startMs, endMs, text });
  }

  parsed.sort((a, b) => a.startMs - b.startMs);

  const out: YtSubtitleCue[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const cur = parsed[i];
    const next = parsed[i + 1];
    const clampedEnd = next && next.startMs > cur.startMs ? Math.min(cur.endMs, next.startMs - 20) : cur.endMs;
    const finalEnd = Math.max(cur.startMs + 200, clampedEnd);
    const prev = out[out.length - 1];
    if (prev && prev.text === cur.text && cur.startMs - prev.endMs <= 150) {
      prev.endMs = Math.max(prev.endMs, finalEnd);
      continue;
    }
    out.push({ startMs: cur.startMs, endMs: finalEnd, text: cur.text });
  }
  return out;
}

function parseTimestampToMs(ts: string): number {
  const clean = ts.trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 3) {
    const h = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    const s = parseFloat(parts[2]);
    if (Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s)) {
      return Math.round((h * 3600 + m * 60 + s) * 1000);
    }
  } else if (parts.length === 2) {
    const m = parseInt(parts[0], 10);
    const s = parseFloat(parts[1]);
    if (Number.isFinite(m) && Number.isFinite(s)) {
      return Math.round((m * 60 + s) * 1000);
    }
  }
  return NaN;
}

/**
 * Parses standard SRT or WebVTT subtitle files into sorted cues.
 */
export function parseSrtOrVtt(raw: string): YtSubtitleCue[] {
  if (!raw || typeof raw !== 'string') return [];
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: YtSubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) continue;
    if (/^WEBVTT\b/i.test(lines[0]) || /^NOTE\b/i.test(lines[0]) || /^STYLE\b/i.test(lines[0])) {
      continue;
    }

    let timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx < 0) continue;

    const timeLine = lines[timeIdx];
    const [rawStart, rawEndPart] = timeLine.split('-->');
    if (!rawStart || !rawEndPart) continue;
    const rawEnd = rawEndPart.trim().split(/\s+/)[0];
    const startMs = parseTimestampToMs(rawStart);
    const endMs = parseTimestampToMs(rawEnd);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;

    const text = normalizeText(lines.slice(timeIdx + 1).join(' '));
    if (!text) continue;
    cues.push({ startMs, endMs, text });
  }

  cues.sort((a, b) => a.startMs - b.startMs);
  return cues;
}

/**
 * Aligns secondary-language cues onto primary cues by maximum temporal overlap.
 */
export function alignDualCues(primary: YtSubtitleCue[], secondary: YtSubtitleCue[]): YtDualCue[] {
  if (!primary.length) return [];
  if (!secondary.length) {
    return primary.map((p) => ({ startMs: p.startMs, endMs: p.endMs, primary: p.text }));
  }

  const out: YtDualCue[] = [];
  let jStart = 0;

  for (const p of primary) {
    const winStart = p.startMs - 250;
    const winEnd = p.endMs + 250;
    while (jStart < secondary.length && secondary[jStart].endMs < winStart) {
      jStart++;
    }

    const candidates: Array<{ text: string; overlap: number; startMs: number }> = [];
    for (let j = jStart; j < secondary.length; j++) {
      const s = secondary[j];
      if (s.startMs > winEnd) break;
      const overlap = Math.min(p.endMs, s.endMs) - Math.max(p.startMs, s.startMs);
      const mid = (s.startMs + s.endMs) / 2;
      const midInside = mid >= winStart && mid <= winEnd;
      if (overlap > 0 || midInside) {
        candidates.push({ text: s.text, overlap: Math.max(0, overlap), startMs: s.startMs });
      }
    }

    let secText: string | undefined;
    if (candidates.length === 1) {
      secText = candidates[0].text;
    } else if (candidates.length > 1) {
      candidates.sort((a, b) => b.overlap - a.overlap || a.startMs - b.startMs);
      const top = candidates.slice(0, 2);
      if (top[1].overlap > 120 && top[0].text !== top[1].text) {
        top.sort((a, b) => a.startMs - b.startMs);
        secText = `${top[0].text} ${top[1].text}`.trim();
      } else {
        secText = top[0].text;
      }
    }

    out.push({
      startMs: p.startMs,
      endMs: p.endMs,
      primary: p.text,
      secondary: secText || undefined,
    });
  }

  return out;
}

/**
 * Fast binary search returning the active cue at timeMs.
 */
export function findActiveCue(cues: YtDualCue[], timeMs: number): YtDualCue | null {
  if (!cues.length || timeMs < 0) return null;
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = cues[mid];
    if (timeMs < c.startMs) {
      hi = mid - 1;
    } else if (timeMs > c.endMs) {
      lo = mid + 1;
    } else {
      return c;
    }
  }
  return null;
}

/**
 * Merges a live AI-transcribed cue into an existing cue list without overlaps or unbounded growth.
 */
export function mergeLiveAiCue(existing: YtDualCue[], next: YtDualCue): YtDualCue[] {
  const cleanPrimary = next.primary.trim();
  if (!cleanPrimary) return existing;
  const candidate: YtDualCue = {
    startMs: Math.max(0, Math.round(next.startMs)),
    endMs: Math.max(Math.round(next.startMs) + 400, Math.round(next.endMs)),
    primary: cleanPrimary,
    secondary: next.secondary ? next.secondary.trim() || undefined : undefined,
  };

  const out = existing.slice();
  const replaceIdx = out.findIndex((c) => Math.abs(c.startMs - candidate.startMs) <= 600);
  if (replaceIdx >= 0) {
    out[replaceIdx] = candidate;
  } else {
    out.push(candidate);
  }

  out.sort((a, b) => a.startMs - b.startMs);

  for (let i = 0; i < out.length - 1; i++) {
    if (out[i].endMs >= out[i + 1].startMs) {
      out[i] = {
        ...out[i],
        endMs: Math.max(out[i].startMs + 200, out[i + 1].startMs - 20),
      };
    }
  }

  if (out.length > 2000) {
    return out.slice(out.length - 2000);
  }
  return out;
}

export function formatSrtTimestamp(ms: number): string {
  const clamped = Math.max(0, Math.round(Number.isFinite(ms) ? ms : 0));
  const h = Math.floor(clamped / 3600000);
  const m = Math.floor((clamped % 3600000) / 60000);
  const s = Math.floor((clamped % 60000) / 1000);
  const milli = clamped % 1000;
  return (
    String(h).padStart(2, '0') +
    ':' +
    String(m).padStart(2, '0') +
    ':' +
    String(s).padStart(2, '0') +
    ',' +
    String(milli).padStart(3, '0')
  );
}

export function formatCuesToSrt(cues: YtDualCue[], includeSecondary = true): string {
  return cues
    .map((c, idx) => {
      const text =
        includeSecondary && c.secondary ? `${c.primary}\n${c.secondary}` : c.primary;
      return `${idx + 1}\n${formatSrtTimestamp(c.startMs)} --> ${formatSrtTimestamp(c.endMs)}\n${text}`;
    })
    .join('\n\n');
}

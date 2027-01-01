import type { LyricLine, LyricWord, LyricsResult } from '../../electron/services/types';
import { buildWordTimingsForLine } from './lyricsCore';

/**
 * Parses TTML timestamps:
 *  - "HH:MM:SS.mmm" / "MM:SS.mmm" / "SS.mmm"
 *  - "12.345s" / "1234ms" / "1.5m" / "0.5h"
 */
export function parseTtmlTime(raw: string | null | undefined): number {
  if (!raw) return 0;
  const s = raw.trim();
  if (!s) return 0;

  if (s.includes(':')) {
    const parts = s.split(':').map((p) => Number(p));
    if (parts.some((n) => !Number.isFinite(n))) return 0;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return parts[0];
  }

  const unitMatch = s.match(/^([0-9]*\.?[0-9]+)\s*(ms|s|m|h)?$/i);
  if (!unitMatch) return 0;
  const val = Number(unitMatch[1]);
  const unit = (unitMatch[2] || 's').toLowerCase();
  if (unit === 'ms') return val / 1000;
  if (unit === 'm') return val * 60;
  if (unit === 'h') return val * 3600;
  return val;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_m, dec) => String.fromCharCode(parseInt(dec, 10)));
}

function getAttr(attrText: string, name: string): string {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']([^"']*)["']`, 'i');
  const m = attrText.match(re);
  return m ? m[1] : '';
}

function stripTags(html: string): string {
  return decodeXmlEntities(html.replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

interface RawSpanWord {
  text: string;
  startTime: number;
  endTime: number;
  hasTrailingSpace: boolean;
}

/**
 * Pure regex/token TTML parser (works identically in browser WebView2 AND Node.js unit tests).
 * Supports Apple Music syllable-synced TTML (merges consecutive syllable spans with no
 * intervening whitespace into single karaoke words while keeping syllable spans smooth)
 * and line-synced TTML (synthesizes weighted word timings).
 */
export function parseAppleTtmlToKaraoke(
  ttml: string,
  fallbackDurationSec = 0
): LyricsResult {
  if (!ttml || typeof ttml !== 'string') {
    return { source: 'none', synced: false, hasWordTimings: false, lines: [], plainText: '' };
  }

  const lines: LyricLine[] = [];
  let anyWordTimings = false;
  let anySynced = false;

  const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  let pMatch: RegExpExecArray | null;

  while ((pMatch = pRegex.exec(ttml)) !== null) {
    const attrs = pMatch[1] || '';
    const inner = pMatch[2] || '';

    const pBeginAttr = getAttr(attrs, 'begin');
    const pEndAttr = getAttr(attrs, 'end');
    const pBegin = parseTtmlTime(pBeginAttr);
    let pEnd = parseTtmlTime(pEndAttr);
    const hasLineTiming = Boolean(pBeginAttr);
    if (hasLineTiming) anySynced = true;

    // Remove nested background-vocal spans (ttm:role="x-bg") so main karaoke lines stay crisp
    const cleanedInner = inner.replace(
      /<span\b[^>]*ttm:role\s*=\s*["']x-bg["'][^>]*>[\s\S]*?<\/span>/gi,
      ''
    );

    // Extract syllable / word <span> tags plus track whitespace between adjacent spans
    const spanRegex = /<span\b([^>]*)>([\s\S]*?)<\/span>/gi;
    const rawSpans: RawSpanWord[] = [];
    let sMatch: RegExpExecArray | null;
    while ((sMatch = spanRegex.exec(cleanedInner)) !== null) {
      const sAttrs = sMatch[1] || '';
      const role = getAttr(sAttrs, 'ttm:role');
      if (role === 'x-bg' || role === 'x-translation' || role === 'x-roman') continue;
      const beginAttr = getAttr(sAttrs, 'begin');
      if (!beginAttr) continue;

      const endAttr = getAttr(sAttrs, 'end');
      const rawText = decodeXmlEntities(sMatch[2].replace(/<[^>]+>/g, ''));
      const text = rawText.replace(/\s+/g, ' ');
      if (!text.trim()) continue;

      const afterIdx = sMatch.index + sMatch[0].length;
      const trailingChunk = cleanedInner.slice(afterIdx, afterIdx + 16);
      const nextOpen = trailingChunk.indexOf('<span');
      const between = nextOpen >= 0 ? trailingChunk.slice(0, nextOpen) : trailingChunk;
      const hasTrailingSpace = /^\s+/.test(between) || /\s$/.test(text);

      const startTime = parseTtmlTime(beginAttr);
      const endTime = endAttr ? parseTtmlTime(endAttr) : startTime + 0.25;

      rawSpans.push({
        text: text.trim(),
        startTime,
        endTime: Math.max(startTime + 0.04, endTime),
        hasTrailingSpace,
      });
    }

    if (rawSpans.length > 0) {
      anyWordTimings = true;
      anySynced = true;

      // Merge adjacent syllable spans that have no whitespace between them into words
      const words: LyricWord[] = [];
      for (let i = 0; i < rawSpans.length; i++) {
        const sp = rawSpans[i];
        const prev = words[words.length - 1];
        const prevRaw = i > 0 ? rawSpans[i - 1] : null;
        if (prev && prevRaw && !prevRaw.hasTrailingSpace) {
          prev.text += sp.text;
          prev.endTime = Math.max(prev.endTime, sp.endTime);
        } else {
          words.push({
            text: sp.text,
            startTime: sp.startTime,
            endTime: sp.endTime,
          });
        }
      }

      const startTime = hasLineTiming ? pBegin : words[0].startTime;
      const lastWordEnd = words[words.length - 1].endTime;
      const endTime = pEnd > startTime ? pEnd : Math.max(startTime + 0.5, lastWordEnd);
      const fullText = words.map((w) => w.text).join(' ');

      lines.push({
        startTime,
        endTime,
        text: fullText,
        words,
      });
    } else {
      const fullText = stripTags(cleanedInner);
      if (!fullText) continue;
      if (pEnd <= pBegin) pEnd = Math.max(pBegin + 3.5, fallbackDurationSec ? pBegin + 4 : pBegin + 4);
      lines.push({
        startTime: pBegin,
        endTime: pEnd,
        text: fullText,
        words: [],
      });
    }
  }

  if (lines.length === 0) {
    return { source: 'none', synced: false, hasWordTimings: false, lines: [], plainText: '' };
  }

  if (anySynced) {
    lines.sort((a, b) => a.startTime - b.startTime);
    for (let i = 0; i < lines.length; i++) {
      const cur = lines[i];
      const next = lines[i + 1];
      if (cur.endTime <= cur.startTime) {
        cur.endTime = next
          ? Math.max(cur.startTime + 0.4, Math.min(next.startTime, cur.startTime + 10))
          : Math.max(cur.startTime + 3.5, fallbackDurationSec || cur.startTime + 4);
      }
      if (cur.words.length === 0) {
        cur.words = buildWordTimingsForLine(cur.text, cur.startTime, cur.endTime);
      }
    }

    // Insert instrumental interlude dots where gaps > 8s
    const withGaps: LyricLine[] = [];
    for (let i = 0; i < lines.length; i++) {
      const cur = lines[i];
      const next = lines[i + 1];
      withGaps.push(cur);
      if (next && next.startTime - cur.endTime > 7.5) {
        withGaps.push({
          startTime: cur.endTime + 0.6,
          endTime: next.startTime,
          text: '',
          words: [],
          isInstrumental: true,
        });
      }
    }

    return {
      source: 'apple',
      synced: true,
      hasWordTimings: anyWordTimings,
      lines: withGaps,
      plainText: lines.map((l) => l.text).join('\n'),
    };
  }

  return {
    source: 'apple',
    synced: false,
    hasWordTimings: false,
    lines,
    plainText: lines.map((l) => l.text).join('\n'),
  };
}

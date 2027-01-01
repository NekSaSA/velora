import type { LyricLine, LyricWord } from '../../electron/services/types';

export function cleanTrackTitle(raw: string): string {
  return raw
    .replace(
      /\s*\((?:official|lyric|audio|video|visualizer|hd|4k|hq|music video|explicit|clean|remaster(?:ed)?(?:\s*\d{4})?)[^)]*\)/gi,
      ''
    )
    .replace(
      /\s*\[(?:official|lyric|audio|video|visualizer|hd|4k|hq|music video|explicit|clean|remaster(?:ed)?(?:\s*\d{4})?)[^\]]*\]/gi,
      ''
    )
    .replace(/\s*\((?:feat\.?|ft\.?)[^)]*\)/gi, '')
    .replace(/\s+(?:feat\.?|ft\.?)\s+.+$/i, '')
    .trim();
}

const MEDIA_TYPE_LABEL_RE =
  /^(Песня|Композиция|Трек|Song|Track|Видео|Видеоклип|Video|Music Video|Клип|Эпизод|Выпуск|Episode|Подкаст|Podcast|Сингл|Single|Альбом|Album|EP|Titel|Lied|Musikvideo|Folge)$/i;

export function cleanArtistName(raw: string): string {
  const parts = raw
    .split(/,|&|•|·|\bfeat\.?\b|\bft\.?\b|\bx\b/i)
    .map((part) => part.replace(/\s*-\s*topic$/i, '').trim())
    .filter((part) => part.length > 0 && !MEDIA_TYPE_LABEL_RE.test(part));
  if (parts.length > 0) return parts[0];
  return raw.replace(/\s*-\s*topic$/i, '').trim();
}

export function parseLrcTimestamp(min: string, sec: string, frac?: string): number {
  const m = Number(min);
  const s = Number(sec);
  const f = frac ? Number(`0.${frac}`) : 0;
  return m * 60 + s + f;
}

/**
 * Generates Apple Music Sing-style word timings inside a synced lyric line.
 * Distributes timing proportionally to character/punctuation weight so every
 * synced song gets smooth word-by-word karaoke sweep.
 */
export function buildWordTimingsForLine(
  text: string,
  lineStart: number,
  lineEnd: number
): LyricWord[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const available = Math.max(0.4, lineEnd - lineStart - 0.12);

  const weights = tokens.map((w) => {
    const cleanLen = Math.max(1, w.replace(/[^\p{L}\p{N}]/gu, '').length);
    const punctPause = /[,;:.!?—–]$/.test(w) ? 1.45 : 0;
    return Math.pow(cleanLen, 0.85) + 0.55 + punctPause;
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  let cursor = lineStart;
  return tokens.map((token, idx) => {
    const dur = (weights[idx] / totalWeight) * available;
    const startTime = cursor;
    const endTime =
      idx === tokens.length - 1 ? Math.max(startTime + 0.15, lineEnd) : startTime + dur;
    cursor = endTime;
    return { text: token, startTime, endTime };
  });
}

export function parseSyncedLrcToKaraoke(lrc: string, fallbackDurationSec = 0): LyricLine[] {
  const rawLines = lrc.split(/\r?\n/);
  interface TempLine {
    startTime: number;
    rawText: string;
    explicitWords?: LyricWord[];
  }
  const parsed: TempLine[] = [];

  for (const line of rawLines) {
    const tsMatches = [...line.matchAll(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g)];
    if (tsMatches.length === 0) continue;

    const afterTags = line.replace(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g, '').trim();
    const hasWordTags = /<\d{1,2}:\d{2}(?:\.\d{1,3})?>/.test(afterTags);

    for (const m of tsMatches) {
      const startTime = parseLrcTimestamp(m[1], m[2], m[3]);
      if (hasWordTags) {
        const wordRegex = /<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>\s*([^<]+)/g;
        const explicitWords: LyricWord[] = [];
        let wm: RegExpExecArray | null;
        while ((wm = wordRegex.exec(afterTags)) !== null) {
          const wt = parseLrcTimestamp(wm[1], wm[2], wm[3]);
          const txt = wm[4].trim();
          if (txt) {
            explicitWords.push({ text: txt, startTime: wt, endTime: wt + 0.4 });
          }
        }
        for (let i = 0; i < explicitWords.length - 1; i++) {
          explicitWords[i].endTime = Math.max(
            explicitWords[i].startTime + 0.08,
            explicitWords[i + 1].startTime
          );
        }
        const plain = explicitWords.map((w) => w.text).join(' ');
        parsed.push({ startTime, rawText: plain, explicitWords });
      } else {
        parsed.push({ startTime, rawText: afterTags });
      }
    }
  }

  parsed.sort((a, b) => a.startTime - b.startTime);

  const lines: LyricLine[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const cur = parsed[i];
    const next = parsed[i + 1];
    const nextStart = next
      ? next.startTime
      : Math.max(cur.startTime + 4, fallbackDurationSec || cur.startTime + 5);
    const endTime = Math.max(cur.startTime + 0.4, Math.min(nextStart, cur.startTime + 12));

    if (!cur.rawText) {
      if (nextStart - cur.startTime >= 5) {
        lines.push({
          startTime: cur.startTime,
          endTime: nextStart,
          text: '',
          words: [],
          isInstrumental: true,
        });
      }
      continue;
    }

    const words =
      cur.explicitWords && cur.explicitWords.length > 0
        ? cur.explicitWords.map((w, idx) =>
            idx === cur.explicitWords!.length - 1
              ? { ...w, endTime: Math.max(w.startTime + 0.2, endTime) }
              : w
          )
        : buildWordTimingsForLine(cur.rawText, cur.startTime, endTime);

    lines.push({
      startTime: cur.startTime,
      endTime,
      text: cur.rawText,
      words,
    });

    if (next && next.startTime - cur.startTime > 9 && next.rawText) {
      const gapStart = Math.min(cur.startTime + 5.5, next.startTime - 2);
      if (next.startTime - gapStart >= 3) {
        lines.push({
          startTime: gapStart,
          endTime: next.startTime,
          text: '',
          words: [],
          isInstrumental: true,
        });
      }
    }
  }

  return lines;
}

export function plainTextToLyricsLines(plain: string): LyricLine[] {
  return plain
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((text) => ({ startTime: 0, endTime: 0, text, words: [] }));
}

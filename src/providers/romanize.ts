/**
 * Pure lyric romanization / transliteration helper.
 * Supports Russian/Ukrainian Cyrillic, Korean Hangul, and Japanese Hiragana/Katakana.
 * Returns null for lines that are already Latin/ASCII so English lyrics stay clean.
 */

const CYR_MAP: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch',
  ъ: '', ы: 'y', ь: "'", э: 'e', ю: 'yu', я: 'ya',
  і: 'i', ї: 'yi', є: 'ye', ґ: 'g',
};

const HANGUL_L = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h'];
const HANGUL_V = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i'];
const HANGUL_T = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'p', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't'];

const KANA_DIGRAPH: Record<string, string> = {
  きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo',
  しゃ: 'sha', しゅ: 'shu', しょ: 'sho',
  ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho',
  にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo',
  ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo',
  みゃ: 'mya', みゅ: 'myu', みょ: 'myo',
  りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo',
  ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
  じゃ: 'ja', じゅ: 'ju', じょ: 'jo',
  びゃ: 'bya', びゅ: 'byu', びょ: 'byo',
  ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
};

const KANA_MAP: Record<string, string> = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
  か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
  は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
  や: 'ya', ゆ: 'yu', よ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
  わ: 'wa', ゐ: 'wi', ゑ: 'we', を: 'o', ん: 'n', ゔ: 'vu',
  が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
  ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
  ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o',
  ゃ: 'ya', ゅ: 'yu', ょ: 'yo',
};

function toHiragana(ch: string): string {
  const cp = ch.codePointAt(0) || 0;
  if (cp >= 0x30a1 && cp <= 0x30f6) {
    return String.fromCodePoint(cp - 0x60);
  }
  return ch;
}

export function romanizeLine(text: string): string | null {
  if (!text || !text.trim()) return null;
  const hasNonLatin = /[\u0400-\u04FF\u3040-\u30FF\uAC00-\uD7A3]/.test(text);
  if (!hasNonLatin) return null;

  let out = '';
  let prevVowel = '';
  const chars = Array.from(text);

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const cp = ch.codePointAt(0) || 0;

    // Korean Hangul syllable decomposition
    if (cp >= 0xac00 && cp <= 0xd7a3) {
      const idx = cp - 0xac00;
      const l = Math.floor(idx / 588);
      const v = Math.floor((idx % 588) / 28);
      const t = idx % 28;
      const rom = HANGUL_L[l] + HANGUL_V[v] + HANGUL_T[t];
      out += rom;
      prevVowel = HANGUL_V[v].slice(-1);
      continue;
    }

    // Japanese Hiragana / Katakana
    if ((cp >= 0x3040 && cp <= 0x309f) || (cp >= 0x30a0 && cp <= 0x30ff)) {
      if (ch === 'ー') {
        out += prevVowel;
        continue;
      }
      const h = toHiragana(ch);
      if (h === 'っ') {
        const nextH = i + 1 < chars.length ? toHiragana(chars[i + 1]) : '';
        const nextRom = KANA_MAP[nextH] || '';
        if (nextRom && /^[bcdfghjklmnpqrstvwxyz]/.test(nextRom)) {
          out += nextRom[0];
        }
        continue;
      }
      const nextH = i + 1 < chars.length ? toHiragana(chars[i + 1]) : '';
      const digraph = KANA_DIGRAPH[h + nextH];
      if (digraph) {
        out += digraph;
        prevVowel = digraph.slice(-1);
        i++;
        continue;
      }
      const single = KANA_MAP[h];
      if (single !== undefined) {
        out += single;
        const m = single.match(/[aeiou]$/);
        prevVowel = m ? m[0] : '';
        continue;
      }
    }

    // Cyrillic (Russian / Ukrainian)
    const lower = ch.toLowerCase();
    if (CYR_MAP[lower] !== undefined) {
      const rep = CYR_MAP[lower];
      if (ch !== lower && rep.length > 0) {
        out += rep[0].toUpperCase() + rep.slice(1);
      } else {
        out += rep;
      }
      prevVowel = '';
      continue;
    }

    out += ch;
    prevVowel = '';
  }

  const cleaned = out.replace(/\s+/g, ' ').trim();
  return cleaned && cleaned !== text.trim() ? cleaned : null;
}

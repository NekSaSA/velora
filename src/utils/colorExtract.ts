export interface ExtractedPalette {
  accent: string;
  ambient1: string;
  ambient2: string;
  ambient3: string;
}

const DEFAULT_PALETTE: ExtractedPalette = {
  accent: '#FA243C',
  ambient1: '#4A1C2A',
  ambient2: '#1E1A2E',
  ambient3: '#141418',
};

const paletteCache = new Map<string, ExtractedPalette>();

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
    }
    h /= 6;
  }
  return [h * 360, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  const toHex = (v: number) =>
    Math.round(Math.max(0, Math.min(255, (v + m) * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

async function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function extractPaletteFromArtwork(url: string | undefined): Promise<ExtractedPalette> {
  if (!url) return DEFAULT_PALETTE;
  const hit = paletteCache.get(url);
  if (hit) return hit;

  try {
    let dataSrc: string | null = null;
    if (window.sonora?.art?.fetchDataUrl) {
      dataSrc = await window.sonora.art.fetchDataUrl(url);
    }
    const img = await loadImage(dataSrc || url);
    if (!img) return DEFAULT_PALETTE;

    const canvas = document.createElement('canvas');
    const size = 40;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return DEFAULT_PALETTE;
    ctx.drawImage(img, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);

    // 12-bucket hue histogram weighted by saturation & mid-luminance
    const buckets = Array.from({ length: 12 }, () => ({
      weight: 0,
      hSin: 0,
      hCos: 0,
      sSum: 0,
      lSum: 0,
    }));

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 180) continue;
      const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
      if (l < 0.08 || l > 0.94) continue;
      const bucketIdx = Math.floor(h / 30) % 12;
      const weight = 0.25 + s * 2.2 * (1 - Math.abs(l - 0.5) * 1.4);
      const rad = (h * Math.PI) / 180;
      const b = buckets[bucketIdx];
      b.weight += weight;
      b.hSin += Math.sin(rad) * weight;
      b.hCos += Math.cos(rad) * weight;
      b.sSum += s * weight;
      b.lSum += l * weight;
    }

    const ranked = buckets
      .filter((b) => b.weight > 0)
      .sort((a, b) => b.weight - a.weight);

    if (ranked.length === 0) return DEFAULT_PALETTE;

    const getHue = (b: (typeof ranked)[0]) =>
      ((Math.atan2(b.hSin, b.hCos) * 180) / Math.PI + 360) % 360;

    const primary = ranked[0];
    const h1 = getHue(primary);
    const s1 = Math.max(0.45, Math.min(0.88, primary.sSum / primary.weight));

    const secondary = ranked[1] || primary;
    const h2 = ranked.length > 1 ? getHue(secondary) : (h1 + 38) % 360;
    const s2 = Math.max(0.32, Math.min(0.75, secondary.sSum / secondary.weight));

    const palette: ExtractedPalette = {
      // Accent clamped to crisp vibrant Apple legibility on dark surfaces
      accent: hslToHex(h1, Math.min(0.92, s1 + 0.1), 0.6),
      ambient1: hslToHex(h1, Math.min(0.72, s1), 0.3),
      ambient2: hslToHex(h2, Math.min(0.68, s2), 0.22),
      ambient3: hslToHex(h1, 0.26, 0.09),
    };

    paletteCache.set(url, palette);
    return palette;
  } catch {
    return DEFAULT_PALETTE;
  }
}

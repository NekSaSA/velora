const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const rootDir = path.resolve(__dirname, '..');
const buildDir = path.join(rootDir, 'build');
const publicDir = path.join(rootDir, 'public');
fs.mkdirSync(buildDir, { recursive: true });
fs.mkdirSync(publicDir, { recursive: true });

// Crisp centered optical #FFFFFF Apple Music-style beamed eighth-note mark (256x256 viewBox).
// Solid flat #FA243C background — zero gradients, zero squircles.
const noteGroupMarkup = `
  <g fill="#FFFFFF" transform="translate(9 -3)">
    <path d="M90 83.2c0-5.4 3.8-10.1 9.1-11.2l82.6-17.8c5.6-1.2 10.3 3.1 10.3 8.8v103h-18V87.5L108 101.7V186H90V83.2z"/>
    <ellipse cx="77" cy="186" rx="31.5" ry="23.5" transform="rotate(-14 77 186)"/>
    <ellipse cx="161" cy="166" rx="31.5" ry="23.5" transform="rotate(-14 161 166)"/>
  </g>`.trim();

// 100% full-bleed opaque square for iOS Safari / PWA (no rounded corners, no transparent margins)
const fullBleedSvg = `
<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <rect x="0" y="0" width="256" height="256" fill="#FA243C"/>
  ${noteGroupMarkup}
</svg>`.trim();

// Clean circular-radius rounded tile for Windows desktop icons (rx=52 on 256x256, solid #FA243C)
const desktopSvg = `
<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <rect x="8" y="8" width="240" height="240" rx="52" fill="#FA243C"/>
  ${noteGroupMarkup}
</svg>`.trim();

function buildMultiIco(pngBuffers) {
  // PNG-in-ICO format: 6-byte header + 16-byte directory per image + raw PNG bytes
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(count, 4);

  const dir = Buffer.alloc(16 * count);
  let offset = 6 + 16 * count;

  pngBuffers.forEach(({ size, buf }, i) => {
    const entryOffset = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, entryOffset + 0); // width (0 = 256)
    dir.writeUInt8(size >= 256 ? 0 : size, entryOffset + 1); // height (0 = 256)
    dir.writeUInt8(0, entryOffset + 2); // color palette
    dir.writeUInt8(0, entryOffset + 3); // reserved
    dir.writeUInt16LE(1, entryOffset + 4); // planes
    dir.writeUInt16LE(32, entryOffset + 6); // bpp
    dir.writeUInt32LE(buf.length, entryOffset + 8); // size
    dir.writeUInt32LE(offset, entryOffset + 12); // offset
    offset += buf.length;
  });

  return Buffer.concat([header, dir, ...pngBuffers.map((p) => p.buf)]);
}

async function renderSvgToPng(win, svg, size, opaqueBg) {
  const dataUrl = await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
    const c = document.getElementById('c');
    c.width = ${size};
    c.height = ${size};
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, ${size}, ${size});
    ${opaqueBg ? `ctx.fillStyle = ${JSON.stringify(opaqueBg)}; ctx.fillRect(0, 0, ${size}, ${size});` : ''}
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, 0, ${size}, ${size});
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = reject;
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(${JSON.stringify(svg)});
  })`);
  return Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 560,
    height: 560,
    show: false,
    webPreferences: { offscreen: true },
  });

  const html = `<!doctype html><html><body style="margin:0;background:transparent;"><canvas id="c"></canvas></body></html>`;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

  // 1. iOS / PWA full-bleed opaque icons (#FA243C edge-to-edge)
  const pwaSizes = [512, 192, 180];
  for (const size of pwaSizes) {
    const buf = await renderSvgToPng(win, fullBleedSvg, size, '#FA243C');
    const name = `icon-${size}.png`;
    fs.writeFileSync(path.join(buildDir, name), buf);
    fs.writeFileSync(path.join(publicDir, name), buf);
  }

  // 2. Desktop Windows rounded icons (rx=52 on 256x256, solid #FA243C)
  const icoSizes = [256, 128, 64, 48, 32, 16];
  const pngBuffers = [];
  for (const size of icoSizes) {
    const buf = await renderSvgToPng(win, desktopSvg, size, null);
    pngBuffers.push({ size, buf });
    if (size === 256) {
      fs.writeFileSync(path.join(buildDir, 'icon.png'), buf);
      fs.writeFileSync(path.join(publicDir, 'icon.png'), buf);
    }
  }

  const icoBuf = buildMultiIco(pngBuffers);
  fs.writeFileSync(path.join(buildDir, 'icon.ico'), icoBuf);

  console.log('ICON_GENERATED:', {
    pwaSizes,
    icoSizes,
    desktopPngBytes: pngBuffers[0].buf.length,
    icoBytes: icoBuf.length,
  });
  app.exit(0);
});

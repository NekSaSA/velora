const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const outDir = path.resolve(__dirname, '..', 'build');
fs.mkdirSync(outDir, { recursive: true });

// Clean solid crimson Apple Music-style app tile with crisp centered beamed eighth note
const svgMarkup = `
<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <rect x="8" y="8" width="240" height="240" rx="54" fill="#FA243C"/>
  <path d="M178 58c2.2 0 4 1.8 4 4v102.5c0 17.4-15.7 31.5-35 31.5s-35-14.1-35-31.5 15.7-31.5 35-31.5c5.8 0 11.3 1.3 16.1 3.6V91.2l-62 14.3v75c0 17.4-15.7 31.5-35 31.5s-35-14.1-35-31.5S46.8 149 66.1 149c5.8 0 11.3 1.3 16.1 3.6V83.5c0-4.2 2.9-7.8 7-8.8L174.1 58.2c1.3-.1 2.6-.2 3.9-.2z" fill="#FFFFFF" transform="translate(8 -12)"/>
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

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 300,
    height: 300,
    show: false,
    webPreferences: { offscreen: true },
  });

  const html = `<!doctype html><html><body style="margin:0;background:transparent;"><canvas id="c"></canvas></body></html>`;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

  const sizes = [512, 256, 192, 180, 128, 64, 48, 32, 16];
  const pngBuffers = [];

  for (const size of sizes) {
    const dataUrl = await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const c = document.getElementById('c');
      c.width = ${size};
      c.height = ${size};
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, ${size}, ${size});
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, 0, 0, ${size}, ${size});
        resolve(c.toDataURL('image/png'));
      };
      img.onerror = reject;
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(${JSON.stringify(svgMarkup)});
    })`);
    const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    const buf = Buffer.from(b64, 'base64');
    if (size <= 256 && size !== 192 && size !== 180) {
      pngBuffers.push({ size, buf });
    }
    if (size === 256) {
      fs.writeFileSync(path.join(outDir, 'icon.png'), buf);
    } else if (size === 180) {
      fs.writeFileSync(path.join(outDir, 'icon-180.png'), buf);
    } else if (size === 192) {
      fs.writeFileSync(path.join(outDir, 'icon-192.png'), buf);
    } else if (size === 512) {
      fs.writeFileSync(path.join(outDir, 'icon-512.png'), buf);
    }
  }

  const icoBuf = buildMultiIco(pngBuffers);
  fs.writeFileSync(path.join(outDir, 'icon.ico'), icoBuf);
  console.log('ICON_GENERATED:', {
    pngBytes: pngBuffers[0].buf.length,
    icoBytes: icoBuf.length,
    sizes,
  });
  app.exit(0);
});

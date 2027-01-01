import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

// Lightweight TS transpiler loader for pure modules
function loadTsModule(relPath) {
  const abs = path.resolve(process.cwd(), relPath);
  const src = fs.readFileSync(abs, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', transpiled);
  const localRequire = (spec) => {
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const nextAbs = path.resolve(path.dirname(abs), spec);
      if (fs.existsSync(nextAbs + '.ts')) {
        return loadTsModule(path.relative(process.cwd(), nextAbs + '.ts'));
      }
      if (fs.existsSync(nextAbs)) {
        return loadTsModule(path.relative(process.cwd(), nextAbs));
      }
    }
    return {};
  };
  fn(localRequire, mod, mod.exports);
  return mod.exports;
}

const ttml = loadTsModule('src/providers/ttmlParser.ts');
const am = loadTsModule('src/providers/appleMusicParser.ts');

test('parseAppleTtmlToKaraoke parses syllable spans and merges syllables inside same word', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/ns/ttml">
    <body><div>
      <p begin="00:01:02.500" end="00:01:06.200">
        <span begin="00:01:02.500" end="00:01:02.800">Hel</span><span begin="00:01:02.800" end="00:01:03.200">lo</span>
        <span begin="00:01:03.400" end="00:01:04.100">world</span>
      </p>
    </div></body>
  </tt>`;
  const res = ttml.parseAppleTtmlToKaraoke(xml, 180);
  assert.equal(res.source, 'apple');
  assert.equal(res.synced, true);
  assert.equal(res.hasWordTimings, true);
  assert.equal(res.lines.length, 1);
  assert.equal(res.lines[0].text, 'Hello world');
  assert.equal(res.lines[0].words.length, 2);
  assert.equal(res.lines[0].words[0].text, 'Hello');
  assert.equal(res.lines[0].words[0].startTime, 62.5);
  assert.equal(res.lines[0].words[0].endTime, 63.2);
  assert.equal(res.lines[0].words[1].text, 'world');
});

test('parseAppleTtmlToKaraoke parses line-only TTML and synthesizes word timings', () => {
  const xml = `<tt><body><div>
    <p begin="10.5s" end="14.0s">Soft glowing lights</p>
    <p begin="14.2s" end="17.5s">Across the room</p>
  </div></body></tt>`;
  const res = ttml.parseAppleTtmlToKaraoke(xml, 120);
  assert.equal(res.source, 'apple');
  assert.equal(res.synced, true);
  assert.equal(res.hasWordTimings, false);
  assert.equal(res.lines.length, 2);
  assert.equal(res.lines[0].startTime, 10.5);
  assert.equal(res.lines[0].words.length, 3);
  assert.equal(res.lines[1].text, 'Across the room');
});

test('upscaleAppleArtwork replaces width, height, and format tokens', () => {
  const url = 'https://is1-ssl.mzstatic.com/image/thumb/abc/{w}x{h}bb.{f}';
  assert.equal(
    am.upscaleAppleArtwork({ url }, 1080),
    'https://is1-ssl.mzstatic.com/image/thumb/abc/1080x1080bb.jpg'
  );
  assert.equal(am.upscaleAppleArtwork(null, 600), '');
});

test('resolveStorefront respects explicit selection and falls back to account or de', () => {
  assert.equal(am.resolveStorefront('us', 'de'), 'us');
  assert.equal(am.resolveStorefront('auto', 'fr'), 'fr');
  assert.equal(am.resolveStorefront('auto', ''), 'de');
  assert.equal(am.resolveStorefront(undefined, undefined), 'de');
});

test('parseAppleChartsToShelves normalizes top songs, albums, and playlists', () => {
  const payload = {
    results: {
      songs: [
        {
          name: 'Top Songs',
          data: [
            {
              id: '123456',
              type: 'songs',
              attributes: {
                name: 'Midnight Drive',
                artistName: 'Test Artist',
                albumName: 'Night EP',
                durationInMillis: 195000,
                artwork: { url: 'https://img/{w}x{h}.{f}' },
              },
            },
          ],
        },
      ],
      albums: [
        {
          name: 'Top Albums',
          data: [
            {
              id: '999',
              type: 'albums',
              attributes: {
                name: 'Night EP',
                artistName: 'Test Artist',
                releaseDate: '2025-02-14',
                artwork: { url: 'https://img/{w}x{h}.{f}' },
              },
            },
          ],
        },
      ],
    },
  };
  const { shelves, topTracks } = am.parseAppleChartsToShelves(payload);
  assert.equal(shelves.length, 2);
  assert.equal(topTracks.length, 1);
  assert.equal(topTracks[0].durationText, '3:15');
  assert.equal(topTracks[0].provider, 'apple');
  assert.equal(topTracks[0].thumbnail, 'https://img/600x600.jpg');
});

test('parseAppleAlbumDetail builds tracks with album artwork fallback', () => {
  const detail = am.parseAppleAlbumDetail({
    id: 'al-1',
    type: 'albums',
    attributes: {
      name: 'Glass Cities',
      artistName: 'Maya',
      releaseDate: '2026-01-01',
      artwork: { url: 'https://img/{w}x{h}.{f}' },
    },
    relationships: {
      tracks: {
        data: [
          {
            id: 't-1',
            type: 'songs',
            attributes: {
              name: 'Opening',
              artistName: 'Maya',
              durationInMillis: 125000,
            },
          },
        ],
      },
    },
  });
  assert.equal(detail.thumbnail, 'https://img/1080x1080.jpg');
  assert.equal(detail.tracks.length, 1);
  assert.equal(detail.tracks[0].thumbnail, 'https://img/600x600.jpg');
  assert.equal(detail.tracks[0].album?.name, 'Glass Cities');
});

test('ytmCmd expression wraps cleanly inside EvalAsyncInWebView await (...)', () => {
  const bridgeSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/bridge/webview2Bridge.ts'), 'utf8');
  assert.ok(!bridgeSrc.includes("window.postMessage(${msg}, '*'); true;"), 'Semicolon inside await(...) causes SyntaxError');
  const msg = JSON.stringify({ source: 'sonora-engine-cmd', type: 'load', videoId: 'abc' });
  const expr = `(() => { window.postMessage(${msg}, '*'); return true; })()`;
  const wrapped = `async () => { const __r = await (${expr}); return __r; }`;
  assert.doesNotThrow(() => new Function(`return (${wrapped});`));
});

test('APPLE_ENGINE_SCRIPT auth state checks MusicKit, userToken, and emits authChanged on getAuthState', () => {
  const mod = loadTsModule('src/providers/appleEngineScript.ts');
  const src = mod.APPLE_ENGINE_SCRIPT;
  assert.ok(typeof src === 'string' && src.includes('__sonoraApple'));
  assert.doesNotThrow(() => new Function(src));

  const posted = [];
  let fakeMk = null;
  const fakeWin = {
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    chrome: { webview: { postMessage: (raw) => posted.push(JSON.parse(raw)) } },
    setInterval: () => 1,
    location: { href: 'https://music.apple.com/de' },
    get MusicKit() {
      return fakeMk ? { getInstance: () => fakeMk } : undefined;
    },
  };
  const fakeDoc = {
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ addEventListener: () => {} }),
    documentElement: { appendChild: () => {} },
  };
  const run = new Function('window', 'document', 'location', src);
  run(fakeWin, fakeDoc, fakeWin.location);

  // 1) Initially signed out
  const st0 = fakeWin.__sonoraApple.getAuthState();
  assert.equal(st0.signedIn, false);
  assert.equal(st0.hasMusicKit, false);

  // 2) MusicKit reports musicUserToken even before isAuthorized flips -> signedIn true + authChanged event emitted
  fakeMk = {
    isAuthorized: false,
    musicUserToken: 'tok_abc',
    storefrontId: 'de',
    addEventListener: () => {},
  };
  const st1 = fakeWin.__sonoraApple.getAuthState();
  assert.equal(st1.signedIn, true);
  assert.equal(st1.storefront, 'de');
  assert.ok(
    posted.some((m) => m.event === 'authChanged' && m.payload.signedIn === true),
    'Expected authChanged(signedIn: true) to be emitted on getAuthState()'
  );
});

test('webview2Bridge auth sync guards apple:loginClosed, provider.set refresh, and deferred ytvideo:windowClosed', () => {
  const bridgeSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/bridge/webview2Bridge.ts'), 'utf8');
  assert.ok(bridgeSrc.includes("onEvent('apple:loginClosed'"), 'Must handle apple:loginClosed');
  assert.ok(bridgeSrc.includes('payload?.reloadedYtm'), 'Must defer auth refresh when _ytmView is reloading');
  assert.ok(bridgeSrc.includes('if (payload?.autoClosed)'), 'Must handle auto-closed consent/login dialog');
  assert.ok(bridgeSrc.includes('window.setTimeout(() => {') && bridgeSrc.includes('void refreshYtmAuth(true);'), 'Must defer auth refresh on auto-closed consent/login dialog');
  assert.ok(bridgeSrc.includes('if (st.onOrigin === false)'), 'Must not mark signed out on non-YTM origin');
  assert.ok(bridgeSrc.includes("if (getProvider() === 'ytm') {\n          emitLocal('auth:changed', ytmState);") || bridgeSrc.includes("if (getProvider() === 'ytm') {\r\n          emitLocal('auth:changed', ytmState);"), 'Must not emit Apple state when importing YTM cookies');
  assert.ok(bridgeSrc.includes('await refreshYtmAuth(true);'), 'Must refresh YTM auth on provider switch');

  const appCtxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/context/AppContext.tsx'), 'utf8');
  assert.ok(appCtxSrc.includes('switchingProviderRef'), 'AppContext must suppress spurious sign-out toasts during provider switch');
  assert.ok(appCtxSrc.includes('prevSignedInRef'), 'AppContext must only toast genuine signedIn transitions');
  assert.ok(appCtxSrc.includes("const provider: MusicProvider = settings.provider || 'apple';"), 'AppContext provider fallback must match DEFAULT_SETTINGS');
});

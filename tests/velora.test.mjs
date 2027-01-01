import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

function loadTs(relPath) {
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
  fn(() => ({}), mod, mod.exports);
  return mod.exports;
}

const i18n = loadTs('src/i18n/index.ts');
const rom = loadTs('src/providers/romanize.ts');
const sb = loadTs('src/providers/sponsorBlock.ts');
const sub = loadTs('src/providers/subsonicClient.ts');
const ytSubs = loadTs('src/providers/ytSubtitles.ts');
const upd = loadTs('src/utils/updater.ts');

test('i18n translates EN/RU/DE and interpolates variables', () => {
  assert.equal(i18n.t('en', 'nav.home'), 'Home');
  assert.equal(i18n.t('ru', 'nav.home'), 'Главная');
  assert.equal(i18n.t('de', 'nav.home'), 'Startseite');
  assert.equal(i18n.t('en', 'settings.updateAvailable', { v: '3.1.0' }), 'Version 3.1.0 is available');
});

test('romanizeLine transliterates Cyrillic, Hangul, Kana and skips pure Latin', () => {
  assert.equal(rom.romanizeLine('Hello world'), null);
  assert.equal(rom.romanizeLine('Привет мир'), 'Privet mir');
  assert.equal(rom.romanizeLine('사랑'), 'sarang');
  assert.equal(rom.romanizeLine('こんにちは'), 'konnichiha');
  assert.equal(rom.romanizeLine('コーヒー'), 'koohii');
});

test('SponsorBlock parses, sorts, and locates active segments', () => {
  const segs = sb.parseSponsorSegments([
    { UUID: 'u2', segment: [120, 150], category: 'outro' },
    { UUID: 'u1', segment: [10, 42.5], category: 'sponsor' },
    { UUID: 'bad', segment: [5, 5.2], category: 'sponsor' },
  ]);
  assert.equal(segs.length, 2);
  assert.equal(segs[0].uuid, 'u1');
  assert.equal(sb.findActiveSponsorSegment(segs, 20)?.category, 'sponsor');
  assert.equal(sb.findActiveSponsorSegment(segs, 50), null);
});

test('Subsonic client computes RFC 1321 MD5, builds auth URL, and parses tracks', () => {
  assert.equal(sub.md5Hex(''), 'd41d8cd98f00b204e9800998ecf8427e');
  assert.equal(sub.md5Hex('hello'), '5d41402abc4b2a76b9719d911017c592');
  const cfg = { url: 'https://music.example.com/', username: 'alice', password: 'secret' };
  const url = sub.buildSubsonicUrl(cfg, 'ping.view', undefined, 'salt123');
  assert.ok(url.startsWith('https://music.example.com/rest/ping.view?'));
  assert.ok(url.includes(`t=${sub.md5Hex('secretsalt123')}`));
  const tracks = sub.parseSubsonicSongs(
    {
      'subsonic-response': {
        randomSongs: {
          song: [{ id: '42', title: 'Track A', artist: 'Artist B', duration: 185, coverArt: 'c1' }],
        },
      },
    },
    cfg
  );
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].videoId, 'nav:42');
  assert.equal(tracks[0].durationText, '3:05');
  assert.equal(tracks[0].source, 'navidrome');
  assert.ok(tracks[0].streamUrl.includes('stream.view'));
});

test('formatCuesToSrt exports valid dual SRT subtitles', () => {
  const srt = ytSubs.formatCuesToSrt([
    { startMs: 1250, endMs: 4000, primary: 'Hello', secondary: 'Привет' },
    { startMs: 3661005, endMs: 3664000, primary: 'Next' },
  ]);
  assert.ok(srt.includes('00:00:01,250 --> 00:00:04,000\nHello\nПривет'));
  assert.ok(srt.includes('01:01:01,005 --> 01:01:04,000\nNext'));
});

test('compareSemver orders versions properly', () => {
  assert.equal(upd.compareSemver('v3.0.1', '3.0.0'), 1);
  assert.equal(upd.compareSemver('3.0.0', 'v3.0.0'), 0);
  assert.equal(upd.compareSemver('2.9.9', '3.0.0'), -1);
});

test('SponsorBlock merges overlapping and contiguous segments', () => {
  const segs = sb.parseSponsorSegments([
    { UUID: 'a', segment: [10, 25], category: 'intro' },
    { UUID: 'b', segment: [15, 40], category: 'sponsor' },
    { UUID: 'c', segment: [40.2, 48], category: 'selfpromo' },
    { UUID: 'd', segment: [90, 100], category: 'outro' },
  ]);
  assert.equal(segs.length, 2);
  assert.equal(segs[0].startSec, 10);
  assert.equal(segs[0].endSec, 48);
  assert.equal(segs[1].startSec, 90);
});

test('Subsonic rejects unsafe schemes and handles single-object responses', () => {
  assert.throws(() =>
    sub.buildSubsonicUrl({ url: 'javascript:alert(1)', username: 'a', password: 'b' }, 'ping.view')
  );
  assert.throws(() =>
    sub.buildSubsonicUrl({ url: 'file:///C:/Windows', username: 'a', password: 'b' }, 'ping.view')
  );
  const cfg = { url: 'https://nav.example.com', username: 'u', password: 'p' };
  const s1 = sub.buildSubsonicUrl(cfg, 'ping.view');
  const s2 = sub.buildSubsonicUrl(cfg, 'ping.view');
  const salt1 = new URL(s1).searchParams.get('s');
  const salt2 = new URL(s2).searchParams.get('s');
  assert.ok(salt1 && salt1.length >= 10);
  assert.ok(salt2 && salt2.length >= 10);
  const tracks = sub.parseSubsonicSongs(
    {
      'subsonic-response': {
        randomSongs: {
          song: { id: 'single-1', title: 'Solo Track', artist: 'Solo', duration: 90 },
        },
      },
    },
    cfg
  );
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].videoId, 'nav:single-1');
});

test('compareSemver orders prerelease tags correctly', () => {
  assert.equal(upd.compareSemver('3.0.1-alpha', '3.0.1'), -1);
  assert.equal(upd.compareSemver('3.0.1', '3.0.1-beta'), 1);
  assert.equal(upd.compareSemver('3.0.0-rc.1', '3.0.0'), -1);
  assert.equal(upd.compareSemver('3.0.1.2', '3.0.1.1'), 1);
});

test('i18n interpolation does not expand dollar replacement tokens', () => {
  assert.equal(
    i18n.t('en', 'settings.updateAvailable', { v: '$&1.0' }),
    'Version $&1.0 is available'
  );
});

test('ytSubtitles decodeHtmlEntities ignores out-of-range numeric entities', () => {
  const out = ytSubs.decodeHtmlEntities('ok &#x110000; &#99999999999; &#65;');
  assert.equal(out, 'ok   A');
});

test('romanizeLine resets prolonged vowel across whitespace and maps ゔ', () => {
  assert.equal(rom.romanizeLine('か ー'), 'ka');
  assert.equal(rom.romanizeLine('か ーか'), 'ka ka');
  assert.equal(rom.romanizeLine('ゔぁ'), 'vua');
});

test('v3.1.4 bridge guards and APP_VERSION match release', () => {
  assert.equal(upd.APP_VERSION, '3.1.4');
  const bridgeSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/bridge/webview2Bridge.ts'), 'utf8');
  assert.ok(bridgeSrc.includes("'navidrome:fetch'"));
  assert.ok(bridgeSrc.includes("'auth:openYtmLogin'"));
  assert.ok(bridgeSrc.includes('settingsSaveChain'));
  const evalIdx = bridgeSrc.indexOf('await ytVideoEval(');
  const clearIdx = bridgeSrc.indexOf('if (activeYtStartSec === sentStartSec) activeYtStartSec = 0;');
  assert.ok(evalIdx !== -1 && clearIdx > evalIdx);
});

function loadTsWithDeps(relPath, stubs = {}, cache = new Map()) {
  const abs = path.resolve(process.cwd(), relPath);
  if (cache.has(abs)) return cache.get(abs).exports;
  const src = fs.readFileSync(abs, 'utf8');
  const transpiled = ts.transpileModule(src, {
    fileName: abs,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  cache.set(abs, mod);
  const localRequire = (spec) => {
    if (spec in stubs) return stubs[spec];
    if (spec.startsWith('.')) {
      const base = path.resolve(path.dirname(abs), spec);
      for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return loadTsWithDeps(path.relative(process.cwd(), candidate), stubs, cache);
        }
      }
    }
    return {};
  };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(localRequire, mod, mod.exports);
  return mod.exports;
}

const artistLinksMod = loadTsWithDeps('src/components/ArtistLinks.tsx', {
  react: { default: { Fragment: Symbol('Fragment'), createElement: () => null }, Fragment: Symbol('Fragment'), createElement: () => null },
  '../context/AppContext': { useApp: () => ({ openArtist: () => {} }) },
});
const standalone = loadTsWithDeps('src/mobile/standaloneProvider.ts');

test('splitArtistRefs splits multi-artist strings, preserves ids, and handles placeholders', () => {
  assert.deepEqual(
    artistLinksMod.splitArtistRefs([{ name: 'Artist A, Artist B' }]),
    [{ name: 'Artist A' }, { name: 'Artist B' }]
  );
  assert.deepEqual(
    artistLinksMod.splitArtistRefs([{ name: 'Daft Punk & Pharrell Williams' }]),
    [{ name: 'Daft Punk' }, { name: 'Pharrell Williams' }]
  );
  assert.deepEqual(
    artistLinksMod.splitArtistRefs(undefined, 'The Weeknd feat. Ariana Grande'),
    [{ name: 'The Weeknd' }, { name: 'Ariana Grande' }]
  );
  assert.deepEqual(
    artistLinksMod.splitArtistRefs(undefined, 'Drake ft. Future × 21 Savage'),
    [{ name: 'Drake' }, { name: 'Future' }, { name: '21 Savage' }]
  );
  // Preserves explicit artist id and does not split an identified artist name
  assert.deepEqual(
    artistLinksMod.splitArtistRefs([
      { name: 'Tyler, The Creator', id: 'ar1' },
      { name: 'Kali Uchis', id: 'ar2' },
    ]),
    [
      { name: 'Tyler, The Creator', id: 'ar1' },
      { name: 'Kali Uchis', id: 'ar2' },
    ]
  );
  assert.deepEqual(
    artistLinksMod.splitArtistRefs([{ name: 'Tyler, The Creator', id: 'ar1' }]),
    [{ name: 'Tyler, The Creator', id: 'ar1' }]
  );
  assert.deepEqual(artistLinksMod.splitArtistRefs([], ''), []);
  assert.deepEqual(artistLinksMod.splitArtistRefs([{ name: '   ' }], '   '), []);

  // Verify placeholder names are ignored by both ArtistLinks click gating and AppContext.openArtist
  const artistLinksSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ArtistLinks.tsx'), 'utf8');
  const appContextSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/context/AppContext.tsx'), 'utf8');
  for (const placeholder of ['unknown artist', 'неизвестный исполнитель', 'velora', 'sonora']) {
    assert.ok(artistLinksSrc.toLowerCase().includes(placeholder), `ArtistLinks ignores ${placeholder}`);
  }
  assert.ok(appContextSrc.includes('IGNORED_ARTIST_NAMES.has(cleanName.toLowerCase())'));
});

test('lookup: artist resolution is wired in webview2Bridge.ts and standaloneProvider.ts', () => {
  const bridgeSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/bridge/webview2Bridge.ts'), 'utf8');
  const standaloneSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/mobile/standaloneProvider.ts'), 'utf8');
  const typesSrc = fs.readFileSync(path.resolve(process.cwd(), 'electron/services/types.ts'), 'utf8');

  assert.ok(bridgeSrc.includes("if (browseId.startsWith('lookup:'))"));
  assert.ok(bridgeSrc.includes("types: 'artists,songs,albums'"));
  assert.ok(bridgeSrc.includes("bridge.ytm.getArtist(matched.browseId)"));

  assert.ok(standaloneSrc.includes("if (browseId.startsWith('lookup:'))"));
  assert.ok(standaloneSrc.includes("browseId: `lookup:${fallbackName}`"));

  assert.ok(/mobileServer\s*:\s*true/.test(typesSrc));
});

test('standaloneProvider normalizes iTunes songs/albums/artists and upscales artwork', () => {
  assert.equal(
    standalone.upscaleItunesArtwork('http://is1-ssl.mzstatic.com/image/thumb/a/b/100x100bb.jpg'),
    'https://is1-ssl.mzstatic.com/image/thumb/a/b/600x600bb.jpg'
  );
  assert.equal(
    standalone.upscaleItunesArtwork('https://is1-ssl.mzstatic.com/image/thumb/a/b/100x100bb.webp', 600),
    'https://is1-ssl.mzstatic.com/image/thumb/a/b/600x600bb.jpg'
  );
  assert.equal(standalone.upscaleItunesArtwork(''), '');

  const track = standalone.normalizeItunesTrack({
    trackId: 12345,
    trackName: 'Blinding Lights',
    artistId: 479756766,
    artistName: 'The Weeknd',
    collectionId: 1499378108,
    collectionName: 'After Hours',
    trackTimeMillis: 200040,
    artworkUrl100: 'http://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg',
    previewUrl: 'http://audio-ssl.itunes.apple.com/preview.m4a',
    trackExplicitness: 'explicit',
  });
  assert.equal(track.videoId, 'itunes:12345');
  assert.equal(track.durationSec, 200);
  assert.equal(track.durationText, '3:20');
  assert.equal(track.artists[0].id, 'itunes:479756766');
  assert.equal(track.album.id, 'itunes:1499378108');
  assert.equal(track.thumbnail, 'https://is1-ssl.mzstatic.com/image/thumb/600x600bb.jpg');
  assert.equal(track.previewUrl, 'https://audio-ssl.itunes.apple.com/preview.m4a');
  assert.equal(track.isExplicit, true);
  assert.equal(track.source, 'apple');
  assert.equal(standalone.normalizeItunesTrack({ trackName: 'Missing ID' }), null);

  const album = standalone.normalizeItunesAlbum({
    collectionId: 1499378108,
    collectionName: 'After Hours',
    artistId: 479756766,
    artistName: 'The Weeknd',
    releaseDate: '2020-03-20T07:00:00Z',
    artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg',
  });
  assert.equal(album.browseId, 'itunes:1499378108');
  assert.equal(album.artistId, 'itunes:479756766');
  assert.equal(album.year, '2020');
  assert.equal(album.thumbnail, 'https://is1-ssl.mzstatic.com/image/thumb/600x600bb.jpg');

  const artist = standalone.normalizeItunesArtist({
    artistId: 479756766,
    artistName: 'The Weeknd',
    primaryGenreName: 'R&B/Soul',
    artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg',
  });
  assert.equal(artist.browseId, 'itunes:479756766');
  assert.equal(artist.name, 'The Weeknd');
  assert.equal(artist.subscribers, 'R&B/Soul');
  assert.equal(artist.thumbnail, 'https://is1-ssl.mzstatic.com/image/thumb/600x600bb.jpg');
});

test('standaloneProvider mode detection and stream/radio extractors work safely', () => {
  assert.equal(standalone.shouldUseStandaloneMode('neksasa.github.io', 'https:', ''), true);
  assert.equal(standalone.shouldUseStandaloneMode('example.com', 'https:', ''), true);
  assert.equal(standalone.shouldUseStandaloneMode('neksasa.github.io', 'https:', 'http://192.168.1.5:3456'), false);
  assert.equal(standalone.shouldUseStandaloneMode('192.168.1.5', 'http:', ''), false);
  assert.equal(standalone.shouldUseStandaloneMode('localhost', 'http:', ''), false);

  assert.equal(standalone.isLanOrLocalHostname('192.168.0.10'), true);
  assert.equal(standalone.isLanOrLocalHostname('10.0.0.2'), true);
  assert.equal(standalone.isLanOrLocalHostname('172.16.0.5'), true);
  assert.equal(standalone.isLanOrLocalHostname('neksasa.github.io'), false);

  const station = standalone.normalizeRadioStation({
    stationuuid: 'st-1',
    name: 'Radio Swiss Pop',
    url_resolved: 'https://stream.srg-ssr.ch/m/rsp/mp3_128',
    favicon: 'http://insecure.example/icon.png',
    countrycode: 'CH',
    tags: 'pop, hits, classics',
    bitrate: 128,
    votes: 1000,
  });
  assert.equal(station.id, 'st-1');
  assert.equal(station.favicon, ''); // drops non-https favicon
  assert.equal(station.tags, 'pop · hits');
  assert.equal(
    standalone.normalizeRadioStation({ stationuuid: 'bad', name: 'Bad', url: 'javascript:alert(1)' }),
    null
  );

  assert.equal(
    standalone.extractPipedAudioStream({
      audioStreams: [
        { url: 'https://a.example/low.m4a', mimeType: 'audio/mp4', bitrate: 64000 },
        { url: 'https://a.example/high.m4a', mimeType: 'audio/mp4', bitrate: 160000 },
        { url: 'https://a.example/webm.webm', mimeType: 'audio/webm', bitrate: 256000 },
      ],
    }),
    'https://a.example/high.m4a'
  );
  assert.equal(standalone.extractPipedVideoId({ items: [{ url: '/watch?v=dQw4w9WgXcQ' }] }), 'dQw4w9WgXcQ');
  assert.equal(standalone.extractInvidiousVideoId([{ videoId: 'dQw4w9WgXcQ' }]), 'dQw4w9WgXcQ');
  assert.equal(standalone.isYouTubeId('dQw4w9WgXcQ'), true);
  assert.equal(standalone.isYouTubeId('itunes:12345'), false);
});

test('mobile.html relative asset links, manifest.webmanifest, sw.js, and dist icons are valid', () => {
  const mobileHtml = fs.readFileSync(path.resolve(process.cwd(), 'mobile.html'), 'utf8');
  const distMobileHtml = fs.readFileSync(path.resolve(process.cwd(), 'dist/mobile.html'), 'utf8');
  const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');

  for (const html of [mobileHtml, distMobileHtml]) {
    assert.ok(html.includes('href="./icon-180.png"'));
    assert.ok(html.includes('href="./icon-192.png"'));
    assert.ok(html.includes('href="./manifest.webmanifest"'));
    assert.ok(!html.includes('href="/icon-180.png"'));
    assert.ok(!html.includes('href="/manifest.webmanifest"'));
  }
  assert.ok(indexHtml.includes('href="./icon.png"'));

  const manifestPath = path.resolve(process.cwd(), 'dist/manifest.webmanifest');
  const swPath = path.resolve(process.cwd(), 'dist/sw.js');
  const icon180Path = path.resolve(process.cwd(), 'dist/icon-180.png');
  assert.ok(fs.existsSync(manifestPath));
  assert.ok(fs.existsSync(swPath));
  assert.ok(fs.existsSync(icon180Path));

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.name, 'Velora');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.icons[0].src, './icon-192.png');
  assert.equal(manifest.icons[1].src, './icon-512.png');

  const sw = fs.readFileSync(swPath, 'utf8');
  assert.ok(sw.includes("'/api/'"));
  assert.ok(sw.includes("headers.has('range')"));
  assert.ok(sw.includes("url.origin !== self.location.origin"));

  const icon180 = fs.readFileSync(icon180Path);
  assert.equal(icon180.readUInt32BE(16), 180);
  assert.equal(icon180.readUInt32BE(20), 180);
});

test('cleanArtistName and ytmParser skip YTM media-type labels like Композиция', () => {
  const lyricsCore = loadTs('src/providers/lyricsCore.ts');
  assert.equal(lyricsCore.cleanArtistName('Композиция, Tate McRae'), 'Tate McRae');
  assert.equal(lyricsCore.cleanArtistName('Song • Billie Eilish'), 'Billie Eilish');
  assert.equal(lyricsCore.cleanArtistName('Видео, LISA - Topic'), 'LISA');

  const ytmParser = loadTs('electron/services/ytmParser.ts');
  const parsed = ytmParser.parseTrackFromListItem({
    playlistItemData: { videoId: 'RqeTpaZD9Qo' },
    flexColumns: [
      {
        musicResponsiveListItemFlexColumnRenderer: {
          text: { runs: [{ text: 'Sports car' }] },
        },
      },
      {
        musicResponsiveListItemFlexColumnRenderer: {
          text: {
            runs: [
              { text: 'Композиция' },
              { text: ' • ' },
              { text: 'Tate McRae' },
              { text: ' • ' },
              { text: '2:45' },
            ],
          },
        },
      },
    ],
  });
  assert.ok(parsed);
  assert.deepEqual(parsed.artists, [{ name: 'Tate McRae' }]);
});

test('lyrics translation cache guards and karaoke lyricsVideoId check exist', () => {
  const bridgeSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/bridge/webview2Bridge.ts'), 'utf8');
  const stageSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FullscreenKaraokeStage.tsx'), 'utf8');
  assert.ok(bridgeSrc.includes('if (translatedCount > 0 && failedChunks === 0)'));
  assert.ok(bridgeSrc.includes('clients5.google.com/translate_a/t?client=dict-chrome-ex'));
  assert.ok(bridgeSrc.includes("'\\n|||\\n'"));
  assert.ok(stageSrc.includes('lyricsVideoId !== currentTrack.videoId'));
  assert.ok(stageSrc.includes('setTranslating(false)'));
});

test('Apple ID login dialog uses dedicated shared-env WebView2 and allows OAuth popups', () => {
  const loginSrc = fs.readFileSync(path.resolve(process.cwd(), 'webview2-host/AppleLoginForm.cs'), 'utf8');
  const mainSrc = fs.readFileSync(path.resolve(process.cwd(), 'webview2-host/MainForm.cs'), 'utf8');
  assert.ok(loginSrc.includes('string.IsNullOrEmpty(uriStr)'));
  assert.ok(loginSrc.includes('uriStr.Equals("about:blank"'));
  assert.ok(loginSrc.includes('_ownsWebView = true;'));
  assert.ok(loginSrc.includes('"media-user-token"'));
  assert.ok(mainSrc.includes('string loginUrl = "https://music.apple.com/" + _appleStorefront;'));
});

test('Apple Music v3 playback ladder passes catalogId and Uninstall.exe detects its own filename', () => {
  const appleSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/providers/appleEngineScript.ts'), 'utf8');
  const bridgeSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/bridge/webview2Bridge.ts'), 'utf8');
  const installerSrc = fs.readFileSync(path.resolve(process.cwd(), 'webview2-installer/InstallerForm.cs'), 'utf8');

  assert.ok(appleSrc.includes('async function loadAndPlay(id, isLibrary, kind, previewUrl, catalogId)'));
  assert.ok(appleSrc.includes('mk.isAuthorized || mk.musicUserToken'));
  assert.ok(appleSrc.indexOf('song: catId, startPlaying: true') < appleSrc.indexOf('librarySong: activeId, startPlaying: true'));
  assert.ok(bridgeSrc.includes('const catalogId = meta?.catalogId || \'\';'));
  assert.ok(installerSrc.includes('exeName.IndexOf("uninstall", StringComparison.OrdinalIgnoreCase) >= 0'));
});

test('v3.1.4 audit regression checks across C#, Desktop, iOS PWA, SW, and CI', () => {
  const lyricsCore = loadTs('src/providers/lyricsCore.ts');
  assert.equal(lyricsCore.cleanArtistName('Simon & Garfunkel'), 'Simon & Garfunkel');
  assert.equal(lyricsCore.cleanArtistName('Lil Nas X'), 'Lil Nas X');
  assert.equal(lyricsCore.cleanArtistName('Композиция, Simon & Garfunkel feat. Guest'), 'Simon & Garfunkel');

  const appleLogin = fs.readFileSync(path.resolve(process.cwd(), 'webview2-host/AppleLoginForm.cs'), 'utf8');
  assert.ok(appleLogin.includes('_initialTokenValue'));
  assert.ok(appleLogin.includes('!string.Equals(c.Value, _initialTokenValue, StringComparison.Ordinal)'));

  const mainForm = fs.readFileSync(path.resolve(process.cwd(), 'webview2-host/MainForm.cs'), 'utf8');
  assert.ok(mainForm.includes('_applePendingLoginClosed'));
  assert.ok(mainForm.includes('case "auth:clearYtmVault":'));
  assert.ok(mainForm.includes('CancellationTokenSource()'));

  const storage = fs.readFileSync(path.resolve(process.cwd(), 'webview2-host/StorageManager.cs'), 'utf8');
  assert.ok(storage.indexOf('if (isLiteralIp && IsLinkLocalOrUnspecifiedIp(parsedIp)) return false;') < storage.indexOf('if (!string.IsNullOrWhiteSpace(allowedPrivateOrigin))'));
  assert.ok(storage.includes('.EndsWith("/rest/getCoverArt.view"'));

  const installer = fs.readFileSync(path.resolve(process.cwd(), 'webview2-installer/InstallerForm.cs'), 'utf8');
  assert.ok(installer.includes('Wait-Process -Id '));
  assert.ok(installer.indexOf('MessageBox.Show("Velora удалена."') < installer.indexOf('Wait-Process -Id '));

  const appleEngine = fs.readFileSync(path.resolve(process.cwd(), 'src/providers/appleEngineScript.ts'), 'utf8');
  assert.ok(appleEngine.includes('let queueLoadDepth = 0;'));
  assert.ok(appleEngine.includes('if (queueLoadDepth > 0) return;'));

  const mobileApp = fs.readFileSync(path.resolve(process.cwd(), 'src/mobile/MobileApp.tsx'), 'utf8');
  assert.ok(mobileApp.indexOf('audioRef.current?.pause();') < mobileApp.indexOf('if (videoIdForEmbed) return;'));
  assert.ok(mobileApp.includes('forceShuffle = false'));
  assert.ok(mobileApp.includes('!cleanId.startsWith(\'nav:\')'));

  const appCtx = fs.readFileSync(path.resolve(process.cwd(), 'src/context/AppContext.tsx'), 'utf8');
  assert.ok(appCtx.includes("!cleanId.startsWith('nav:')"));

  const standaloneSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/mobile/standaloneProvider.ts'), 'utf8');
  assert.ok(standaloneSrc.includes('MAX_BLOB_URLS'));
  assert.ok(standaloneSrc.includes('NAV_PASS_SESSION_KEY'));

  const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
  assert.equal(pkg.build.nsis.shortcutName, 'Velora');

  const releaseYml = fs.readFileSync(path.resolve(process.cwd(), '.github/workflows/release.yml'), 'utf8');
  assert.ok(releaseYml.includes('contents: read'));
  assert.ok(releaseYml.includes('Velora-Setup-*.exe'));
});

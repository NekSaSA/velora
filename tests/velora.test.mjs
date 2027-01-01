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

test('v3.0.2 bridge guards and APP_VERSION match release', () => {
  assert.equal(upd.APP_VERSION, '3.0.2');
  const bridgeSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/bridge/webview2Bridge.ts'), 'utf8');
  assert.ok(bridgeSrc.includes("'navidrome:fetch'"));
  assert.ok(bridgeSrc.includes("'auth:openYtmLogin'"));
  assert.ok(bridgeSrc.includes('settingsSaveChain'));
  const evalIdx = bridgeSrc.indexOf('await ytVideoEval(');
  const clearIdx = bridgeSrc.indexOf('if (activeYtStartSec === sentStartSec) activeYtStartSec = 0;');
  assert.ok(evalIdx !== -1 && clearIdx > evalIdx);
});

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

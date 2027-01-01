import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

// Bundle pure service modules into temp ESM files for direct unit testing
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-tests-'));

await esbuild.build({
  entryPoints: ['electron/services/ytmParser.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: path.join(tmpDir, 'ytmParser.mjs'),
});

await esbuild.build({
  entryPoints: ['electron/services/cookieParser.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: path.join(tmpDir, 'cookieParser.mjs'),
});

await esbuild.build({
  entryPoints: ['src/providers/lyricsCore.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: path.join(tmpDir, 'pureLyrics.mjs'),
});

const ytmParser = await import(pathToFileURL(path.join(tmpDir, 'ytmParser.mjs')).href);
const cookieParser = await import(pathToFileURL(path.join(tmpDir, 'cookieParser.mjs')).href);
const lyrics = await import(pathToFileURL(path.join(tmpDir, 'pureLyrics.mjs')).href);

test('upscaleThumbnail upgrades googleusercontent and ytimg URLs cleanly', () => {
  const rawLh3 = 'https://lh3.googleusercontent.com/abc123=w120-h120-l90-rj';
  assert.equal(
    ytmParser.upscaleThumbnail(rawLh3, 544),
    'https://lh3.googleusercontent.com/abc123=w544-h544-l90-rj'
  );
  assert.equal(
    ytmParser.upscaleThumbnail(rawLh3, 1080),
    'https://lh3.googleusercontent.com/abc123=w1080-h1080-l90-rj'
  );

  const rawYt = 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg';
  assert.equal(
    ytmParser.upscaleThumbnail(rawYt, 544),
    'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
  );
  assert.equal(
    ytmParser.upscaleThumbnail(rawYt, 1080),
    'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg'
  );
  assert.equal(ytmParser.upscaleThumbnail('//lh3.googleusercontent.com/x=s60', 544), 'https://lh3.googleusercontent.com/x=s544');
});

test('parseDurationToSeconds & formatSeconds round-trip correctly', () => {
  assert.equal(ytmParser.parseDurationToSeconds('3:42'), 222);
  assert.equal(ytmParser.parseDurationToSeconds('1:02:05'), 3725);
  assert.equal(ytmParser.formatSeconds(222), '3:42');
  assert.equal(ytmParser.formatSeconds(3725), '1:02:05');
});

test('parseSyncedLrcToKaraoke generates monotonic word timings for standard LRC', () => {
  const lrc = [
    '[00:10.00]I said ooh I am blinded by the lights',
    '[00:14.50]No I cannot sleep until I feel your touch',
    '[00:26.00]Back again after instrumental gap',
  ].join('\n');

  const lines = lyrics.parseSyncedLrcToKaraoke(lrc, 60);
  const textLines = lines.filter((l) => !l.isInstrumental);
  assert.equal(textLines.length, 3);
  assert.ok(lines.some((l) => l.isInstrumental), 'Expected automatic instrumental interlude marker');

  for (const line of textLines) {
    assert.ok(line.words.length > 0);
    let prevStart = -1;
    for (const w of line.words) {
      assert.ok(w.startTime >= prevStart, 'Word start times must be non-decreasing');
      assert.ok(w.endTime > w.startTime, 'Word endTime must exceed startTime');
      prevStart = w.startTime;
    }
  }
});

test('parseSyncedLrcToKaraoke preserves enhanced word-level timestamps', () => {
  const elrc = '[00:05.00]<00:05.00>Hello <00:05.60>world <00:06.40>sing';
  const lines = lyrics.parseSyncedLrcToKaraoke(elrc, 30);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].words.length, 3);
  assert.equal(lines[0].words[0].text, 'Hello');
  assert.equal(lines[0].words[0].startTime, 5.0);
  assert.equal(lines[0].words[1].startTime, 5.6);
  assert.equal(lines[0].words[2].startTime, 6.4);
});

test('parseHomeResponse parses InnerTube carousel shelves accurately', () => {
  const fixture = {
    contents: {
      singleColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicCarouselShelfRenderer: {
                        header: {
                          musicCarouselShelfBasicHeaderRenderer: {
                            title: { runs: [{ text: 'Слушать снова' }] },
                          },
                        },
                        contents: [
                          {
                            musicTwoRowItemRenderer: {
                              title: { runs: [{ text: 'After Hours' }] },
                              subtitle: { runs: [{ text: 'The Weeknd' }] },
                              navigationEndpoint: {
                                browseEndpoint: {
                                  browseId: 'MPREb_123',
                                  browseEndpointContextSupportedConfigs: {
                                    browseEndpointContextMusicConfig: {
                                      pageType: 'MUSIC_PAGE_TYPE_ALBUM',
                                    },
                                  },
                                },
                              },
                              thumbnailRenderer: {
                                musicThumbnailRenderer: {
                                  thumbnail: {
                                    thumbnails: [
                                      { url: 'https://lh3.googleusercontent.com/cover=w120-h120', width: 120 },
                                    ],
                                  },
                                },
                              },
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  };

  const parsed = ytmParser.parseHomeResponse(fixture);
  assert.equal(parsed.shelves.length, 1);
  assert.equal(parsed.shelves[0].title, 'Слушать снова');
  assert.equal(parsed.shelves[0].items[0].kind, 'album');
  assert.equal(parsed.shelves[0].items[0].thumbnail, 'https://lh3.googleusercontent.com/cover=w544-h544-l90-rj');
});

test('parseBrowserCookies extracts cookies from cURL bash, cURL cmd, fetch JSON, raw header, and plain string', () => {
  // 1) Copy as cURL (bash) with -b
  const curlBashB = `curl 'https://music.youtube.com/youtubei/v1/browse' -H 'accept: */*' -b 'VISITOR_INFO1_LIVE=abc; SAPISID=sapi123/xyz; __Secure-3PAPISID=sec456'`;
  const r1 = cookieParser.parseBrowserCookies(curlBashB);
  assert.equal(r1.hasAuth, true);
  assert.equal(r1.cookies.SAPISID, 'sapi123/xyz');
  assert.equal(r1.cookies['__Secure-3PAPISID'], 'sec456');

  // 2) Copy as cURL (bash) with -H 'cookie: ...'
  const curlBashH = `curl 'https://music.youtube.com/youtubei/v1/browse' -H 'cookie: HSID=h1; __Secure-3PAPISID=secH2'`;
  const r2 = cookieParser.parseBrowserCookies(curlBashH);
  assert.equal(r2.hasAuth, true);
  assert.equal(r2.cookies.HSID, 'h1');
  assert.equal(r2.cookies['__Secure-3PAPISID'], 'secH2');

  // 3) Copy as cURL (cmd on Windows) with ^ escapes and line continuation
  const curlCmd = [
    `curl ^"https://music.youtube.com/youtubei/v1/browse^" ^`,
    `  -H ^"accept: */*^" ^`,
    `  -b ^"PREF=tz=Europe.Berlin; SAPISID=win^=val; __Secure-3PAPISID=winSec^"`,
  ].join('\r\n');
  const r3 = cookieParser.parseBrowserCookies(curlCmd);
  assert.equal(r3.hasAuth, true);
  assert.equal(r3.cookies.PREF, 'tz=Europe.Berlin');
  assert.equal(r3.cookies.SAPISID, 'win=val');
  assert.equal(r3.cookies['__Secure-3PAPISID'], 'winSec');

  // 4) Copy as fetch JSON
  const fetchSnippet = `fetch("https://music.youtube.com/youtubei/v1/browse", {
    "headers": {
      "accept": "*/*",
      "cookie": "CONSENT=YES+1; __Secure-1PAPISID=fetchSec1; SID=abc==def"
    },
    "method": "POST"
  });`;
  const r4 = cookieParser.parseBrowserCookies(fetchSnippet);
  assert.equal(r4.hasAuth, true);
  assert.equal(r4.cookies['__Secure-1PAPISID'], 'fetchSec1');
  assert.equal(r4.cookies.SID, 'abc==def');

  // 5) Raw HTTP request headers block
  const rawHeaders = `Host: music.youtube.com\nUser-Agent: Chrome\nCookie: YSC=ysc1; SAPISID=rawSapi\nOrigin: https://music.youtube.com`;
  const r5 = cookieParser.parseBrowserCookies(rawHeaders);
  assert.equal(r5.hasAuth, true);
  assert.equal(r5.cookies.SAPISID, 'rawSapi');

  // 6) Plain cookie string with auth
  const r6 = cookieParser.parseBrowserCookies('VISITOR_INFO1_LIVE=v1; SAPISID=plain123');
  assert.equal(r6.hasAuth, true);
  assert.equal(r6.cookies.SAPISID, 'plain123');

  // 7) Rejects cookie string without auth tokens
  const r7 = cookieParser.parseBrowserCookies('VISITOR_INFO1_LIVE=v1; PREF=f1=50000000');
  assert.equal(r7.hasAuth, false);
  assert.equal(r7.cookies.VISITOR_INFO1_LIVE, 'v1');
});

test('parseBrowserCookies handles bash ANSI-C, --cookie=, escaped quotes, multiple headers, cmd ^^ / single-line ^&, and ignores --data-raw JSON', () => {
  // 1) Bash ANSI-C $'...' quoting
  const ansiC = `curl 'https://music.youtube.com/youtubei/v1/browse' -b $'SAPISID=s1/a; __Secure-3PAPISID=sec3\\x3dval'`;
  const a1 = cookieParser.parseBrowserCookies(ansiC);
  assert.equal(a1.hasAuth, true);
  assert.equal(a1.cookies.SAPISID, 's1/a');
  assert.equal(a1.cookies['__Secure-3PAPISID'], 'sec3=val');

  // 2) Bash --cookie='...' equals syntax
  const eqFlag = `curl 'https://music.youtube.com/youtubei/v1/browse' --cookie='PREF=tz=UTC; SAPISID=eq123'`;
  const a2 = cookieParser.parseBrowserCookies(eqFlag);
  assert.equal(a2.hasAuth, true);
  assert.equal(a2.cookies.SAPISID, 'eq123');
  assert.ok(!a2.cookies.SAPISID.endsWith("'"));

  // 3) Bash escaped single quote inside -b '...' (both \' and '\'' forms)
  const escSingle = `curl 'https://music.youtube.com/youtubei/v1/browse' -b 'A=x\\'y; SAPISID=escOk123'`;
  const a3 = cookieParser.parseBrowserCookies(escSingle);
  assert.equal(a3.hasAuth, true);
  assert.equal(a3.cookies.SAPISID, 'escOk123');
  assert.equal(a3.cookies.A, "x'y");

  const posixSingle = `curl 'https://music.youtube.com/youtubei/v1/browse' -b 'A=x'\\''y; SAPISID=posixOk'`;
  const a3b = cookieParser.parseBrowserCookies(posixSingle);
  assert.equal(a3b.hasAuth, true);
  assert.equal(a3b.cookies.SAPISID, 'posixOk');
  assert.equal(a3b.cookies.A, "x'y");

  // 4) Multiple -b and -H cookie: headers merged in order
  const multi = `curl 'https://music.youtube.com/youtubei/v1/browse' -H 'cookie: PREF=p1' -b 'SAPISID=multi123' -H 'Cookie: __Secure-1PAPISID=multi1p'`;
  const a4 = cookieParser.parseBrowserCookies(multi);
  assert.equal(a4.hasAuth, true);
  assert.equal(a4.cookies.PREF, 'p1');
  assert.equal(a4.cookies.SAPISID, 'multi123');
  assert.equal(a4.cookies['__Secure-1PAPISID'], 'multi1p');

  // 5) Single-line Windows cmd cURL with ^& / ^= and literal ^^ before quote/separator
  const cmdSingleLine = `curl https://music.youtube.com/youtubei/v1/browse -b "X=a^^; PREF=f1^=1^&f2^=2; SAPISID=cmdLine1"`;
  const a5 = cookieParser.parseBrowserCookies(cmdSingleLine);
  assert.equal(a5.hasAuth, true);
  assert.equal(a5.cookies.X, 'a^');
  assert.equal(a5.cookies.PREF, 'f1=1&f2=2');
  assert.equal(a5.cookies.SAPISID, 'cmdLine1');

  const cmdCaretQuote = `curl ^"https://music.youtube.com/youtubei/v1/browse^" -b ^"X=a^^\\^"b; SAPISID=cmdQuoteOk^"`;
  const a5b = cookieParser.parseBrowserCookies(cmdCaretQuote);
  assert.equal(a5b.hasAuth, true);
  assert.equal(a5b.cookies.X, 'a^"b');
  assert.equal(a5b.cookies.SAPISID, 'cmdQuoteOk');

  // 6) cURL with no cookie flag/header MUST NOT extract fake cookies from --data-raw JSON body
  const dataRawFake = `curl 'https://music.youtube.com/youtubei/v1/browse' -H 'content-type: application/json' --data-raw '{"cookie":"SAPISID=fake"}'`;
  const a6 = cookieParser.parseBrowserCookies(dataRawFake);
  assert.equal(a6.hasAuth, false);
  assert.equal(Object.keys(a6.cookies).length, 0);
});

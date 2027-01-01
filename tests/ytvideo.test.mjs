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

const yt = loadTs('src/providers/ytVideoParser.ts');

test('parseYtVideoFeed parses classic videoRenderer and modern lockupViewModel', () => {
  const fixture = {
    contents: [
      {
        richItemRenderer: {
          content: {
            videoRenderer: {
              videoId: 'vid111',
              title: { runs: [{ text: 'Understanding Cinema Lighting' }] },
              ownerText: {
                runs: [
                  {
                    text: 'Film Craft',
                    navigationEndpoint: { browseEndpoint: { browseId: 'UC123' } },
                  },
                ],
              },
              lengthText: { simpleText: '14:22' },
              shortViewCountText: { simpleText: '420K views' },
              publishedTimeText: { simpleText: '2 weeks ago' },
              thumbnail: { thumbnails: [{ url: '//i.ytimg.com/vi/vid111/hqdefault.jpg', width: 480 }] },
            },
          },
        },
      },
      {
        lockupViewModel: {
          contentId: 'vid222',
          contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
          contentImage: {
            thumbnailViewModel: {
              image: { sources: [{ url: 'https://i.ytimg.com/vi/vid222/mqdefault.jpg', width: 320 }] },
              overlays: [
                {
                  thumbnailBottomOverlayViewModel: {
                    badges: [{ thumbnailBadgeViewModel: { text: '8:05' } }],
                  },
                },
              ],
            },
          },
          metadata: {
            lockupMetadataViewModel: {
              title: { content: 'Modern Video Card' },
              metadata: {
                contentMetadataViewModel: {
                  metadataRows: [
                    { metadataParts: [{ text: { content: 'Creator Channel' } }] },
                    { metadataParts: [{ text: { content: '1.2M views' } }, { text: { content: '3 days ago' } }] },
                  ],
                },
              },
            },
          },
        },
      },
    ],
  };

  const cards = yt.parseYtVideoFeed(fixture);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].videoId, 'vid111');
  assert.equal(cards[0].channelId, 'UC123');
  assert.equal(cards[0].durationText, '14:22');
  assert.equal(cards[0].thumbnail, 'https://i.ytimg.com/vi/vid111/hqdefault.jpg');
  assert.equal(cards[1].videoId, 'vid222');
  assert.equal(cards[1].title, 'Modern Video Card');
  assert.equal(cards[1].channelName, 'Creator Channel');
  assert.equal(cards[1].durationText, '8:05');
});

test('parseChaptersFromDescription extracts ascending timestamp chapters', () => {
  const desc = [
    'Thanks for watching!',
    '00:00 Intro',
    '02:15 Visual Language',
    '1:05:30 Final Thoughts',
  ].join('\n');
  const ch = yt.parseChaptersFromDescription(desc);
  assert.equal(ch.length, 3);
  assert.equal(ch[0].startSec, 0);
  assert.equal(ch[1].startSec, 135);
  assert.equal(ch[2].startSec, 3930);
  assert.equal(ch[2].title, 'Final Thoughts');
});

test('parseYtComments parses modern commentEntityPayload and continuation tokens', () => {
  const fixture = {
    frameworkUpdates: {
      entityBatchUpdate: {
        mutations: [
          {
            entityKey: 'k1',
            payload: {
              commentEntityPayload: {
                properties: {
                  commentId: 'c1',
                  content: { content: 'Incredible video!' },
                  publishedTime: '1 day ago',
                },
                author: { displayName: 'Alice' },
                toolbar: { likeCountNotliked: '42' },
              },
            },
          },
        ],
      },
    },
    onResponseReceivedEndpoints: [
      {
        appendContinuationItemsAction: {
          continuationItems: [
            {
              continuationItemRenderer: {
                continuationEndpoint: { continuationCommand: { token: 'NEXT_TOKEN_123' } },
              },
            },
          ],
        },
      },
    ],
  };
  const { comments, nextContinuation } = yt.parseYtComments(fixture);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].author, 'Alice');
  assert.equal(comments[0].text, 'Incredible video!');
  assert.equal(comments[0].likeCount, '42');
  assert.equal(nextContinuation, 'NEXT_TOKEN_123');
});

test('parseYtWatchDetails extracts title, channel, description, chapters, and related videos', () => {
  const next = {
    contents: {
      twoColumnWatchNextResults: {
        results: {
          results: {
            contents: [
              {
                videoPrimaryInfoRenderer: {
                  title: { runs: [{ text: 'My Video Title' }] },
                  viewCount: { videoViewCountRenderer: { viewCount: { simpleText: '12,345 views' } } },
                },
              },
              {
                videoSecondaryInfoRenderer: {
                  owner: {
                    videoOwnerRenderer: {
                      title: { runs: [{ text: 'Studio X' }] },
                      subscriberCountText: { simpleText: '500K subscribers' },
                      navigationEndpoint: { browseEndpoint: { browseId: 'UC999' } },
                    },
                  },
                  attributedDescription: { content: '00:00 Start\n01:30 Middle' },
                },
              },
            ],
          },
        },
        secondaryResults: {
          secondaryResults: {
            results: [
              {
                compactVideoRenderer: {
                  videoId: 'rel1',
                  title: { simpleText: 'Related Clip' },
                  shortBylineText: { runs: [{ text: 'Other Creator' }] },
                },
              },
            ],
          },
        },
      },
    },
  };
  const d = yt.parseYtWatchDetails(next, 'mainVid');
  assert.equal(d.title, 'My Video Title');
  assert.equal(d.channelName, 'Studio X');
  assert.equal(d.channelId, 'UC999');
  assert.equal(d.chapters.length, 2);
  assert.equal(d.related.length, 1);
  assert.equal(d.related[0].videoId, 'rel1');
});

test('ytVideoEngineScript syntax compiles cleanly and exposes window.__sonoraYtVideo', () => {
  const mod = loadTs('src/providers/ytVideoEngineScript.ts');
  assert.equal(typeof mod.YT_VIDEO_ENGINE_SCRIPT, 'string');
  assert.ok(mod.YT_VIDEO_ENGINE_SCRIPT.includes('__sonoraYtVideo'));
  for (const method of [
    'setFullscreenState',
    'setChapters',
    'setCustomSubtitles',
    'setAudioCapture',
    'fetchCaptionTrackJson',
  ]) {
    assert.ok(mod.YT_VIDEO_ENGINE_SCRIPT.includes(method), `Missing method ${method}`);
  }
  assert.doesNotThrow(() => new Function(mod.YT_VIDEO_ENGINE_SCRIPT));
});

const subs = loadTs('src/providers/ytSubtitles.ts');

test('parseJson3Captions merges segments, decodes HTML entities, and clamps end times', () => {
  const raw = {
    events: [
      { tStartMs: 1000, dDurationMs: 5000, segs: [{ utf8: 'Hello ' }, { utf8: '&amp; welcome&#39;s' }] },
      { tStartMs: 3000, dDurationMs: 2000, segs: [{ utf8: 'Next line\nhere' }] },
      { tStartMs: 3200, dDurationMs: 400, segs: [{ utf8: '   ' }] },
    ],
  };
  const cues = subs.parseJson3Captions(raw);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, "Hello & welcome's");
  assert.equal(cues[0].startMs, 1000);
  assert.equal(cues[0].endMs, 2980);
  assert.equal(cues[1].text, 'Next line here');
  assert.equal(cues[1].startMs, 3000);
});

test('parseSrtOrVtt parses both SRT and WebVTT files cleanly', () => {
  const srt = `1\n00:00:01,500 --> 00:00:04,000\nFirst <i>line</i>\n\n2\n00:00:05,000 --> 00:00:07,200\nSecond line`;
  const vtt = `WEBVTT\n\n00:02.000 --> 00:04.500 align:start\n<c>VTT</c> text\n\nNOTE ignore\n`;
  const c1 = subs.parseSrtOrVtt(srt);
  const c2 = subs.parseSrtOrVtt(vtt);
  assert.equal(c1.length, 2);
  assert.equal(c1[0].startMs, 1500);
  assert.equal(c1[0].text, 'First line');
  assert.equal(c2.length, 1);
  assert.equal(c2[0].startMs, 2000);
  assert.equal(c2[0].endMs, 4500);
  assert.equal(c2[0].text, 'VTT text');
});

test('alignDualCues and findActiveCue align overlapping translations and locate active cue', () => {
  const primary = [
    { startMs: 0, endMs: 3000, text: 'Hello world' },
    { startMs: 3500, endMs: 6000, text: 'Goodbye' },
  ];
  const secondary = [
    { startMs: 100, endMs: 2800, text: 'Привет мир' },
    { startMs: 3400, endMs: 5900, text: 'Пока' },
  ];
  const dual = subs.alignDualCues(primary, secondary);
  assert.equal(dual.length, 2);
  assert.equal(dual[0].secondary, 'Привет мир');
  assert.equal(dual[1].secondary, 'Пока');
  assert.equal(subs.findActiveCue(dual, 1500)?.primary, 'Hello world');
  assert.equal(subs.findActiveCue(dual, 3200), null);
  assert.equal(subs.findActiveCue(dual, 4000)?.secondary, 'Пока');
});

test('mergeLiveAiCue replaces nearby cues, trims overlaps, and stays sorted', () => {
  let list = [];
  list = subs.mergeLiveAiCue(list, { startMs: 5000, endMs: 8500, primary: 'Second chunk' });
  list = subs.mergeLiveAiCue(list, { startMs: 1000, endMs: 5500, primary: 'First chunk' });
  assert.equal(list.length, 2);
  assert.equal(list[0].primary, 'First chunk');
  assert.equal(list[0].endMs, 4980);
  list = subs.mergeLiveAiCue(list, { startMs: 5200, endMs: 8800, primary: 'Second updated', secondary: 'Второй' });
  assert.equal(list.length, 2);
  assert.equal(list[1].primary, 'Second updated');
  assert.equal(list[1].secondary, 'Второй');
});

const ytmBridge = loadTs('src/providers/ytmWebBridge.ts');
const ytWebBridge = loadTs('src/providers/ytVideoWebBridge.ts');

test('buildYtmAuthCheckEval detects expired Google session, empty SAPISID, and off-origin guard', async () => {
  const expr = ytmBridge.buildYtmAuthCheckEval();
  const runWith = (loggedIn, cookie, origin = 'https://music.youtube.com') => {
    const fn = new Function('window', 'document', 'location', `return (${expr});`);
    return fn(
      { ytcfg: { get: (k) => (k === 'LOGGED_IN' ? loggedIn : undefined) } },
      { cookie },
      { origin }
    );
  };
  const expiredRes = await runWith(false, 'SAPISID=stale123; OTHER=1');
  assert.deepEqual(expiredRes, { signedIn: false, expired: true, onOrigin: true, hasYtcfg: true, hasCookie: true });

  const okRes = await runWith(true, 'SAPISID=live456');
  assert.deepEqual(okRes, { signedIn: true, expired: false, onOrigin: true, hasYtcfg: true, hasCookie: true });

  const anonRes = await runWith(false, 'PREF=tz=Europe.Berlin');
  assert.deepEqual(anonRes, { signedIn: false, expired: false, onOrigin: true, hasYtcfg: true, hasCookie: false });

  // Empty SAPISID= must NOT report signedIn: true when ytcfg is unhydrated
  const emptyCookieRes = await runWith(undefined, 'SAPISID=; PREF=1');
  assert.deepEqual(emptyCookieRes, { signedIn: false, expired: false, onOrigin: true, hasYtcfg: false, hasCookie: false });

  // Valid cookie with unhydrated ytcfg reports signedIn: true
  const unhydratedOk = await runWith(undefined, 'SAPISID=abc123; PREF=1');
  assert.deepEqual(unhydratedOk, { signedIn: true, expired: false, onOrigin: true, hasYtcfg: false, hasCookie: true });

  // Off-origin (consent.youtube.com / accounts.google.com) must return onOrigin: false and never trigger expired
  const consentRes = await runWith(false, 'SAPISID=abc123', 'https://consent.youtube.com');
  assert.deepEqual(consentRes, { signedIn: false, expired: false, onOrigin: false, hasYtcfg: false, hasCookie: false });
});

test('buildYtmInnerTubeEval and buildYtWebInnerTubeEval handle malformed %, empty SESSION_INDEX, and wrong origin', async () => {
  for (const [label, builder, origin] of [
    ['YTM', ytmBridge.buildYtmInnerTubeEval, 'https://music.youtube.com'],
    ['YTWeb', ytWebBridge.buildYtWebInnerTubeEval, 'https://www.youtube.com'],
  ]) {
    const expr = builder('browse', { browseId: 'FEmusic_home' });
    let capturedHeaders = null;
    const runEval = (cookie, sessionIndex, curOrigin = origin) => {
      const fn = new Function('window', 'document', 'location', 'fetch', 'crypto', 'TextEncoder', `return (${expr});`);
      return fn(
        { ytcfg: { get: (k) => (k === 'SESSION_INDEX' ? sessionIndex : k === 'INNERTUBE_API_KEY' ? 'key' : undefined) } },
        { cookie },
        { origin: curOrigin },
        async (_url, opts) => {
          capturedHeaders = opts.headers;
          return { ok: true, json: async () => ({ ok: true }) };
        },
        { subtle: { digest: async () => new Uint8Array([1, 2, 3, 4]).buffer } },
        TextEncoder
      );
    };

    // Malformed % encoding in SAPISID must not throw URIError; empty SESSION_INDEX defaults to '0'
    capturedHeaders = null;
    const res = await runEval('SAPISID=bad%E0zz; __Secure-1PAPISID=ok%zz', '');
    assert.deepEqual(res, { ok: true }, `${label} should succeed despite malformed % cookie`);
    assert.equal(capturedHeaders['X-Goog-AuthUser'], '0', `${label} empty SESSION_INDEX should default to 0`);
    assert.ok(capturedHeaders.Authorization && capturedHeaders.Authorization.includes('SAPISIDHASH '), `${label} should still sign SAPISIDHASH`);

    // Wrong origin must reject immediately instead of firing unauthenticated request
    await assert.rejects(
      () => runEval('SAPISID=abc', '0', 'https://consent.youtube.com'),
      /wrong origin/,
      `${label} should throw on wrong origin`
    );
  }
});

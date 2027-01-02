'use strict';

/**
 * Checks in a real browser which headers and cookies a request policy sends, and where. Only a
 * browser enforces CORS and hides redirects, so the unit tests cannot show this.
 *
 * Two local servers stand for two media origins and record what they receive. Run against a
 * production server that serves this checkout's build.
 */

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { chromium } = require('playwright');

const appURL = process.env.LIGHTBIRD_TEST_URL || 'http://127.0.0.1:9002';
const clip = readFileSync(join(__dirname, '..', 'apps', 'web', '__tests__', 'fixtures', 'responsive.mp4'));
const TOKEN = 'Bearer private-token';

/** Serves `routes` and keeps what each request carried. A route gives a body, a status or a redirect. */
async function startOrigin(host, routes) {
  const requests = [];
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const route = routes[pathname] ?? { status: 404 };
    if (!route.noCors) {
      response.setHeader('Access-Control-Allow-Origin', request.headers.origin ?? '*');
      response.setHeader('Access-Control-Allow-Credentials', 'true');
      response.setHeader('Access-Control-Allow-Headers', 'Authorization, X-Token, Range');
    }
    if (route.embeddable) response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    response.setHeader('Cache-Control', 'no-store');
    if (request.method === 'OPTIONS') return response.writeHead(204).end();
    const { authorization, cookie, origin, 'x-token': token } = request.headers;
    requests.push({ method: request.method, path: pathname, authorization, cookie, origin, token });
    if (route.location) return response.writeHead(302, { Location: route.location }).end();
    const body = Buffer.from(route.body?.() ?? '');
    const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range) ?? [];
    response.setHeader('Content-Type', route.type ?? 'application/octet-stream');
    response.setHeader('Accept-Ranges', 'bytes');
    if (from === undefined || Number(from) >= body.length) return response.writeHead(route.status ?? 200).end(body);
    const end = to ? Math.min(Number(to), body.length - 1) : body.length - 1;
    response.writeHead(206, { 'Content-Range': `bytes ${from}-${end}/${body.length}` }).end(body.subarray(Number(from), end + 1));
  });
  await new Promise(resolve => server.listen(0, host, resolve));
  const { port } = server.address();
  return {
    url: `http://${host === '127.0.0.1' ? host : 'localhost'}:${port}`,
    /** What arrived for a path, without the CORS checks of the player, which carry nothing. */
    got: path => requests.filter(request => request.path === path && request.method === 'GET'),
    requests,
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }),
  };
}

/** Opens a player element with a policy, and returns its page, errors and frames. */
async function open(context, { src, rules, subtitles, subtitlesFirst = false }) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(appURL + '/playground', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => customElements.get('lightbird-player'));
  await page.evaluate(options => {
    document.querySelectorAll('lightbird-player').forEach(player => player.remove());
    const player = document.createElement('lightbird-player');
    window.player = player;
    window.errors = [];
    window.tokens = 0;
    player.addEventListener('error', ({ detail }) => window.errors.push(detail));
    if (options.subtitlesFirst) {
      player.subtitles = options.subtitles;
      document.body.prepend(player);
    }
    if (options.rules) {
      player.requests = { rules: options.rules.map(({ rotate, ...rule }) =>
        rotate ? { ...rule, headers: () => ({ 'X-Token': String(++window.tokens) }) } : rule) };
    }
    if (options.subtitles && !options.subtitlesFirst) player.subtitles = options.subtitles;
    player.muted = true;
    player.src = options.src;
    if (!player.isConnected) document.body.prepend(player);
  }, { src, rules, subtitles, subtitlesFirst });
  return page;
}

async function failure(page) {
  await page.waitForFunction(() => window.errors.length);
  const error = await page.evaluate(() => window.errors[0]);
  assert(!/private|https?:/.test(JSON.stringify(error)), 'an error must not name the media or its access');
  return error.playbackError.code;
}

async function main() {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;
  const browser = await chromium.launch({ executablePath });
  const origins = [];
  try {
    const playlist = (...lines) => () => ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:1', ...lines].join('\n');
    let mediaURL;
    const cdn = await startOrigin('localhost', { '/1.ts': { body: () => 'x' }, '/moved.m3u8': { body: playlist('#EXTINF:1,', '2.ts') } });
    origins.push(cdn);
    const media = await startOrigin('127.0.0.1', {
      '/live.m3u8': { body: playlist('#EXT-X-KEY:METHOD=AES-128,URI="key"', '#EXTINF:1,', `${cdn.url}/1.ts`, '#EXTINF:1,', '2.ts', '#EXT-X-ENDLIST') },
      '/own.m3u8': { body: playlist('#EXTINF:1,', '2.ts', '#EXT-X-ENDLIST') },
      '/key': { body: () => '0123456789abcdef' },
      '/2.ts': { body: () => 'x' },
      '/channel': { body: () => `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\n${mediaURL}/live.m3u8` },
      '/away.m3u8': { location: `${cdn.url}/moved.m3u8` },
      '/away.mkv': { location: `${cdn.url}/1.ts` },
      '/expired.m3u8': { status: 401 },
      '/closed.m3u8': { noCors: true, body: playlist() },
      '/embeddable.m3u8': { noCors: true, embeddable: true, body: playlist() },
      '/clip.mp4': { type: 'video/mp4', body: () => clip },
      '/en.vtt': { type: 'text/vtt', body: () => 'WEBVTT\n\n00:00.000 --> 00:09.000\nEnglish' },
    });
    origins.push(media);
    mediaURL = media.url;
    const authorized = { origins: [media.url], headers: { Authorization: TOKEN } };

    /** Each check gets a browser profile and a record of its own. */
    const check = async (name, options, verify) => {
      const context = await browser.newContext();
      await context.addCookies([{ name: 'session', value: 'private-cookie', url: media.url }]);
      media.requests.length = cdn.requests.length = 0;
      try {
        await verify(await open(context, options));
        console.log(`ok  ${name}`);
      } catch (error) {
        console.error(`FAILED  ${name}`, { media: media.requests, cdn: cdn.requests });
        throw error;
      } finally {
        await context.close();
      }
    };
    const until = async (condition, what) => {
      for (const deadline = Date.now() + 15000; !condition();) {
        assert(Date.now() < deadline, `${what} did not happen`);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    };

    await check('headers go to the kinds and the origin of their rule only',
      { src: `${media.url}/live.m3u8`, rules: [{ ...authorized, kinds: ['manifest', 'key'] }] }, async () => {
        await until(() => media.got('/key').length && cdn.got('/1.ts').length, 'loading the key and the segment');
        for (const path of ['/live.m3u8', '/key']) assert(media.got(path).every(({ authorization }) => authorization === TOKEN), path);
        assert(cdn.requests.every(({ authorization, cookie }) => !authorization && !cookie));
      });

    await check('a segment on the origin of a rule for manifests gets no headers',
      { src: `${media.url}/own.m3u8`, rules: [{ ...authorized, kinds: ['manifest', 'key'] }] }, async () => {
        await until(() => media.got('/2.ts').length, 'loading the segment');
        assert(media.got('/own.m3u8').every(({ authorization }) => authorization === TOKEN));
        assert(media.got('/2.ts').every(({ authorization, cookie }) => !authorization && !cookie));
      });

    await check('a probe and the manifests it leads to each get fresh headers',
      { src: `${media.url}/channel`, rules: [{ origins: [media.url], rotate: true }] }, async () => {
        await until(() => media.got('/live.m3u8').length, 'opening the discovered stream');
        const tokens = media.requests.filter(({ method }) => method === 'GET').map(({ token }) => token);
        assert(tokens.length >= 3);
        assert(tokens.every(Boolean), 'every request has a token');
        assert.equal(new Set(tokens).size, tokens.length, 'each request asks for its own token');
      });

    for (const name of ['away.m3u8', 'away.mkv']) {
      await check(`a redirect of ${name} does not take the headers along`, { src: `${media.url}/${name}`, rules: [authorized] }, async page => {
        assert.equal(await failure(page), 'redirect_blocked');
        assert.deepEqual(cdn.requests, [], 'the other origin must not be asked at all');
      });
    }

    await check('cookies do not lead to a redirect target either',
      { src: `${media.url}/away.m3u8`, rules: [{ origins: [media.url], credentials: 'include' }] }, async page => {
        assert.equal(await failure(page), 'redirect_blocked');
        assert.equal(media.got('/away.m3u8')[0].cookie, 'session=private-cookie');
        assert.deepEqual(cdn.requests, []);
      });

    await check('a host can let redirects have the headers',
      { src: `${media.url}/away.m3u8`, rules: [{ origins: [media.url], headers: { 'X-Token': 'shared' }, followRedirects: true }] }, async () => {
        await until(() => cdn.got('/moved.m3u8').length, 'following the redirect');
        assert.equal(cdn.got('/moved.m3u8')[0].token, 'shared');
        await until(() => cdn.got('/2.ts').length, 'loading the segment next to the final address');
        assert(!cdn.got('/2.ts')[0].token, 'the segment is a request of its own, to an origin without a rule');
      });

    // The site is cross-origin isolated. It sees that a server answers only if that server allows it.
    for (const [name, code] of [['embeddable', 'cors'], ['closed', 'unreadable']]) {
      await check(`missing CORS permission is explained as ${code}`, { src: `${media.url}/${name}.m3u8`, rules: [authorized] }, async page => {
        assert.equal(await failure(page), code);
        assert(media.requests.every(({ authorization, cookie }) => !authorization && !cookie));
      });
    }

    await check('expired access is named', { src: `${media.url}/expired.m3u8`, rules: [authorized] }, async page => {
      assert.equal(await failure(page), 'authorization');
    });

    await check('native playback refuses headers before it asks for the file', { src: `${media.url}/clip.mp4`, rules: [authorized] }, async page => {
      assert.equal(await failure(page), 'headers_unsupported');
      assert.deepEqual(media.requests, []);
    });

    await check('native playback sends cookies, and subtitles get headers', {
      src: `${media.url}/clip.mp4`,
      subtitles: [{ src: `${media.url}/en.vtt`, label: 'English', default: true }],
      rules: [{ ...authorized, kinds: ['text'] }, { origins: [media.url], credentials: 'include' }],
    }, async page => {
      await page.waitForFunction(() => window.player.mediaElement.readyState >= 2
        && window.player.mediaElement.textTracks[0]?.cues?.length === 1);
      const [video] = media.got('/clip.mp4');
      assert.deepEqual([video.cookie, video.origin], ['session=private-cookie', new URL(appURL).origin]);
      const [text] = media.got('/en.vtt');
      assert.deepEqual([text.authorization, text.cookie], [TOKEN, undefined]);
    });

    await check('subtitles that were added before the policy get its headers, and stay selected', {
      src: `${media.url}/clip.mp4`,
      subtitles: [{ src: `${media.url}/en.vtt`, label: 'English', default: true }],
      subtitlesFirst: true,
      rules: [{ ...authorized, kinds: ['text'] }],
    }, async page => {
      await page.waitForFunction(() => {
        const [track] = window.player.mediaElement.textTracks;
        return track?.mode === 'showing' && track.cues?.length === 1;
      });
      assert.equal(media.got('/en.vtt').at(-1).authorization, TOKEN);
    });

    await check('a player without a policy keeps the defaults of the browser', { src: `${media.url}/live.m3u8` }, async () => {
      await until(() => media.got('/key').length && cdn.got('/1.ts').length, 'loading the stream');
      assert([...media.requests, ...cdn.requests].every(({ authorization, cookie, token }) => !authorization && !cookie && !token));
    });
  } finally {
    await browser.close();
    await Promise.all(origins.map(origin => origin.close()));
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

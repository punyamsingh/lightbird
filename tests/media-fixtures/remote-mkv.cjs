'use strict';

const assert = require('node:assert/strict');
const { createReadStream } = require('node:fs');
const { stat } = require('node:fs/promises');
const { createServer } = require('node:http');

/** Serves one file, and records what each request asked for and how much of it was sent. */
async function startRecorder(path) {
  const { size } = await stat(path);
  const requests = [];
  const state = { token: 'one', modified: 'Fri, 01 Jan 2027 00:00:00 GMT', bytesPerSecond: Infinity, ranges: true, exposed: true };
  const server = createServer((request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', 'Authorization, Range');
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    response.setHeader('Cache-Control', 'no-store');
    if (state.exposed) response.setHeader('Access-Control-Expose-Headers', 'Content-Range');
    if (request.method === 'OPTIONS') return response.writeHead(204).end();
    const entry = { method: request.method, range: request.headers.range, authorization: request.headers.authorization, sent: 0, closed: false };
    requests.push(entry);
    if (request.method !== 'GET') return response.writeHead(405).end();
    if (new URL(request.url, 'http://localhost').searchParams.get('token') !== state.token) return response.writeHead(403).end();
    const [, from, to] = state.ranges && /^bytes=(\d+)-(\d*)$/.exec(request.headers.range) || [];
    const start = Number(from ?? 0);
    if (start >= size) return response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
    const end = to ? Math.min(Number(to), size - 1) : size - 1;
    Object.assign(entry, { start, end: end + 1 });
    response.writeHead(from === undefined ? 200 : 206, {
      'Content-Type': 'video/x-matroska', 'Content-Length': end - start + 1, 'Last-Modified': state.modified,
      ...(from !== undefined && { 'Content-Range': `bytes ${start}-${end}/${size}` }),
    });
    const body = createReadStream(path, { start, end, highWaterMark: 64 * 1024 });
    response.once('close', () => { entry.closed = true; body.destroy(); });
    body.on('data', chunk => {
      entry.sent += chunk.length;
      body.pause();
      const next = () => setTimeout(() => body.resume(), 1000 * chunk.length / state.bytesPerSecond);
      if (response.write(chunk)) next();
      else response.once('drain', next);
    });
    body.on('end', () => response.end());
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    size, requests, state,
    url: token => `http://127.0.0.1:${server.address().port}/film.mkv?token=${token ?? state.token}`,
    sent: () => requests.reduce((sum, entry) => sum + entry.sent, 0),
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }),
  };
}

/** Opens the file in an element, as a page with its own server would. */
async function openElement(browser, appURL, src, options = {}) {
  const page = await browser.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(`${appURL}/playground`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => customElements.get('lightbird-player'));
  await page.evaluate(({ src, renewed, authorization }) => {
    document.querySelectorAll('lightbird-player').forEach(player => player.remove());
    const player = window.player = document.createElement('lightbird-player');
    window.errors = [];
    window.renewals = 0;
    player.addEventListener('error', ({ detail }) => window.errors.push(detail));
    if (renewed) player.renewSource = () => { window.renewals++; return renewed; };
    if (authorization) player.requests = { rules: [{ origins: [new URL(src).origin], kinds: ['media'], headers: { Authorization: authorization } }] };
    player.muted = true;
    player.src = src;
    document.body.prepend(player);
  }, { src, ...options });
  return page;
}

const firstFrame = page => page.waitForFunction(() => {
  const { mediaElement: video } = window.player;
  return video.readyState >= 2 && video.videoWidth > 0;
});

async function seek(page, time) {
  const shown = await page.evaluate(seconds => new Promise(resolve => {
    const { mediaElement: video } = window.player;
    video.requestVideoFrameCallback((_now, { mediaTime }) => resolve(mediaTime));
    video.currentTime = seconds;
  }), time);
  assert(Math.abs(shown - time) < 0.1, `a seek to ${time} showed the frame at ${shown}`);
}

async function until(condition, what) {
  for (const deadline = Date.now() + 20000; !condition();) {
    assert(Date.now() < deadline, `${what} did not happen`);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

const isQuiet = async recorder => {
  const deadline = Date.now() + 30000;
  for (let before = -1; before !== recorder.sent() || recorder.requests.some(({ closed }) => !closed);) {
    assert(Date.now() < deadline, 'the requests did not end');
    before = recorder.sent();
    await new Promise(resolve => setTimeout(resolve, 400));
  }
};

/** A minute of MKV, of which playback keeps half a minute ahead. */
async function checkRemoteMkv(browser, appURL, path) {
  const check = async (name, state, options, verify) => {
    const recorder = await startRecorder(path);
    Object.assign(recorder.state, state);
    let page;
    try {
      page = await openElement(browser, appURL, recorder.url(), options(recorder));
      await verify(page, recorder);
      console.log(`Remote MKV: ${name}`);
    } catch (error) {
      console.error(`Remote MKV, ${name}:`, recorder.requests, page && await page.evaluate(() => JSON.stringify(window.errors)).catch(() => ''));
      throw error;
    } finally {
      await page?.close();
      await recorder.close();
    }
  };
  const plain = () => ({});
  const inRange = recorder => assert(recorder.requests.every(({ method, range }) => method === 'GET' && range), 'every request should be a ranged GET');

  await check('reads what playback needs, and not twice', {}, plain, async (page, recorder) => {
    await firstFrame(page);
    // Loading can pause for a moment before it has everything it wants.
    await page.waitForFunction(() => {
      const { buffered } = window.player.mediaElement;
      return buffered.length && buffered.end(buffered.length - 1) > 25;
    });
    await isQuiet(recorder);
    inRange(recorder);
    assert(recorder.sent() < 0.9 * recorder.size, `${recorder.sent()} of ${recorder.size} bytes were read`);
    const before = recorder.sent();
    for (const time of [12, 2, 7]) await seek(page, time);
    await isQuiet(recorder);
    assert(recorder.sent() - before < 0.35 * recorder.size, 'seeks in what is there should read only what comes next');
    await seek(page, 55);
    await seek(page, 3);
    await isQuiet(recorder);
    assert(recorder.sent() < 1.1 * recorder.size, `${recorder.sent()} bytes were read, which is more than the file has`);
    const ranges = recorder.requests.map(({ start, end }) => end - start);
    assert(Math.max(...ranges) <= 4 * 1024 ** 2, 'no request should ask for more than 4 MiB');
  });

  await check('plays and seeks while most of a slow file is missing', { bytesPerSecond: 2e6 }, plain, async (page, recorder) => {
    await firstFrame(page);
    assert(recorder.sent() < recorder.size / 3, `${recorder.sent()} bytes came before the first frame`);
    console.log(`  ${recorder.requests.length} requests and ${recorder.sent()} of ${recorder.size} bytes before the first frame`);
    await seek(page, 50);
    assert(recorder.sent() < recorder.size * 2 / 3, 'a seek should not read what lies between');
    await page.evaluate(() => window.player.mediaElement.play());
    await page.waitForFunction(() => window.player.mediaElement.currentTime > 51);
    // Another source ends what is still open.
    await page.evaluate(() => { window.player.src = ''; window.player.removeAttribute('src'); });
    await until(() => recorder.requests.every(({ closed }) => closed), 'closing the connections');
    const after = recorder.sent();
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.equal(recorder.sent(), after);
  });

  for (const [name, state] of [['ignores ranges', { ranges: false }], ['hides the length', { exposed: false }]]) {
    await check(`downloads the file from a server that ${name}`, state, plain, async (page, recorder) => {
      await firstFrame(page);
      const whole = recorder.requests.filter(({ start, end }) => end - start === recorder.size);
      assert.equal(whole.length, 1, 'the file should be downloaded once');
      assert(recorder.requests.length <= 2);
    });
  }

  await check('sends the headers of the policy with every request', {}, () => ({ authorization: 'Bearer token' }), async (page, recorder) => {
    await firstFrame(page);
    await seek(page, 50);
    inRange(recorder);
    assert(recorder.requests.length > 2);
    assert(recorder.requests.every(({ authorization }) => authorization === 'Bearer token'));
  });

  await check('goes on at a new address', { bytesPerSecond: 8e6 }, recorder => ({ renewed: recorder.url('two') }), async (page, recorder) => {
    await firstFrame(page);
    recorder.state.token = 'two';
    await seek(page, 50);
    assert.equal(await page.evaluate(() => window.renewals), 1);
    assert.deepEqual(await page.evaluate(() => window.errors), []);
  });

  await check('stops when the file is another one', { bytesPerSecond: 8e6 }, plain, async (page, recorder) => {
    await firstFrame(page);
    recorder.state.modified = 'Sat, 02 Jan 2027 00:00:00 GMT';
    await page.evaluate(() => { window.player.mediaElement.currentTime = 50; });
    await page.waitForFunction(() => window.errors.length);
    const { length } = recorder.requests;
    assert.deepEqual(await page.evaluate(() => window.errors.map(({ playbackError }) => playbackError.code)), ['unavailable']);
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.equal(recorder.requests.length, length, 'it should not be asked again');
  });
}

module.exports = { checkRemoteMkv, startRecorder };

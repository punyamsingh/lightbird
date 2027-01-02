'use strict';

/**
 * Plays Smooth Streaming with dash.js and its MSS plugin in real browsers, and prints what worked.
 * See README.md. LightBird does not ship this engine.
 */

const { readFileSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { parseArgs } = require('node:util');
const { chromium, firefox } = require('playwright');
const { liveNow, smoothFile } = require('./streams.cjs');

const { values: options } = parseArgs({ options: {
  dashjs: { type: 'string' },
  browsers: { type: 'string', default: 'msedge,firefox' },
  only: { type: 'string' },
  out: { type: 'string' },
} });
if (!options.dashjs) throw new Error('--dashjs must name an unpacked dashjs package');
const { version } = JSON.parse(readFileSync(join(options.dashjs, 'package.json'), 'utf8'));

/** Streams whose server is away. */
const away = new Set();
const PAGE = `<!doctype html><meta charset="utf-8"><video muted playsinline width="320"></video><div id="text"></div>
<script src="/dash.all.min.js"></script><script src="/dash.mss.min.js"></script>`;

/** `/<token>/<stream>.ism/<path>`. The token `moved` redirects to the other origin. */
async function startOrigin() {
  const requests = [];
  const server = createServer((request, response) => {
    const path = decodeURIComponent(request.url.split('?', 1)[0]);
    if (path === '/') return response.setHeader('Content-Type', 'text/html').end(PAGE);
    const script = /^\/(dash\.(?:all|mss)\.min\.js)$/.exec(path)?.[1];
    if (script) return response.setHeader('Content-Type', 'text/javascript').end(readFileSync(join(options.dashjs, 'dist/modern/umd', script)));
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', request.headers['access-control-request-headers'] ?? '*');
    if (request.method === 'OPTIONS') return response.writeHead(204).end();
    const [, token, stream, file] = /^\/([\w-]+)\/([\w-]+)\.ism\/(.+)$/.exec(path) ?? [];
    requests.push({ token, stream, file, headers: request.headers });
    if (token === 'moved') return response.writeHead(302, { Location: `${origins[1].url}/arrived/${stream}.ism/${file}` }).end();
    if (away.has(token)) return response.writeHead(503).end();
    const body = smoothFile(stream, file);
    response.writeHead(body ? 200 : 404, { 'Cache-Control': 'no-store', 'Content-Type': /^manifest$/i.test(file) ? 'application/vnd.ms-sstr+xml' : 'video/mp4' }).end(body);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => { server.closeAllConnections(); server.close(); } };
}
const origins = [];

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const round = value => Math.round(value * 100) / 100;

/** Opens a stream. Resolves at the first frame, or with what went wrong. */
async function open(page, stream, token, headers) {
  await page.goto(origins[0].url);
  return page.evaluate(async ([url, added]) => {
    const video = document.querySelector('video');
    const player = dashjs.MediaPlayer().create();
    Object.assign(window, { video, player, errors: [] });
    player.updateSettings({ debug: { logLevel: 0 } });
    player.on('error', ({ error }) => errors.push(`${error?.code} ${String(error?.message).slice(0, 90)}`));
    if (added) player.addRequestInterceptor(request => { Object.assign(request.headers ??= {}, added); return Promise.resolve(request); });
    const began = performance.now();
    player.initialize(video, null, true);
    player.attachTTMLRenderingDiv(document.querySelector('#text'));
    player.attachSource(url);
    for (;;) {
      if (video.readyState >= 2 && video.currentTime > 0 && video.videoWidth) break;
      if (errors.length || performance.now() - began > 12000) return { plays: false, errors, readyState: video.readyState, width: video.videoWidth };
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const names = type => player.getTracksFor(type).map(({ lang }) => lang);
    return {
      plays: true, firstFrameMs: Math.round(performance.now() - began), start: video.currentTime, duration: video.duration,
      qualities: player.getRepresentationsByType('video').map(({ height, codecs }) => `${height} ${codecs}`), audio: names('audio'), text: names('text'),
    };
  }, [`${origins[0].url}/${token}/${stream}.ism/Manifest`, headers]);
}
const until = (page, condition, argument, timeout = 10000) =>
  page.waitForFunction(condition, argument, { timeout, polling: 50 }).then(() => true, () => false);
const seek = (page, time) => page.evaluate(async at => {
  const began = performance.now();
  const from = player.isDynamic() ? player.getDvrWindow().start : 0;
  const target = from + at;
  player.isDynamic() ? player.seek(at) : player.seek(target);
  await new Promise(resolve => setTimeout(resolve, 60));
  while ((video.seeking || video.readyState < 3) && performance.now() - began < 10000) await new Promise(resolve => setTimeout(resolve, 20));
  return { ms: Math.round(performance.now() - began), off: Math.round((video.currentTime - target) * 100) / 100, ready: video.readyState >= 3 };
}, time);
const moves = async page => {
  const before = await page.evaluate(() => video.currentTime);
  await wait(2000);
  return (await page.evaluate(() => video.currentTime)) - before > 1;
};
const livePlace = async (page, stream) => {
  const { time, window: dvr } = await page.evaluate(() => ({ time: video.currentTime, window: player.getDvrWindow() }));
  return { behindLive: round(liveNow(stream) - time), window: dvr && round(dvr.size) };
};

const recorded = async (page, stream, token) => {
  const result = await open(page, stream, token);
  if (!result.plays) return result;
  result.seekForward = await seek(page, 7.3);
  result.seekBack = await seek(page, 1.5);
  result.runsOn = await moves(page);
  return result;
};
const liveStream = async (page, stream, token) => {
  const result = await open(page, stream, token);
  if (!result.plays) return result;
  result.atStart = await livePlace(page, stream);
  await wait(12000);
  result.after12s = { ...await livePlace(page, stream), moves: await moves(page) };
  if (result.atStart.window > 6) {
    result.seekBack = { ...await seek(page, 2), moves: await moves(page) };
    await page.evaluate(() => player.seekToOriginalLive());
    await wait(3000);
    result.backToLive = { ...await livePlace(page, stream), moves: await moves(page) };
  }
  result.errors = await page.evaluate(() => errors);
  return result;
};

const cases = {
  vod: async (page, token) => {
    const result = await recorded(page, 'vod', token);
    if (!result.plays) return result;
    for (const [name, index, width] of [['low', 0, 160], ['high', 1, 320]]) {
      await page.evaluate(at => {
        player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: false } } } });
        // The whole clip is in the buffer already, so what is there has to go.
        player.setRepresentationForTypeByIndex('video', at, true);
      }, index);
      result[`${name}Quality`] = await until(page, expected => video.videoWidth === expected, width);
    }
    await page.evaluate(() => player.setCurrentTrack(player.getTracksFor('audio').find(({ lang }) => lang.startsWith('de'))));
    const switched = async () => origins[0].requests.some(request => request.token === token && request.file.includes('audio_de'));
    for (let i = 0; i < 40 && !await switched(); i++) await wait(50);
    result.otherAudio = await switched() && await moves(page);
    await page.evaluate(() => { player.enableText(true); player.setTextTrack(0); player.seek(5); });
    result.subtitle = await until(page, () => /English 4/.test(document.querySelector('#text').textContent));
    await seek(page, 10.5);
    result.ends = await until(page, () => video.ended);
    if (!result.ends) result.atEnd = await page.evaluate(() => ({ time: video.currentTime, duration: video.duration, paused: video.paused, readyState: video.readyState }));
    return result;
  },
  ...Object.fromEntries(['avc1', 'lowercase', 'no-codec-data', 'later', 'hevc', 'vc-1', 'protected', 'broken']
    .map(name => [name, (page, token) => recorded(page, name, token)])),
  ...Object.fromEntries(['live', 'live-epoch', 'live-no-dvr'].map(name => [name, (page, token) => liveStream(page, name, token)])),
  /** The server is away for 8 seconds, with the retries of dash.js and with more of them. */
  ...Object.fromEntries([['live-outage', 0], ['live-outage-retries', 20]].map(([name, retries]) => [name, async (page, token) => {
    const result = await open(page, 'live', token);
    if (!result.plays) return result;
    if (retries) await page.evaluate(count => player.updateSettings({ streaming: { retryAttempts: { MediaSegment: count, FragmentInfoSegment: count } } }), retries);
    away.add(token);
    await wait(8000);
    away.delete(token);
    await wait(10000);
    return { ...result, after: { ...await livePlace(page, 'live'), moves: await moves(page) }, errors: await page.evaluate(() => errors) };
  }])),
  /** A header that is meant for the first origin only. */
  redirect: async page => {
    const before = origins[1].requests.length;
    const { plays } = await open(page, 'vod', 'moved', { 'X-Access': 'secret' });
    return { plays, headerFollowsRedirect: origins[1].requests.slice(before).some(({ headers }) => headers['x-access'] === 'secret') };
  },
};

async function evaluate(name) {
  const browser = name === 'firefox' ? await firefox.launch({ firefoxUserPrefs: { 'media.autoplay.default': 0 } })
    : await chromium.launch({ channel: name === 'chromium' ? undefined : name, args: ['--autoplay-policy=no-user-gesture-required'] });
  const results = { version: browser.version() };
  // The live cases mostly wait, so a few pages can run side by side.
  const queue = Object.entries(cases).filter(([key]) => !options.only || options.only.split(',').includes(key)).reverse();
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const page = await browser.newPage();
      results[next[0]] = await next[1](page, `${name}-${next[0]}`).catch(error => ({ failed: String(error).slice(0, 300) }));
      await page.close();
    }
  }));
  await browser.close();
  return results;
}

(async () => {
  origins.push(await startOrigin(), await startOrigin());
  const names = options.browsers.split(',');
  const measured = await Promise.all(names.map(evaluate));
  origins.forEach(({ close }) => close());
  const report = { dashjs: version, ...Object.fromEntries(names.map((name, i) => [name, measured[i]])) };
  if (options.out) writeFileSync(options.out, `${JSON.stringify(report, null, 2)}\n`);
  for (const name of names) {
    console.log(`\n${name} ${report[name].version}, dash.js ${version}`);
    for (const key of Object.keys(cases)) if (report[name][key]) console.log(key.padEnd(19), JSON.stringify(report[name][key]));
  }
})();

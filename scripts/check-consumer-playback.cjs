'use strict';

/**
 * Plays an MKV and a WMV in the apps that check-consumer-builds.js has built, in Chromium. The page is not
 * cross-origin isolated and the files of the media engine lie in a folder of the app's choice,
 * once complete and once with each kind of mistake. The apps with the element also play an MP4.
 */

const assert = require('node:assert/strict');
const { createReadStream, readFileSync, realpathSync, statSync } = require('node:fs');
const { createServer } = require('node:http');
const { createRequire } = require('node:module');
const { dirname, extname, join } = require('node:path');
const { chromium } = require('playwright');
const { runChecks } = require('./run-checks.cjs');
const { readRecording } = require('./stream-server.cjs');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm',
};
/** VP8 picture, AC-3 sound, which Chromium has no decoder for, and text subtitles. 2 seconds. */
const VIDEO = readFileSync(join(__dirname, 'fixtures', 'consumer-dolby.mkv')).toString('base64');

/** VC-1 and WMA, which need an add-on of the engine. 4 seconds. */
const WINDOWS_MEDIA = readFileSync(join(__dirname, '..', 'tests', 'media-fixtures', 'windows', 'vc1.wmv')).toString('base64');

const clip = readRecording('renewal-video.mp4');
/** For the element, which takes addresses rather than files. */
const MEDIA = { '/film.mkv': Buffer.from(VIDEO, 'base64'), '/clip.mp4': Buffer.concat([clip.init, ...clip.segments]) };

/** What the asset folder of each app answers in place of a file: a status, a page or other bytes. */
const SCENARIOS = {
  complete: {},
  addon: {},
  'no-addon': { 'wmv.mjs': 404, 'wmv.wasm': 404 },
  'old-addon': { 'wmv.wasm': Buffer.from('\0asm of an earlier version') },
  'no-engine': { 'engine.mjs': 404, 'engine.wasm': 404, 'manifest.json': 404 },
  'old-engine': { 'engine.wasm': Buffer.from('\0asm of an earlier version') },
  'no-files': { 'engine.mjs': 'page', 'engine.wasm': 'page', 'manifest.json': 'page', 'ffmpeg-core.js': 'page', 'ffmpeg-core.wasm': 'page' },
  'old-core': { 'engine.mjs': 404, 'ffmpeg-core.wasm': 'engine.wasm' },
  'wrong-core': { 'engine.mjs': 404, 'ffmpeg-core.js': 'other format' },
};

/** Serves an app at / and its asset folder at /<scenario>/player-files/. */
async function serve(appDir, { engineDir, coreDir, otherCoreDir }) {
  const requests = [];
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (MEDIA[pathname]) return response.writeHead(200, { 'content-type': pathname.endsWith('.mp4') ? 'video/mp4' : 'video/x-matroska' }).end(MEDIA[pathname]);
    if (pathname.endsWith('.js')) requests.push(pathname);
    const [, scenario, file] = /^\/([\w-]+)\/player-files\/([\w.-]+)$/.exec(pathname) ?? [];
    if (file) requests.push(pathname);
    const mistake = SCENARIOS[scenario]?.[file];
    if (mistake === 404) return response.writeHead(404).end();
    if (mistake === 'page') return response.writeHead(200, { 'content-type': TYPES['.html'] }).end('<!doctype html>');
    if (Buffer.isBuffer(mistake)) return response.writeHead(200, { 'content-type': TYPES['.wasm'] }).end(mistake);
    const path = !file ? join(appDir, pathname === '/' ? 'index.html' : pathname)
      : mistake === 'other format' ? join(otherCoreDir, file)
        : mistake ? join(engineDir, mistake)
          : join(file.startsWith('ffmpeg-core') ? coreDir : engineDir, file);
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
      if (/^\/ffmpeg\//.test(pathname)) requests.push(pathname);
      return response.writeHead(404).end();
    }
    response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' });
    return createReadStream(path).pipe(response);
  });
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  return { server, requests, url: `http://127.0.0.1:${server.address().port}/` };
}

/** Opens a file with the package of the built app, and reports how that went. */
async function open(browser, url, scenario, { playable = true, name = 'film.mkv', media = VIDEO } = {}) {
  const page = await browser.newPage();
  page.setDefaultTimeout(30000);
  const warnings = [];
  page.on('console', message => { if (message.type() === 'warning') warnings.push(message.text()); });
  try {
    await page.goto(url);
    await page.waitForFunction(() => globalThis.lightbird);
    const result = await page.evaluate(async ({ base, data, name }) => {
      const { core } = globalThis.lightbird;
      core.configureLightBird({ assetBase: base });
      const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
      const player = core.createVideoPlayer(new File([bytes], name, { type: name.endsWith('.mkv') ? 'video/x-matroska' : '' }));
      const video = document.body.appendChild(document.createElement('video'));
      const isolated = globalThis.crossOriginIsolated;
      try {
        await player.initialize(video);
      } catch (error) {
        return { isolated, error: error.detail ?? String(error) };
      }
      await player.tracksReady;
      await video.play();
      await new Promise((resolve, reject) => {
        video.addEventListener('ended', resolve, { once: true });
        video.addEventListener('error', () => reject(new Error(video.error.message)), { once: true });
      });
      const result = {
        isolated,
        width: video.videoWidth,
        time: video.currentTime,
        audio: player.getAudioTracks().map(({ name }) => name),
        subtitles: player.getSubtitles().length,
        path: player.getPlaybackPath(),
      };
      player.destroy();
      return result;
    }, { base: `/${scenario}/player-files/`, data: playable ? media : Buffer.from('not a video').toString('base64'), name });
    assert.equal(result.isolated, false, 'the page has to be without cross-origin isolation');
    return { ...result, warnings };
  } finally {
    await page.close();
  }
}

function checksFor(browser, { url, requests }) {
  const requested = scenario => requests.filter(path => path.startsWith(`/${scenario}/`)).map(path => path.split('/').pop());
  const plays = result => {
    assert.equal(result.error, undefined);
    assert.equal(result.width, 160);
    assert(result.time > 1.5, `stopped at ${result.time}`);
    assert.equal(result.audio.length, 1);
    assert.match(result.audio[0], /Dolby/);
    assert.equal(result.subtitles, 1);
  };
  const failsWith = (result, file, problem) => {
    assert.equal(result.error?.code, 'worker_asset', JSON.stringify(result));
    assert.equal(result.error.asset?.file, file);
    assert.equal(result.error.asset.problem, problem);
    assert(result.error.message.includes(file));
  };
  return [
    ['plays with its sound from the folder of the app', async () => {
      const result = await open(browser, url, 'complete');
      plays(result);
      assert.deepEqual(result.path, { engine: 'native', audioDecoder: 'media-engine' });
      assert.deepEqual(result.warnings, []);
      assert.deepEqual(requested('complete').sort(), ['engine.mjs', 'engine.wasm', 'manifest.json']);
    }],
    ['plays a WMV from a file with one add-on', async () => {
      const result = await open(browser, url, 'addon', { name: 'film.wmv', media: WINDOWS_MEDIA });
      assert.equal(result.error, undefined);
      assert.equal(result.width, 320);
      assert(result.time > 3.5, `stopped at ${result.time}`);
      assert.deepEqual(result.path, { engine: 'incremental', audioDecoder: 'media-engine', softwareVideo: { codec: 'vc1', reason: 'unsupported_codec' } });
      assert.deepEqual(result.warnings, []);
      assert.deepEqual(requested('addon').sort(), ['engine.mjs', 'engine.wasm', 'manifest.json', 'wmv.mjs', 'wmv.wasm']);
    }],
    ['names a missing or older add-on file, and converts nothing', async () => {
      const options = { name: 'film.wmv', media: WINDOWS_MEDIA };
      const missing = await open(browser, url, 'no-addon', options);
      failsWith(missing, missing.error?.asset?.file === 'wmv.wasm' ? 'wmv.wasm' : 'wmv.mjs', 'missing');
      failsWith(await open(browser, url, 'old-addon', options), 'wmv.wasm', 'mismatched');
      assert(!requested('no-addon').includes('ffmpeg-core.wasm'));
    }],
    ['names a missing engine file and lists the tracks with FFmpeg', async () => {
      const result = await open(browser, url, 'no-engine');
      plays(result);
      assert.equal(result.path.audioDecoder, 'browser');
      assert.match(result.warnings.join('\n'), /could not load engine\.(mjs|wasm)/);
      assert(requested('no-engine').includes('ffmpeg-core.wasm'));
    }],
    ['names an engine file of another version', async () => {
      const result = await open(browser, url, 'old-engine');
      plays(result);
      assert.match(result.warnings.join('\n'), /engine\.wasm from another version/);
    }],
    ['reports a missing FFmpeg file, also when the server answers with a page', async () => {
      const result = await open(browser, url, 'no-files', { playable: false });
      failsWith(result, result.error?.asset?.file === 'ffmpeg-core.wasm' ? 'ffmpeg-core.wasm' : 'ffmpeg-core.js', 'missing');
    }],
    ['reports FFmpeg files that do not belong together', async () => {
      failsWith(await open(browser, url, 'old-core', { playable: false }), 'ffmpeg-core.wasm', 'mismatched');
    }],
    ['reports the FFmpeg script of another module format', async () => {
      failsWith(await open(browser, url, 'wrong-core', { playable: false }), 'ffmpeg-core.js', 'mismatched');
    }],
  ];
}

/** An MP4 that loads nothing of the core, then an MKV with its sound from the engine, in one element. */
function checksForElement(browser, { url, requests }) {
  return [['an MP4 needs no more scripts, and an MKV plays with its sound', async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (['error', 'warning'].includes(message.type())) errors.push(message.text()); });
    try {
      await page.goto(url, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => customElements.get('lightbird-player'));
      const before = requests.length;
      const play = (src, attributes = {}) => page.evaluate(async ({ src, attributes }) => {
        const player = document.querySelector('lightbird-player') ?? document.body.appendChild(document.createElement('lightbird-player'));
        player.muted = true;
        for (const [name, value] of Object.entries(attributes)) player.setAttribute(name, value);
        // An ID for the media takes every source to the core.
        player.removeAttribute('media-id');
        const failed = new Promise((_, reject) => { player.addEventListener('error', ({ detail }) => reject(new Error(detail.error)), { once: true }); });
        const ready = new Promise(resolve => { player.addEventListener('canplay', resolve, { once: true }); });
        player.src = src;
        await Promise.race([ready, failed]);
        await player.play();
        await Promise.race([failed, new Promise(resolve => {
          player.addEventListener('timeupdate', () => { if (player.currentTime > 0.5) resolve(); });
        })]);
        await player.corePlayer?.tracksReady;
        return { width: player.mediaElement.videoWidth, path: player.corePlayer?.getPlaybackPath() };
      }, { src, attributes });
      assert((await play('/clip.mp4')).width > 0);
      assert.deepEqual(requests.slice(before), [], 'an MP4 has to load nothing of the core');
      const { width, path } = await play('/film.mkv', { 'asset-base': '/complete/player-files' });
      assert.equal(width, 160);
      assert.deepEqual(path, { engine: 'native', audioDecoder: 'media-engine' });
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }]];
}

/**
 * @param {string} app    Folder of the consumer app, with its builds in out/.
 * @param {{ name: string, dir: string, format: 'umd' | 'esm', element?: boolean }[]} builds
 *   `format` is the build of @ffmpeg/core that the README names for the bundler.
 */
async function checkPlayback(app, builds) {
  const packageDir = realpathSync(join(app, 'node_modules', '@lightbird', 'core'));
  const coreDist = dirname(dirname(createRequire(join(packageDir, 'package.json')).resolve('@ffmpeg/core')));
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  const servers = [];
  try {
    const checks = [];
    for (const { name, dir, format, element } of builds) {
      const site = await serve(dir, {
        engineDir: join(packageDir, 'dist', 'engine'),
        coreDir: join(coreDist, format),
        otherCoreDir: join(coreDist, format === 'umd' ? 'esm' : 'umd'),
      });
      servers.push(site);
      for (const [title, check] of (element ? checksForElement : checksFor)(browser, site)) {
        checks.push([`${name}: ${title}`, async () => {
          await check();
          console.log(`  ok ${name}: ${title}`);
        }]);
      }
    }
    await runChecks(checks, 3);
    for (const { requests } of servers) {
      assert.deepEqual(requests.filter(path => path.startsWith('/ffmpeg/')), [], 'the default folder was used as well');
    }
  } finally {
    await browser.close();
    for (const { server } of servers) server.close();
  }
}

module.exports = { checkPlayback };

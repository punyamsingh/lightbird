'use strict';

/**
 * Plays media with the standalone files of `@lightbird/player`, on pages without a bundler. The page,
 * the player's files and the media each have a server of their own, as with a CDN. Also opens the
 * examples of the package, and what goes wrong when files are missing or not allowed.
 *
 * Run after building the packages. Needs Playwright's Chromium. Wired into CI via
 * `.github/workflows/test.yml`. An argument runs only the checks with that text in their name.
 */

const assert = require('node:assert/strict');
const { readFileSync, statSync } = require('node:fs');
const { createServer } = require('node:http');
const { createRequire } = require('node:module');
const { dirname, extname, join, resolve } = require('node:path');
const { chromium } = require('playwright');
const { dashFile } = require('./dash-streams.cjs');
const { runChecks } = require('./run-checks.cjs');
const { readRecording } = require('./stream-server.cjs');

const PACKAGE = resolve(__dirname, '../packages/web-component');
const EMBED = join(PACKAGE, 'dist/embed');
const CDN = /https:\/\/cdn\.jsdelivr\.net\/npm\/@lightbird\/player@[\d.]+\/dist\/embed/g;
const ffmpegCore = join(dirname(dirname(createRequire(resolve(__dirname, '../packages/lightbird/package.json')).resolve('@ffmpeg/core'))), 'esm');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm',
  '.mp4': 'video/mp4', '.mkv': 'video/x-matroska', '.m3u8': 'application/vnd.apple.mpegurl', '.mpd': 'application/dash+xml',
};

const video = readRecording('renewal-video.mp4');
const MEDIA = {
  'clip.mp4': Buffer.concat([video.init, ...video.segments]),
  // VP8 picture, AC-3 sound, which Chromium has no decoder for, and text subtitles. 2 seconds.
  'film.mkv': readFileSync(join(__dirname, 'fixtures/consumer-dolby.mkv')),
  'hls-init.mp4': video.init,
  'stream.m3u8': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000,CODECS="vp09.00.10.08"\nmedia.m3u8',
  'media.m3u8': ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:2', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-MAP:URI="hls-init.mp4"',
    ...video.durations.flatMap((seconds, i) => [`#EXTINF:${seconds},`, `hls-${i}.m4s`]), '#EXT-X-ENDLIST'].join('\n'),
  ...Object.fromEntries(video.segments.map((bytes, i) => [`hls-${i}.m4s`, bytes])),
};

/** The policy that the README gives for files on another origin. */
const policy = (files, media) => ["default-src 'none'", `script-src ${files} blob: 'wasm-unsafe-eval'`, `worker-src ${files} blob:`,
  `connect-src ${files} ${media}`, `media-src ${media} blob:`, "style-src 'unsafe-inline'"].join('; ');

const readFile = path => statSync(path, { throwIfNoEntry: false })?.isFile() ? readFileSync(path) : undefined;

/** `answer` gets a path and returns `{ body, type, status, headers }`. Every path is noted in `requests`. */
async function serve(host, answer) {
  const requests = [];
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    requests.push(pathname);
    const { body, type = TYPES[extname(pathname)] ?? 'application/octet-stream', status = body === undefined ? 404 : 200, headers } = answer(pathname);
    const bytes = Buffer.from(body ?? '');
    const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range) ?? [];
    response.setHeader('Content-Type', type);
    for (const [name, value] of Object.entries(headers ?? {})) response.setHeader(name, value);
    if (from === undefined || status !== 200 || Number(from) >= bytes.length) return response.writeHead(status).end(bytes);
    const end = Math.min(to ? Number(to) : Infinity, bytes.length - 1);
    response.writeHead(206, { 'Content-Range': `bytes ${from}-${end}/${bytes.length}` }).end(bytes.subarray(Number(from), end + 1));
  });
  await new Promise(done => { server.listen(0, host, done); });
  const url = `http://${host === '127.0.0.1' ? host : 'localhost'}:${server.address().port}`;
  return { url, requests, close: () => new Promise(done => { server.closeAllConnections(); server.close(done); }) };
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Range' };
/** The first folder of a path says what is wrong with the player's files there. */
const MISTAKES = {
  'no-core': { 'core.js': { status: 404 } },
  'text-core': { 'core.js': { type: 'text/plain' } },
  'no-captions': { 'captions.js': { status: 404 } },
  'no-worker': { 'engine-worker.js': { status: 404 } },
  'no-engine': { 'engine/engine.mjs': { status: 404 }, 'engine/engine.wasm': { status: 404 } },
  'old-engine': { 'engine/engine.wasm': { body: '\0asm of an earlier version' } },
  'plain-types': { 'engine/engine.mjs': { type: 'application/octet-stream' }, 'engine/engine.wasm': { type: 'application/octet-stream' } },
};

async function main() {
  const media = await serve('localhost', path => ({ body: MEDIA[path.slice(1)] ?? dashFile(path.slice(1)), headers: CORS }));
  const files = await serve('localhost', path => {
    const [, folder, name] = /^\/([\w-]+)\/(.+)$/.exec(path) ?? [];
    const body = folder === 'ffmpeg-core' && !name.startsWith('engine')
      ? readFile(join(ffmpegCore, name)) : folder !== 'ffmpeg-core' && name ? readFile(join(EMBED, name)) : undefined;
    const mistake = MISTAKES[folder]?.[name];
    return { body: mistake?.status ? undefined : body, headers: folder === 'no-cors' ? {} : CORS, ...mistake };
  });
  const example = name => readFileSync(join(PACKAGE, 'examples', name), 'utf8')
    .replaceAll(CDN, `${files.url}/example`).replaceAll('https://media.w3.org/2010/05/sintel/trailer.mp4', `${media.url}/clip.mp4`);
  const site = await serve('127.0.0.1', path => {
    if (path.startsWith('/player/')) return { body: readFile(join(EMBED, path.slice(8))) };
    if (path === '/film.mkv') return { body: MEDIA['film.mkv'] };
    if (path.startsWith('/examples/')) return { body: example(path.slice(10)) };
    const [, mode, folder] = /^\/(open|strict|no-blob)\/([\w-]+)\/(?:script|module)$/.exec(path) ?? [];
    if (!mode) return {};
    const base = folder === 'same-origin' ? '/player' : `${files.url}/${folder}`;
    const tag = path.endsWith('module') ? `<script type="module" src="${base}/lightbird-player.js"></script>` : `<script src="${base}/lightbird-player.global.js"></script>`;
    const rules = policy(files.url, media.url);
    return {
      type: TYPES['.html'],
      body: `<!doctype html><title>Embed</title>${tag}`,
      headers: mode === 'open' ? {} : { 'Content-Security-Policy': mode === 'strict' ? rules : rules.replace(/worker-src [^;]*/, "worker-src 'none'") },
    };
  });
  const closeServers = () => Promise.all([media, files, site].map(server => server.close()));
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  }).catch(async error => {
    await closeServers();
    throw error;
  });

  /** What a page asked the servers of the player's files for. */
  const asked = folder => files.requests.filter(path => path.startsWith(`/${folder}/`)).map(path => path.slice(folder.length + 2));

  async function open(path, attributes) {
    const page = await browser.newPage();
    page.setDefaultTimeout(30000);
    page.violations = [];
    page.warnings = [];
    page.on('console', message => { if (message.type() === 'warning') page.warnings.push(message.text()); });
    page.on('console', message => { if (/Content Security Policy/i.test(message.text())) page.violations.push(message.text()); });
    await page.goto(site.url + path);
    await page.waitForFunction(() => customElements.get('lightbird-player'));
    await page.evaluate(given => {
      const player = given ? document.createElement('lightbird-player') : document.querySelector('lightbird-player');
      window.player = player;
      window.failures = [];
      player.addEventListener('error', ({ detail }) => window.failures.push(detail));
      player.muted = true;
      for (const [name, value] of Object.entries(given ?? {})) player.setAttribute(name, value);
      if (given) document.body.append(player);
    }, attributes);
    return page;
  }
  const plays = async (page, seconds = 0.5) => {
    await page.waitForFunction(time => {
      const { player, failures } = window;
      // A call before the engine is there would not count.
      if (player.paused && player.mediaElement.readyState >= 2) void player.play().catch(() => {});
      return failures.length || player.currentTime >= time && player.mediaElement.videoWidth;
    }, seconds);
    assert.deepEqual(await page.evaluate(() => window.failures), []);
  };
  const fails = async page => {
    await page.waitForFunction(() => window.failures.length);
    return page.evaluate(() => window.failures[0]);
  };
  const playbackPath = page => page.evaluate(async () => {
    await window.player.corePlayer.tracksReady;
    return { ...window.player.corePlayer.getPlaybackPath(), audio: window.player.corePlayer.getAudioTracks().map(({ name }) => name) };
  });

  const checks = [];
  const check = (name, run) => { if (!process.argv[2] || name.includes(process.argv[2])) checks.push([name, async () => { await run(); console.log(`  ok ${name}`); }]); };

  for (const [kind, file] of [['script', 'lightbird-player.global.js'], ['module', 'lightbird-player.js']]) {
    check(`${kind}: an MP4 needs one file from the CDN`, async () => {
      const page = await open(`/open/native-${kind}/${kind}`, { src: `${media.url}/clip.mp4`, controls: '' });
      await plays(page);
      assert.deepEqual(asked(`native-${kind}`), [file]);
      await page.close();
    });
    check(`${kind}: an MP4 that loses frames gets the checks for slow playback, and not the engines`, async () => {
      const page = await open(`/strict/slow-${kind}/${kind}`, { src: `${media.url}/clip.mp4`, controls: '' });
      await page.evaluate(() => {
        const video = window.player.mediaElement;
        video.getVideoPlaybackQuality = () => ({ totalVideoFrames: 200, droppedVideoFrames: 100, corruptedVideoFrames: 0, creationTime: 0 });
      });
      // warnings.js loads the checks themselves from a file of their own.
      const loaded = page.waitForResponse(response => response.url().includes('/watch-playback') && response.ok());
      await plays(page);
      await loaded;
      const requested = asked(`slow-${kind}`);
      assert.deepEqual(requested.slice(0, 2), [file, 'warnings.js']);
      assert(!requested.includes('core.js'), 'the engines are not needed');
      assert.deepEqual(page.violations, []);
      await page.close();
    });
    check(`${kind}: an MKV plays with its Dolby sound under a strict policy`, async () => {
      const page = await open(`/strict/mkv-${kind}/${kind}`, { src: `${media.url}/film.mkv`, controls: '' });
      await plays(page);
      const { engine, audioDecoder, audio } = await playbackPath(page);
      assert.deepEqual([engine, audioDecoder, audio.length], ['native', 'media-engine', 1]);
      assert.deepEqual(page.violations, []);
      const requested = asked(`mkv-${kind}`);
      for (const name of ['core.js', 'engine-worker.js', 'engine/engine.wasm']) assert(requested.includes(name), `${name} was not loaded`);
      assert(!requested.some(name => /ffmpeg/.test(name)), 'FFmpeg must not load by itself');
      assert.equal(new Set(requested).size, requested.length, 'no file loads twice');
      await page.close();
    });
  }
  const showSubtitle = async page => {
    await page.evaluate(() => {
      const src = URL.createObjectURL(new Blob(['WEBVTT\n\n00:00.000 --> 01:00.000\nA line'], { type: 'text/vtt' }));
      window.player.subtitles = [{ src, label: 'English', srclang: 'en' }];
    });
    const menu = page.getByRole('button', { name: 'Subtitles', exact: true });
    await menu.click();
    await page.getByRole('button', { name: 'English' }).click();
    await page.waitForFunction(() => {
      const [track] = window.player.mediaElement.textTracks;
      return track.mode === 'showing' && track.cues?.length;
    });
    return menu;
  };
  for (const kind of ['script', 'module']) {
    check(`${kind}: the subtitle settings load with the first subtitle under a strict policy`, async () => {
      const page = await open(`/strict/captions-${kind}/${kind}`, { src: `${media.url}/clip.mp4`, controls: '' });
      await plays(page);
      const menu = await showSubtitle(page);
      await page.waitForFunction(() => window.player.shadowRoot.querySelector('.lb-captions'));
      if (!await page.getByRole('button', { name: 'Subtitle settings' }).isVisible()) await menu.click();
      await page.getByRole('button', { name: 'Subtitle settings' }).click();
      await page.getByRole('button', { name: 'Yellow on black' }).click();
      await page.waitForFunction(() => window.player.shadowRoot.querySelector('.lb-captions').textContent === 'A line');
      assert.deepEqual(asked(`captions-${kind}`).slice(1), ['captions.js']);
      assert.deepEqual(page.violations, []);
      await page.close();
    });
  }
  check('no-captions: the browser shows the subtitles without their settings', async () => {
    const page = await open('/open/no-captions/script', { src: `${media.url}/clip.mp4`, controls: '' });
    await plays(page);
    await showSubtitle(page);
    assert(asked('no-captions').includes('captions.js'));
    assert.equal(await page.getByRole('button', { name: 'Subtitle settings' }).count(), 0);
    await page.close();
  });
  for (const source of ['stream.m3u8', 'vod.mpd']) {
    check(`${source} plays from the CDN under a strict policy`, async () => {
      const page = await open('/strict/streams/script', { src: `${media.url}/${source}` });
      await plays(page);
      assert.deepEqual(page.violations, []);
      await page.close();
    });
  }
  check('files on the own server need no blob for the worker', async () => {
    const page = await open('/open/same-origin/module', { src: '/film.mkv' });
    await plays(page);
    assert.equal((await playbackPath(page)).audioDecoder, 'media-engine');
    assert(page.workers().every(worker => worker.url().startsWith(`${site.url}/player/`)), page.workers().map(worker => worker.url()).join());
    await page.close();
  });
  check('FFmpeg loads from a folder on another origin once the page has set it', async () => {
    const page = await open('/open/with-ffmpeg/script', { src: `${media.url}/film.mkv`, 'asset-base': `${files.url}/ffmpeg-core` });
    await plays(page);
    assert.deepEqual((await playbackPath(page)).audio.length, 1);
    assert(asked('ffmpeg-core').includes('ffmpeg-core.wasm'));
    assert(asked('with-ffmpeg').includes('ffmpeg-class-worker.js'));
    await page.close();
  });
  check('the engine plays whatever type its files are served with', async () => {
    const page = await open('/open/plain-types/script', { src: `${media.url}/film.mkv` });
    await plays(page);
    assert.equal((await playbackPath(page)).audioDecoder, 'media-engine');
    await page.close();
  });

  for (const folder of ['no-core', 'text-core', 'no-cors']) {
    check(`${folder}: says that the engine could not load, and an MP4 still plays`, async () => {
      const page = await open(`/open/${folder}/script`, { src: `${media.url}/film.mkv` });
      assert.match((await fails(page)).error, /could not load/);
      await page.evaluate(src => { window.failures = []; window.player.src = src; }, `${media.url}/clip.mp4`);
      await plays(page);
      await page.close();
    });
  }
  for (const [folder, mode, warning] of [
    ['no-worker', 'open', /conversion engine could not load/],
    ['no-engine', 'open', /could not load engine\.(mjs|wasm)/],
    ['old-engine', 'open', /engine\.wasm from another version/],
    ['no-worker-policy', 'no-blob', /conversion engine could not load/],
  ]) {
    check(`${folder}: the picture plays, and the console says what is missing`, async () => {
      const page = await open(`/${mode}/${folder}/script`, { src: `${media.url}/film.mkv` });
      await plays(page);
      assert.equal((await playbackPath(page)).audioDecoder, 'browser');
      assert.match(page.warnings.join('\n'), warning);
      await page.close();
    });
  }

  check('example script-tag.html plays', async () => {
    const page = await open('/examples/script-tag.html');
    await plays(page);
    assert.deepEqual(asked('example'), ['lightbird-player.global.js']);
    await page.close();
  });
  check('example mkv-self-hosted.html plays', async () => {
    const page = await open('/examples/mkv-self-hosted.html');
    await plays(page);
    assert.equal((await playbackPath(page)).audioDecoder, 'media-engine');
    await page.close();
  });

  try {
    assert(checks.length, `no check has "${process.argv[2]}" in its name`);
    await runChecks(checks, 3);
  } finally {
    await browser.close();
    await closeServers();
  }
}

main().catch(error => {
  console.error(error.message, error.cause ?? '');
  process.exitCode = 1;
});

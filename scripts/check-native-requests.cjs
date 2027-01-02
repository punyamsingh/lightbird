'use strict';

/**
 * Plays an MP4 and a WebM in the production web app and fails when that requests WASM, a decoder
 * or any other worker, HLS or DASH, or a chunk that the core loads on demand. Afterwards it opens
 * sources that do need them, to prove that such requests are still noticed.
 *
 * Run against a production server that serves this checkout's build. See docs/performance-gates.md.
 */

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join, relative } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright');
const { WEB_DIR, findDeferredAssets } = require('./check-deferred-payloads.cjs');
const { runChecks } = require('./run-checks.cjs');

const baseURL = process.env.LIGHTBIRD_TEST_URL || 'http://127.0.0.1:9002';
const fixtures = join(WEB_DIR, '__tests__', 'fixtures');
const clips = [
  // The player looks in the header of a file for subtitles and for audio that the browser left out.
  { name: 'responsive.mp4', mimeType: 'video/mp4', allowed: { file: ['MP4 tracks'] } },
  { name: 'responsive.webm', mimeType: 'video/webm' },
].map(clip => ({ ...clip, buffer: readFileSync(join(fixtures, clip.name)) }));

/** The path a deferred file is served at, mapped to the name in its budget. */
function deferredPaths(webDir = WEB_DIR) {
  const { assets, problems } = findDeferredAssets(webDir);
  assert.deepEqual(problems, [], 'the deferred assets of this build are not known. Run scripts/check-deferred-payloads.cjs');
  return new Map(assets.flatMap(({ name, files }) => files.map(file => {
    const path = relative(webDir, file).replace(/\\/g, '/');
    return [path.replace(/^\.next\//, '/_next/').replace(/^public\//, '/'), name];
  })));
}

/**
 * Why native playback has no use for a request, or null when it is fine.
 * `type` is 'worker' for a started worker, and otherwise Playwright's resource type.
 */
function unwantedReason({ url, type, contentType = '' }, deferred) {
  // The URL inside blob:http://... has no path of its own worth matching.
  const path = url.startsWith('blob:') ? '' : new URL(url).pathname;
  if (deferred.has(path)) return deferred.get(path);
  if (/\.wasm$/i.test(path) || /^application\/wasm\b/i.test(contentType)) return 'WASM';
  if (/\.m3u8$/i.test(path) || /mpegurl/i.test(contentType)) return 'HLS';
  if (/\.mpd$/i.test(path) || /^application\/dash\+xml\b/i.test(contentType)) return 'DASH';
  if (type === 'worker') return 'worker';
  return null;
}

/** Small checks that the player loads once a video plays, to warn when it cannot keep up. */
const WHILE_PLAYING = 'Playback warnings';

/** Opens the app in a page of its own and collects the unwanted requests `use` causes. */
async function record(browser, deferred, use, allowed = []) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const unwanted = new Map();
  const note = entry => {
    const reason = unwantedReason(entry, deferred);
    if (reason) unwanted.set(entry.url, reason);
  };
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    context.on('request', request => note({ url: request.url(), type: request.resourceType() }));
    context.on('response', response => note({
      url: response.url(), type: response.request().resourceType(), contentType: response.headers()['content-type'],
    }));
    page.on('worker', worker => note({ url: worker.url(), type: 'worker' }));
    await page.goto(baseURL);
    await page.getByRole('button', { name: 'Open video', exact: true }).waitFor();
    await use(page, unwanted);
  } finally {
    await context.close();
  }
  return [...unwanted].filter(([, reason]) => !allowed.includes(reason)).map(([url, reason]) => `${reason}: ${url}`);
}

const openFile = (page, file) => page.getByLabel('Open video files').setInputFiles(file);

async function openURL(page, url) {
  await page.getByRole('button', { name: 'Open URL', exact: true }).click();
  await page.getByRole('textbox', { name: 'Video URL' }).fill(url);
  await page.getByRole('button', { name: 'Add video URL' }).click();
}

/** Answers with byte ranges. Without them the browser cannot seek. */
async function serveClip(route, { mimeType, buffer }) {
  const { range } = await route.request().allHeaders();
  const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(range) ?? [];
  const start = Number(from ?? 0);
  const body = buffer.subarray(start, to ? Number(to) + 1 : undefined);
  await route.fulfill({
    status: from === undefined ? 200 : 206,
    contentType: mimeType,
    headers: {
      'accept-ranges': 'bytes',
      ...(from !== undefined && { 'content-range': `bytes ${start}-${start + body.length - 1}/${buffer.length}` }),
    },
    body,
  });
}

/** Start, seek and play to the end, then leave time for anything the app loads late. */
async function playThrough(page) {
  await page.waitForFunction(() => document.querySelector('video').readyState >= 2);
  await page.locator('video').evaluate(async video => {
    const frame = () => new Promise(done => { video.requestVideoFrameCallback((_now, data) => done(data)); });
    const first = frame();
    video.muted = true;
    await video.play();
    if (!((await first).width > 0)) throw new Error('no picture');
    const next = frame();
    video.currentTime = video.duration - 1;
    await next;
    if (video.currentTime < video.duration - 1.5) throw new Error('the clip did not seek');
  });
  await page.waitForFunction(() => document.querySelector('video').ended);
  await delay(1000);
}

async function expectReasons(unwanted, expected) {
  const deadline = Date.now() + 30000;
  const missing = () => expected.filter(reason => ![...unwanted.values()].includes(reason));
  while (missing().length && Date.now() < deadline) await delay(100);
  assert.deepEqual(missing(), [], 'this check no longer notices these requests');
}

async function main() {
  const deferred = deferredPaths();
  const buildId = readFileSync(join(WEB_DIR, '.next', 'BUILD_ID'), 'utf8').trim();
  const marker = `${baseURL}/_next/static/${buildId}/_buildManifest.js`;
  let served = false;
  for (const deadline = Date.now() + 60000; !served && Date.now() < deadline;) {
    const response = await fetch(marker).catch(() => null);
    if (response) {
      assert(response.ok, `${baseURL} does not serve the production build in apps/web/.next`);
      served = true;
    } else {
      await delay(250);
    }
  }
  assert(served, `Start the production web server at ${baseURL} before running this check`);

  for (const path of deferred.keys()) {
    if (!path.startsWith('/ffmpeg/')) continue;
    const { ok, headers } = await fetch(new URL(path, baseURL), { method: 'HEAD' });
    assert(ok && /immutable/.test(headers.get('cache-control')), `${path} is not served for browsers to keep`);
  }

  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  try {
    let failed = false;
    await runChecks(clips.flatMap(clip => ['file', 'URL'].map(source => [
      `${clip.name} from a ${source}`,
      async () => {
        const unwanted = await record(browser, deferred, async page => {
          if (source === 'file') {
            await openFile(page, clip);
          } else {
            const url = new URL(`/native-requests/${clip.name}`, baseURL).href;
            await page.route(url, route => serveClip(route, clip));
            await openURL(page, url);
          }
          await playThrough(page);
        }, [WHILE_PLAYING, ...clip.allowed?.[source] ?? []]);
        console[unwanted.length ? 'error' : 'log'](`${unwanted.length ? 'FAIL' : 'PASS'} ${clip.name} from a ${source}`);
        for (const line of unwanted) console.error(`  requested ${line}`);
        failed ||= unwanted.length > 0;
      },
    ])), 4);

    // The same recorder on sources that need the deferred code. Without this, a check that had
    // stopped seeing requests would pass for good.
    await record(browser, deferred, async (page, unwanted) => {
      const url = new URL('/native-requests/control.m3u8', baseURL).href;
      await page.route(url, route => route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: '#EXTM3U\n' }));
      await openURL(page, url);
      await expectReasons(unwanted, ['HLS', 'hls.js']);
    });
    await record(browser, deferred, async (page, unwanted) => {
      await openFile(page, { name: 'control.mkv', mimeType: 'video/x-matroska', buffer: Buffer.from('not a video') });
      await expectReasons(unwanted, ['LightBird FFmpeg worker', '@ffmpeg/ffmpeg worker', 'FFmpeg core JS', 'FFmpeg core WASM']);
    });
    await record(browser, deferred, async (page, unwanted) => {
      const url = new URL('/native-requests/control.mpd', baseURL).href;
      await page.route(url, route => route.fulfill({ contentType: 'application/dash+xml', body: '<MPD/>' }));
      await openURL(page, url);
      await expectReasons(unwanted, ['DASH', 'Shaka Player']);
    });
    console.log('PASS controls: HLS, FFmpeg and DASH requests are noticed');
    assert(!failed, 'Native playback requested code or media it does not need. See docs/performance-gates.md');
  } finally {
    await browser.close();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { deferredPaths, unwantedReason };

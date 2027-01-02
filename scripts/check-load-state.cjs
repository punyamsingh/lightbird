'use strict';

/**
 * Checks in a real browser what the React player and the web component show while a video opens or
 * waits: nothing for a short wait, the right words for a long one, and an error at once. The unit
 * tests use a video element that only says what they tell it.
 *
 * A page keeps a trace of every change that reached a frame. Run against a production server that
 * serves this checkout's build.
 */

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join } = require('node:path');
const { readRecording } = require('./stream-server.cjs');
const { appURL, openPlayers, startSession } = require('./stream-players.cjs');

const DELAY = 500;
const video = readRecording('renewal-video.mp4');
const clip = Buffer.concat([video.init, ...video.segments]);
const mkv = readFileSync(join(__dirname, 'fixtures/consumer-dolby.mkv'));
const files = {
  'a.mp4': clip,
  'b.mp4': clip,
  'broken.mp4': Buffer.from('This is not a video. '.repeat(50)),
  'film.mkv': mkv,
  'stream.m3u8': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000,CODECS="vp09.00.10.08"\nvideo.m3u8',
  'video.m3u8': ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:2', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-MAP:URI="init.mp4"',
    ...video.durations.flatMap((duration, i) => [`#EXTINF:${duration.toFixed(3)},`, `${i}.m4s`]), '#EXT-X-ENDLIST'].join('\n'),
  'init.mp4': video.init,
  ...Object.fromEntries(video.segments.map((bytes, i) => [`${i}.m4s`, bytes])),
};

/**
 * A page with the React player of the built packages, for the props that the site does not set. It
 * comes from the server of this check: the site has no such page.
 */
async function buildReactPage() {
  const ui = join(__dirname, '../packages/ui');
  const fromUI = createRequire(join(ui, 'package.json'));
  const { build } = createRequire(fromUI.resolve('tsup'))('esbuild');
  const { outputFiles: [script] } = await build({
    stdin: {
      contents: `
        import { createElement } from 'react';
        import { createRoot } from 'react-dom/client';
        import { FeatureFlagsProvider, LightBirdPlayer } from './dist/index.js';
        const delay = new URLSearchParams(location.search).get('loading-delay');
        createRoot(document.querySelector('main'))
          .render(createElement(FeatureFlagsProvider, null, createElement(LightBirdPlayer, { loadingDelay: Number(delay) })));`,
      resolveDir: ui,
    },
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2022',
    define: { 'process.env': '{"NODE_ENV":"production"}' },
    // For magnet links, which are not opened here.
    external: ['webtorrent'],
    logLevel: 'error',
  });
  const style = readFileSync(join(ui, 'dist/styles.css'), 'utf8');
  return {
    'page.js': script.text,
    'page.html': `<!doctype html><html lang="en"><meta charset="utf-8"><title>React player</title><style>${style} main { height: 100vh }</style>
      <main></main><script type="module" src="page.js"></script></html>`,
  };
}

/** Holds what `isHeld` names until `release` is called. The React player names the addresses it opens "Stream 1" and so on. */
function holding(isHeld = () => true) {
  let release;
  let isReleased = false;
  const gate = new Promise(resolve => { release = resolve; });
  return {
    release: () => { isReleased = true; release(); },
    rule: async name => {
      if (!isReleased && isHeld(name)) await gate;
      return true;
    },
  };
}
const fromSegment = first => name => Number(/^(\d+)\.m4s$/.exec(name)?.[1] ?? -1) >= first;

/** Follows what is on screen. Runs in the page. */
function follow() {
  window.look = () => {
    const element = document.querySelector('lightbird-player')?.shadowRoot;
    const root = element ?? document;
    const text = (...selectors) => selectors.map(selector => root.querySelector(selector)?.textContent).find(Boolean) ?? '';
    const error = root.querySelector(element ? '[part=error]' : '[role=alert] h3 + p');
    return {
      wait: element ? text('.lb-loading p') : text('.animate-spin + p', '.lb-buffering span'),
      error: error && !error.hidden ? error.textContent : '',
      said: element ? text('.lb-loading p') : text('[data-testid=lb-announcer]').trim(),
      bar: !!root.querySelector('[role=progressbar]'),
    };
  };
  let last = '';
  window.startTrace = () => {
    last = '';
    window.trace = [];
    window.traceStart = performance.now();
  };
  window.startTrace();
  const frame = () => {
    const state = window.look();
    if (JSON.stringify(state) !== last) {
      last = JSON.stringify(state);
      window.trace.push({ at: Math.round(performance.now() - window.traceStart), ...state });
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

const players = {
  'web component': {
    async open(context, src, attributes = {}) {
      const page = await openPlayers(context, {});
      await page.evaluate(follow);
      await page.evaluate(([url, extra]) => {
        const player = document.createElement('lightbird-player');
        for (const [name, value] of Object.entries({ controls: '', muted: '', ...extra })) player.setAttribute(name, value);
        document.body.prepend(player);
        window.startTrace();
        player.src = url;
      }, [src, attributes]);
      return page;
    },
    change: (page, src) => page.evaluate(url => {
      window.startTrace();
      document.querySelector('lightbird-player').src = url;
    }, src),
  },
  'React player': {
    /** The player of the site, or one with another delay on a page of its own. */
    async open(context, src, { 'loading-delay': delay } = {}) {
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      await page.goto(delay ? `${this.page}?loading-delay=${delay}` : appURL, { waitUntil: 'domcontentloaded' });
      await page.evaluate(follow);
      await page.getByRole('button', { name: 'Open URL', exact: true }).click();
      await this.add(page, src);
      return page;
    },
    async add(page, src) {
      await page.getByRole('textbox', { name: 'Video URL' }).fill(src);
      await page.evaluate(() => window.startTrace());
      await page.getByRole('button', { name: 'Add video URL' }).click();
    },
    async change(page, src) {
      await this.add(page, src);
      await page.getByRole('button', { name: 'Play Stream 2', exact: true }).click();
    },
  },
};

/** Runs in the page: the video element of either player. */
const findVideo = () => (document.querySelector('lightbird-player')?.shadowRoot ?? document).querySelector('video');
async function main() {
  Object.assign(files, await buildReactPage());
  const session = await startSession(name => files[name]);
  const { address } = session;
  players['React player'].page = address('page.html');
  const checks = [];

  for (const [kind, player] of Object.entries(players)) {
    const check = (name, run) => checks.push({ name: `${kind}: ${name}`, run });
    const inVideo = (page, run, value) => page.evaluate(`((video, value) => (${run})(video, value))((${findVideo})(), ${JSON.stringify(value)})`);
    const until = (page, test) => page.waitForFunction(`(${test})((${findVideo})(), window.look())`);
    const hasPicture = page => until(page, element => element?.readyState >= 2 && !element.seeking);
    const waits = (page, text) => until(page, `(video, { wait }) => wait === ${JSON.stringify(text)}`);
    /** Two frames later, so that the trace has what belongs to the last change. */
    const readTrace = page => page.evaluate(() => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.trace)))));
    const waitsIn = trace => trace.map(({ wait }) => wait).filter((wait, i, all) => wait && wait !== all[i - 1]);
    const focused = page => page.evaluate(() => {
      const active = document.activeElement?.shadowRoot?.activeElement ?? document.activeElement;
      return active?.getAttribute('aria-label') ?? active?.textContent.trim();
    });
    const play = async page => {
      await hasPicture(page);
      await inVideo(page, element => { element.muted = true; return element.play(); });
    };
    /** No wait is on screen before the delay has passed, however slow the computer is. */
    const assertPatient = trace => {
      const first = trace.find(({ wait }) => wait);
      assert(!first || first.at >= DELAY - 20, `a wait showed after ${first?.at} ms`);
    };

    check('a fast MP4 and a short seek show nothing', async context => {
      // With a long delay, a busy computer cannot make the load a slow one, and any wait on screen is a flash.
      const page = await player.open(context, address('a.mp4'), { 'loading-delay': '5000' });
      const assertQuiet = trace => assert.deepEqual(waitsIn(trace), []);
      await play(page);
      assertQuiet(await readTrace(page));
      for (const time of [6, 2, 4]) {
        await page.evaluate(() => window.startTrace());
        await inVideo(page, (element, to) => { element.currentTime = to; }, time);
        await hasPicture(page);
        assertQuiet(await readTrace(page));
      }
      const { wait, error } = await page.evaluate(() => window.look());
      assert.deepEqual([wait, error], ['', '']);
    });

    check('a slow MP4 says so, and can be stopped and opened again', async context => {
      const access = holding();
      const src = address('a.mp4', access.rule);
      const page = await player.open(context, src);
      await waits(page, 'Loading video...');
      const trace = await readTrace(page);
      assertPatient(trace);
      assert.deepEqual(waitsIn(trace), ['Loading video...']);
      assert(trace.every(({ bar }) => !bar), 'nobody knows how far a download is');
      assert.equal(trace.at(-1).said, 'Loading video...');

      const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
      await cancel.focus();
      await page.waitForTimeout(300);
      assert.equal(await focused(page), 'Cancel', 'the focus stays while the video loads');
      await page.keyboard.press('Enter');
      await cancel.waitFor({ state: 'detached' }).catch(() => cancel.waitFor({ state: 'hidden' }));
      assert.equal(await inVideo(page, element => element?.hasAttribute('src') ?? false), false, 'the download has stopped');
      if (kind === 'React player') {
        assert.equal(await focused(page), 'Open video');
        access.release();
        await page.getByRole('button', { name: 'Expand Playlist' }).click();
        await page.getByRole('button', { name: 'Play Stream 1', exact: true }).click();
      } else {
        assert.equal(await focused(page), 'Retry playback');
        access.release();
        await page.keyboard.press('Enter');
      }
      await play(page);
      const after = await page.evaluate(() => window.look());
      assert.deepEqual([after.wait, after.error], ['', '']);
    });

    check('a cold MKV loads without an invented progress', async context => {
      const access = holding();
      const page = await player.open(context, address('film.mkv', access.rule));
      await waits(page, 'Loading video...');
      access.release();
      // The file has 2 seconds. The React player goes to its end for the picture, where playing would end at once.
      await until(page, (element, { wait }) => !wait && element.readyState >= 2 && !element.seeking && element.currentTime < 1);
      await play(page);
      await until(page, (element, { wait }) => element.currentTime > 0.3 && !wait);
      const trace = await readTrace(page);
      assertPatient(trace);
      assert.deepEqual(waitsIn(trace), ['Loading video...']);
      assert(trace.every(({ error, bar }) => !error && !bar), JSON.stringify(trace));
      if (kind === 'React player') assert(trace.some(({ said }) => said === 'Video ready'), 'the end of the wait is announced');
    });

    check('a stream says when it runs dry, and goes on after the server has recovered', async context => {
      let answer;
      let isDown = true;
      const answers = new Promise(resolve => { answer = resolve; });
      const src = address('stream.m3u8', async (name, from, response) => {
        if (!isDown || !fromSegment(7)(name)) return true;
        await answers;
        isDown = false;
        response.writeHead(503).end();
        return false;
      });
      const page = await player.open(context, src);
      await play(page);
      await inVideo(page, element => { element.playbackRate = 2; });
      await waits(page, 'Buffering...');
      const before = await readTrace(page);
      assert(before.every(({ error }) => !error), JSON.stringify(before));
      answer();
      await until(page, (element, { wait }) => element.currentTime > 7.3 && !wait);
      const trace = await readTrace(page);
      assert.deepEqual(waitsIn(trace).filter(wait => wait !== 'Loading video...'), ['Buffering...'], 'one wait, without a flicker');
      assert(trace.every(({ error }) => !error), JSON.stringify(trace));
    });

    check('a seek that has to wait for data says so', async context => {
      const access = holding(fromSegment(7));
      const page = await player.open(context, address('stream.m3u8', access.rule));
      // It plays, so the React player is done with its picture for the media controls.
      await play(page);
      await until(page, element => element.currentTime > 0.3 && element.currentTime < 3);
      await page.evaluate(() => window.startTrace());
      await inVideo(page, element => { element.currentTime = 7.5; });
      await waits(page, 'Seeking...');
      assertPatient(await readTrace(page));
      access.release();
      await until(page, (element, { wait }) => element.readyState >= 2 && !element.seeking && !wait);
    });

    check('another video right after a slow one shows nothing of it', async context => {
      const slow = holding();
      const page = await player.open(context, address('a.mp4', slow.rule));
      await player.change(page, address('b.mp4'));
      await play(page);
      const source = await inVideo(page, element => element.currentSrc);
      assert.match(source, /\/b\.mp4$/);
      slow.release();
      await until(page, element => element.currentTime > 1);
      const trace = await readTrace(page);
      // In the React player it takes a few clicks, so the first video may already say that it loads.
      if (kind === 'web component') assertPatient(trace);
      assert(waitsIn(trace).length <= 1, JSON.stringify(trace));
      const now = trace.at(-1);
      assert.deepEqual([now.wait, now.error], ['', '']);
      assert(trace.every(({ error }) => !error), JSON.stringify(trace));
      assert.equal(await inVideo(page, element => element.currentSrc), source);
    });

    /** Answers after the usual delay, so a player that ignores the setting shows a wait first. */
    const late = answer => () => new Promise(resolve => setTimeout(resolve, DELAY * 2, answer));
    for (const [what, src] of [['manifest', () => address('stream.m3u8', late(false))], ['file', () => address('broken.mp4', late(true))]]) {
      check(`the error of a ${what} shows at once, with a delay without end`, async context => {
        const page = await player.open(context, src(), { 'loading-delay': 'Infinity' });
        await until(page, (element, { error }) => error);
        await page.waitForTimeout(DELAY + 200);
        const { wait, error } = await page.evaluate(() => window.look());
        assert(error, 'the error stays');
        assert.equal(wait, '', 'nothing else is on top of it');
        assert.deepEqual(waitsIn(await readTrace(page)), [], 'a delay without end shows no wait');
      });
    }
  }

  // The React player takes a picture at 5 seconds for the media controls of the device.
  checks.push({
    name: 'React player: the picture for the media controls is part of loading',
    run: async context => {
      // Segment 4 reaches up to about 5 seconds, so either of the two can have the picture.
      const access = holding(fromSegment(4));
      const page = await players['React player'].open(context, address('stream.m3u8', access.rule));
      await page.waitForFunction(() => document.querySelector('video')?.seeking && window.look().wait);
      await page.waitForTimeout(DELAY * 2);
      access.release();
      await page.waitForFunction(() => document.querySelector('video').readyState >= 2 && !document.querySelector('video').seeking && !window.look().wait);
      const waits = (await page.evaluate(() => window.trace)).map(({ wait }) => wait);
      assert(!waits.includes('Seeking...'), 'the viewer did not seek');
      assert.equal(waits.slice(waits.indexOf('Loading video...')).filter(wait => !wait).length, 1, 'the loading screen does not flicker');
    },
  });

  // Only the React player opens files of the viewer.
  checks.push({
    name: 'React player: a local MKV opens with a cold media engine',
    run: async context => {
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      await page.route(/\/ffmpeg\//, async route => {
        await new Promise(resolve => setTimeout(resolve, 1000));
        await route.continue();
      });
      await page.goto(appURL, { waitUntil: 'domcontentloaded' });
      await page.evaluate(follow);
      await page.locator('input[aria-label="Open video files"]').setInputFiles({ name: 'film.mkv', mimeType: 'video/x-matroska', buffer: mkv });
      await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2 && !window.look().wait);
      const trace = await page.evaluate(() => window.trace);
      assert(trace.every(({ error, bar, wait }) => !error && !bar && ['', 'Loading video...'].includes(wait)), JSON.stringify(trace));
    },
  });

  await session.run(checks);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

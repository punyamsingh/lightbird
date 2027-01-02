'use strict';

/**
 * Plays ordinary files, direct addresses and DASH in both players, and checks that a slow connection,
 * a slow device and sound that cannot be decoded are told apart, and that short waits are not reported.
 *
 * Only the slow device is not real: the page is told that the browser dropped most of the frames.
 * A server that serves this checkout's production build has to run.
 */

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { dashFile, indexed } = require('./dash-streams.cjs');
const { playerReady } = require('./open-app.cjs');
const { readRecording } = require('./stream-server.cjs');
const { appURL, openPlayers, reaches, startSession } = require('./stream-players.cjs');

const fixture = name => readFileSync(join(__dirname, 'fixtures', name));
/** Chromium hands on what it loads in blocks of 32 KB, so each second of the film gets one and a half. */
const SECOND = 48 * 1024;
/** The recording twice, as 16 seconds. The index lets the browser start before it has the whole file. */
function makeFilm() {
  const { init, segments, ticks, timescale } = readRecording('renewal-video.mp4');
  const length = ticks.at(-1) - ticks[0];
  const later = ticks.map(tick => tick + length);
  const fragments = [0, length].flatMap(shift => segments.map(segment => {
    const bytes = Buffer.from(segment);
    const time = bytes.indexOf('tfdt') + 4;
    if (bytes[time]) bytes.writeBigUInt64BE(bytes.readBigUInt64BE(time + 4) + BigInt(shift), time + 4);
    else bytes.writeUInt32BE(bytes.readUInt32BE(time + 4) + shift, time + 4);
    const filler = Buffer.alloc(SECOND - bytes.length);
    filler.writeUInt32BE(filler.length);
    filler.write('free', 4, 'latin1');
    return Buffer.concat([bytes, filler]);
  }));
  return indexed({ init, timescale, segments: fragments, ticks: [...ticks.slice(0, -1), ...later] }).file;
}
const files = { 'film.mp4': makeFilm(), 'dolby.mp4': fixture('dolby-audio.mp4') };
const NETWORK = /connection is too slow/;
const DEVICE = /cannot decode the video fast enough/;
const NO_SOUND = /cannot play the Dolby Digital \(AC-3\) audio/;

/** A connection of `rate` bytes a second, which sends the first seconds at once, so that there is something to start with. */
const paced = rate => {
  let ready = 3 * SECOND;
  return async (name, from, response) => {
    const body = files[name];
    response.writeHead(206, {
      'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': body.length - from,
      'Content-Range': `bytes ${from}-${body.length - 1}/${body.length}`,
    });
    for (let at = from; at < body.length && !response.destroyed;) {
      const size = ready || Math.ceil(rate / 10);
      ready = 0;
      response.write(body.subarray(at, at + size));
      at += size;
      await delay(100);
    }
    response.end();
    return false;
  };
};

/** The browser says that it dropped four of five frames, 30 in each second. */
const dropFrames = context => context.addInitScript(() => {
  HTMLVideoElement.prototype.getVideoPlaybackQuality = function () {
    const totalVideoFrames = Math.round(this.currentTime * 30);
    return { totalVideoFrames, droppedVideoFrames: Math.round(totalVideoFrames * 0.8), corruptedVideoFrames: 0, creationTime: 0 };
  };
});

/** What the web component tells the viewer, or '' for nothing. */
const notice = page => page.evaluate(() => {
  const element = window.players.film.player.shadowRoot.querySelector('.lb-notice');
  return element.hidden ? '' : element.textContent;
});
async function shows(page, read, pattern, timeout = 30000) {
  const deadline = Date.now() + timeout;
  for (let text = await read(page); !pattern.test(text); text = await read(page)) {
    assert(Date.now() < deadline, `expected ${pattern}, and the last message was "${text}"`);
    await delay(100);
  }
}
/** Keeps what the web component tells the viewer from now on, as a message can go away again. */
const recordNotices = page => page.evaluate(() => {
  const element = window.players.film.player.shadowRoot.querySelector('.lb-notice');
  window.notices = [];
  new MutationObserver(() => { if (!element.hidden) window.notices.push(element.textContent); })
    .observe(element, { attributes: true, childList: true, characterData: true, subtree: true });
});
const notices = page => page.evaluate(() => window.notices);

/** Opens the player of the app. Its messages are toasts. */
async function openApp(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(appURL, { waitUntil: 'domcontentloaded' });
  await playerReady(page);
  return page;
}
const toast = page => page.evaluate(() => document.querySelector('li[data-state=open]')?.textContent ?? '');
async function openURL(page, url) {
  await page.getByRole('button', { name: 'Open URL', exact: true }).click();
  await page.getByRole('textbox', { name: 'Video URL' }).fill(url);
  await page.getByRole('button', { name: 'Add video URL' }).click();
  await play(page);
}
async function play(page) {
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
  await page.evaluate(() => document.querySelector('video').play());
}
const scripts = page => {
  const loaded = [];
  page.on('request', request => { if (request.resourceType() === 'script') loaded.push(request.url()); });
  return loaded;
};

async function main() {
  const { address, run } = await startSession(name => files[name] ?? dashFile(name));
  const checks = [];
  const check = (name, test) => checks.push({ name, run: test });
  /** `id` is null, as one makes the element open a plain address through the core player. */
  const openElement = (context, src, options = {}) => openPlayers(context, { film: { src, id: null, ...options } });

  // The slowest goes first, so that it does not run on its own at the end.
  check('element: a DASH stream that loads too slowly, until the connection is better', async context => {
    let slow = true;
    const page = await openElement(context, address('live.mpd', async name => {
      if (slow && /\d\.m4s$/.test(name)) await delay(2500);
      return true;
    }));
    await shows(page, notice, NETWORK);
    slow = false;
    await shows(page, notice, /^$/);
  });

  check('app: an address that loads too slowly', async context => {
    const page = await openApp(context);
    await openURL(page, address('film.mp4', paced(SECOND * 0.4)));
    await shows(page, toast, NETWORK);
  });

  check('app: an address on a device that is too slow', async context => {
    await dropFrames(context);
    const page = await openApp(context);
    await openURL(page, address('film.mp4'));
    await shows(page, toast, DEVICE);
  });

  check('app: a file on a device that is too slow', async context => {
    await dropFrames(context);
    const page = await openApp(context);
    await page.getByLabel('Open video files').setInputFiles({ name: 'film.mp4', mimeType: 'video/mp4', buffer: files['film.mp4'] });
    await play(page);
    await shows(page, toast, DEVICE);
  });

  check('app: a file with sound that nothing here decodes', async context => {
    // With the media engine there would be sound.
    await context.route('**/ffmpeg/**', route => route.abort());
    const page = await openApp(context);
    const decodes = await page.evaluate(() => document.createElement('video').canPlayType('audio/mp4; codecs="ac-3"') !== '');
    await page.getByLabel('Open video files').setInputFiles({ name: 'dolby.mp4', mimeType: 'video/mp4', buffer: files['dolby.mp4'] });
    await play(page);
    if (!decodes) return shows(page, toast, NO_SOUND);
    await page.waitForFunction(() => document.querySelector('video').ended);
    assert.equal(await toast(page), '');
  });

  for (const [what, rate] of [['loads too slowly', SECOND * 0.4], ['stops loading', 0]]) check(`element: an address that ${what}`, async context => {
    // With `autoplay` the browser would wait until the rest can be played without a stop.
    const page = await openElement(context, address('film.mp4', paced(rate)), { autoplay: false });
    await page.waitForFunction(() => window.players.film.video.readyState >= 2);
    await page.evaluate(() => window.players.film.video.play());
    await shows(page, notice, NETWORK);
  });

  check('element: an address on a device that is too slow', async context => {
    await dropFrames(context);
    const page = await openElement(context, address('film.mp4'));
    await shows(page, notice, DEVICE);
  });

  check('element: an address that plays smoothly needs nothing of the core', async context => {
    const page = await openElement(context, address('film.mp4'), { autoplay: false });
    await recordNotices(page);
    await delay(500);
    const loaded = scripts(page);
    await page.evaluate(() => window.players.film.video.play());
    await page.waitForFunction(() => window.players.film.video.ended, null, { timeout: 30000 });
    assert.deepEqual(loaded, []);
    assert.deepEqual(await notices(page), []);
  });

  check('element: one short wait and a seek are not reported', async context => {
    let held = false;
    const page = await openElement(context, address('vod.mpd', async name => {
      if (/^video-4|^small-4/.test(name) && !held) {
        held = true;
        await delay(3500);
      }
      return true;
    }));
    await recordNotices(page);
    await reaches(page, 'film', 5);
    assert(held);
    await page.evaluate(() => { window.players.film.video.currentTime = 1; });
    await page.waitForFunction(() => window.players.film.video.ended, null, { timeout: 30000 });
    assert.deepEqual(await notices(page), []);
  });

  check('element: a DASH stream on a device that is too slow', async context => {
    await dropFrames(context);
    const page = await openElement(context, address('vod.mpd'));
    await shows(page, notice, DEVICE);
  });

  await run(checks);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

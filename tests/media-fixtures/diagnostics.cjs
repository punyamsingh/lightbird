'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFile } = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');

/** How far the recorder may be from a second clock on the same events, in milliseconds. */
const TOLERANCE_MS = 50;

/** Saves the recording the way a viewer does, and returns it. Needs the wide layout. */
async function saveDiagnostics(page, timeout = 30000, recordingTimeout = timeout) {
  // The controls hide while a video plays, until the pointer moves over it.
  await page.evaluate(() => document.querySelector('video').dispatchEvent(
    new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })));
  // A player too narrow for all its controls keeps the settings under "More controls".
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  const more = page.getByRole('button', { name: 'More controls', exact: true });
  await settings.or(more).first().waitFor({ timeout });
  if (await more.isVisible()) await more.click({ timeout });
  await settings.click({ timeout });
  await page.getByRole('button', { name: 'Video information', exact: true }).click({ timeout });
  const save = page.getByRole('button', { name: 'Save diagnostics', exact: true });
  await save.waitFor({ timeout: recordingTimeout });
  const [download] = await Promise.all([page.waitForEvent('download', { timeout }), save.click({ timeout })]);
  const report = JSON.parse(await readFile(await download.path(), 'utf8'));
  await page.keyboard.press('Escape');
  await save.waitFor({ state: 'hidden' });
  return report;
}

async function openPlayer(browser, appURL) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.setDefaultTimeout(30000);
  await page.goto(appURL, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open video', exact: true }).waitFor();
  return page;
}

async function openFile(page, name, buffer) {
  await page.getByLabel('Open video files').setInputFiles({ name, mimeType: 'video/mp4', buffer });
  await page.waitForFunction(() => document.querySelector('video').readyState >= 2);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('video').currentTime > 0.5);
}

/** Events of these types, in order. The ones in between, such as `pause`, depend on the browser. */
const only = (events, ...types) => events.filter(({ type }) => types.includes(type));
const near = (actual, expected, what) =>
  assert(Math.abs(actual - expected) <= TOLERANCE_MS, `${what}: recorded ${actual} ms, expected ${expected} ms`);

/**
 * Holds the last two segments back, so that playback has to stall at the sixth second, and
 * compares the recording with the events that the page itself sees.
 */
async function checkFaultTimeline(browser, appURL, url, file) {
  const page = await openPlayer(browser, appURL);
  let release;
  const released = new Promise(resolve => { release = resolve; });
  try {
    await page.route(/\/hls\/(low|high)\/[67]\.ts$/, async route => {
      await released;
      await route.continue();
    });
    await page.locator('video').evaluate(video => {
      window.seen = [];
      for (const type of ['waiting', 'playing', 'seeking', 'seeked']) {
        video.addEventListener(type, () => window.seen.push({ type, at: performance.now(), seeking: video.seeking }));
      }
    });
    await page.getByRole('button', { name: 'Open URL', exact: true }).click();
    await page.getByRole('textbox', { name: 'Video URL' }).fill(url + '/range/hls/master.m3u8?token=private-fixture');
    await page.getByRole('button', { name: 'Add video URL' }).click();
    // The player takes its artwork at the fifth second, and goes back.
    await page.waitForFunction(() => window.seen.filter(({ type }) => type === 'seeked').length === 2);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('video').currentTime > 1);

    await page.evaluate(() => { window.seen.length = 0; document.querySelector('video').currentTime = 4.5; });
    await page.waitForFunction(() => window.seen.some(({ type }) => type === 'seeked'));
    await page.waitForFunction(() => window.seen.some(({ type, seeking }) => type === 'waiting' && !seeking));
    await delay(700);
    release();
    await page.waitForFunction(() => {
      const stalled = window.seen.findIndex(({ type, seeking }) => type === 'waiting' && !seeking);
      return window.seen.slice(stalled).some(({ type }) => type === 'playing');
    });
    const seen = await page.evaluate(() => window.seen);

    // Paused, so that the short clip does not end while the menu is open.
    const width = await page.evaluate(() => {
      const video = document.querySelector('video');
      video.pause();
      return video.videoWidth;
    });
    await page.getByRole('button', { name: 'Quality', exact: true }).click();
    await page.getByRole('dialog', { name: 'Quality', exact: true })
      .getByRole('radio', { name: width === 320 ? /^90p/ : /^180p/ }).click();
    await page.keyboard.press('Escape');
    // A paused video keeps its size until it draws a frame of the new rendition. Chromium does not
    // always draw one after a seek, even with that rendition loaded, so seek until it does.
    await page.waitForFunction(before => {
      const video = document.querySelector('video');
      if (video.videoWidth !== before) return true;
      if (!video.seeking) video.currentTime = video.currentTime === 2.25 ? 2.5 : 2.25;
      return false;
    }, width, { polling: 500 });
    await page.getByRole('button', { name: 'Close video', exact: true }).click();
    await openFile(page, 'private-fixture.mp4', file);
    // At its end, the next video in the playlist would start, which is a session too.
    await page.evaluate(() => document.querySelector('video').pause());

    const report = await saveDiagnostics(page);
    assert.equal(report.version, 1);
    assert.equal(report.sessions.length, 2, 'each video is a session');
    const [stream, local] = report.sessions;
    assert(!/private-fixture|https?:|127\.0\.0\.1|blob:/.test(JSON.stringify(report)), 'the file must not name the media');

    assert.deepEqual(stream.path, { engine: 'hls.js', audioDecoder: 'browser' });
    assert.equal(stream.active, false);
    assert.deepEqual(stream.events.map(({ sequence }) => sequence), stream.events.map((_, index) => index));
    assert(stream.events.every(({ at }, index) => !index || at >= stream.events[index - 1].at), 'times never go back');
    assert.deepEqual([stream.events[0].type, stream.events.at(-1).type], ['session_start', 'session_end']);
    assert.equal(stream.events.at(-1).reason, 'closed');

    const played = stream.events.findIndex(({ type }) => type === 'playing');
    assert(stream.events.findIndex(({ type }) => type === 'first_frame') < played, 'the first frame is there before Play');
    // hls.js can move the position a little when it starts, so look from the seek to 4.5 seconds on.
    const fromSeek = stream.events.slice(stream.events.findIndex(({ type, mediaTime }) =>
      type === 'seek_start' && mediaTime === 4.5));
    const [seekEnd] = only(fromSeek, 'seek_end');
    const [stall] = only(fromSeek, 'stall_end');
    const order = only(fromSeek, 'seek_start', 'seek_end', 'stall_start', 'stall_end');
    const timeline = stream.events.map(({ at, mediaTime, type }) => `${at} ms, at ${mediaTime} s: ${type}`).join('\n');
    assert.deepEqual(order.slice(0, 4).map(({ type }) => type), ['seek_start', 'seek_end', 'stall_start', 'stall_end'], timeline);

    const at = type => seen.find(event => event.type === type).at;
    near(seekEnd.durationMs, at('seeked') - at('seeking'), 'seek');
    const waiting = seen.findIndex(({ type, seeking }) => type === 'waiting' && !seeking);
    const resumed = seen.slice(waiting).find(({ type }) => type === 'playing');
    near(stall.durationMs, resumed.at - seen[waiting].at, 'stall');
    assert(stall.durationMs >= 700, 'the stall lasts at least as long as the segments were held back');
    assert.deepEqual([stall.cause, stall.recovered], ['network', true]);

    const qualities = only(stream.events, 'quality_change');
    assert(qualities.length >= 2, 'the first quality and the one that was chosen');
    assert.equal(qualities.at(-1).to.automatic, false);
    assert(qualities.at(-1).sequence > stall.sequence);

    assert.equal(local.active, true);
    assert.deepEqual(local.path, { engine: 'native', audioDecoder: 'browser' });
    assert.equal(local.unavailable.quality, 'player');
    for (const { metrics } of report.sessions) {
      assert(metrics.startupMs > 0);
      assert(metrics.totalFrames > 0);
    }
    console.log('Diagnostics timeline', { startupMs: stream.metrics.startupMs, seekMs: seekEnd.durationMs, stallMs: stall.durationMs });
  } finally {
    release();
    await page.close();
  }
}

/** Chromium has no Dolby decoder here, so LightBird decodes the sound of this copy. */
async function checkDecoderPath(browser, appURL, mkv) {
  const dolby = execFileSync(process.env.FFMPEG || 'ffmpeg', [
    '-v', 'error', '-i', 'pipe:0', '-map', '0:v', '-map', '0:a:0', '-c:v', 'copy', '-c:a', 'ac3', '-f', 'matroska', 'pipe:1',
  ], { input: mkv, maxBuffer: 64 * 1024 ** 2 });
  const page = await openPlayer(browser, appURL);
  try {
    await openFile(page, 'dolby.mkv', dolby);
    // The decoder opens in the background, and takes over the sound once it is ready.
    let session;
    for (let attempt = 0; attempt < 20 && session?.path.audioDecoder !== 'media-engine'; attempt++) {
      if (attempt) await delay(250);
      [session] = (await saveDiagnostics(page)).sessions;
    }
    assert.equal(session.backend, 'mkv');
    assert.deepEqual(session.path, { engine: 'native', audioDecoder: 'media-engine' });
    assert(!('audioDecoder' in session.unavailable));
    console.log('Diagnostics name the decoder of Dolby audio', session.metrics);
  } finally {
    await page.close();
  }
}

async function checkDiagnostics(browser, appURL, url) {
  const [mp4, mkv] = await Promise.all(['native.mp4', 'tracks.mkv'].map(async name =>
    Buffer.from(await (await fetch(`${url}/range/${name}`)).arrayBuffer())));
  await checkFaultTimeline(browser, appURL, url, mp4);
  await checkDecoderPath(browser, appURL, mkv);
}

module.exports = { checkDiagnostics, saveDiagnostics };

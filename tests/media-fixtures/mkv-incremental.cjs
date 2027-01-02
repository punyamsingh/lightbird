'use strict';

const assert = require('node:assert/strict');
const { playerReady } = require('../../scripts/open-app.cjs');
const { withRefusedMkv } = require('./mkv-remux.cjs');
const { playerControls } = require('./safari.cjs');

/** Seeks, and waits until the picture of that moment shows. */
async function seekTo(page, seconds) {
  const shown = await page.evaluate(time => new Promise(resolve => {
    const video = document.querySelector('video');
    video.requestVideoFrameCallback((_now, { mediaTime }) => resolve(mediaTime));
    video.currentTime = time;
  }), seconds);
  assert(Math.abs(shown - seconds) < 0.1, `a seek to ${seconds} showed the frame at ${shown}`);
}

const playsPast = (page, seconds) =>
  page.waitForFunction(time => document.querySelector('video').currentTime > time, seconds);

/** The picture has the same colours piece by piece as when the browser reads the file. Resolves to their matrix. */
async function checkColours(browser, appURL, source, watch) {
  return withRefusedMkv(browser, appURL, source, { watch }, async (page, video) => {
    const { matrix, difference, shown } = await video.evaluate(async (pieces, source) => {
      const pixels = element => {
        const context = new OffscreenCanvas(64, 36).getContext('2d');
        context.drawImage(element, 0, 0, 64, 36);
        return context.getImageData(0, 0, 64, 36).data;
      };
      // `seeked` can still be that of an earlier seek, and can come before the picture.
      const seek = element => new Promise(resolve => {
        const look = (_now, { mediaTime }) => {
          if (Math.abs(mediaTime - 1) < 0.1) resolve();
          else element.requestVideoFrameCallback(look);
        };
        element.requestVideoFrameCallback(look);
        element.currentTime = 1;
      });
      const frameOf = element => {
        const frame = new VideoFrame(element);
        const { timestamp, colorSpace: { matrix } } = frame;
        frame.close();
        return { time: timestamp / 1e6, matrix };
      };
      const file = document.createElement('video');
      // Not a File, which the browser is kept from reading here.
      file.src = URL.createObjectURL(await (await fetch(source)).blob());
      await new Promise((resolve, reject) => { file.onloadeddata = resolve; file.onerror = () => reject(file.error); });
      await Promise.all([pieces, file].map(seek));
      const { time, matrix } = frameOf(file);
      const expected = pixels(file);
      const difference = pixels(pieces).reduce((sum, value, i) => sum + Math.abs(value - expected[i]), 0) / expected.length;
      return { matrix, difference, shown: [frameOf(pieces).time, time] };
    }, source);
    assert(Math.abs(shown[0] - shown[1]) < 0.02, `${source} should show the same frame piece by piece, but they are at ${shown.join(' and ')}`);
    assert(difference < 1, `${source} should have the same colours piece by piece, but they are ${difference.toFixed(2)} off`);
    return matrix;
  });
}

/** MKV files in a browser that decodes the picture but does not read the file. */
async function checkMkvIncremental(browser, appURL, url) {
  const converted = [];
  const watch = page => page.on('request', request => {
    if (/ffmpeg-core/.test(request.url())) converted.push(request.url());
  });

  await withRefusedMkv(browser, appURL, `${url}/range/tracks.mkv`, { watch }, async (page, video) => {
    const state = () => video.evaluate(element => ({ src: element.src, time: element.currentTime, paused: element.paused }));
    assert(await video.evaluate(element => fetch(element.src).then(() => false, () => true)), 'the video should not be one file');
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await playsPast(page, 0.5);

    // The keyboard, as with any other video.
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Space');
    await page.waitForFunction(() => document.querySelector('video').paused);
    for (const time of [3, 0.5, 2.5, 1]) await seekTo(page, time);
    await page.keyboard.press('Space');
    await playsPast(page, 1.2);

    // Slow enough not to reach the end while the menu is used.
    await video.evaluate(element => { element.playbackRate = 0.1; });
    const before = await state();
    await page.getByRole('button', { name: 'Audio track', exact: true }).click();
    await page.getByRole('radio', { name: 'Alternate Spanish', exact: true }).click();
    await page.getByRole('radio', { name: 'Alternate Spanish', exact: true, checked: true }).waitFor();
    await page.waitForFunction(() => {
      const video = document.querySelector('video');
      return video.readyState >= 3 && !video.paused;
    });
    assert.equal((await state()).src, before.src, 'a new audio track should not start the picture anew');
    assert((await state()).time >= before.time - 0.1, 'a new audio track should go on at the same time');
    assert.equal(await video.evaluate(element => element.playbackRate), 0.1, 'a new audio track should keep the speed');
    await page.keyboard.press('Escape');
    await video.evaluate(element => element.pause());

    await page.getByRole('button', { name: 'Subtitles', exact: true }).click();
    await page.getByRole('radio', { name: 'Styled text', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Chapters', exact: true }).click();
    await page.getByRole('dialog', { name: 'Chapters', exact: true }).getByRole('button', { name: /End/ }).waitFor();
    await page.keyboard.press('Escape');

    // A picture of the moment under the pointer, from a second element.
    const bar = await page.getByRole('slider', { name: /seek/i }).first().boundingBox();
    await page.mouse.move(bar.x + bar.width * 0.7, bar.y + bar.height / 2);
    await page.locator('img[src^="data:image/jpeg"]').first().waitFor();
  });

  await withRefusedMkv(browser, appURL, `${url}/range/tracks.mkv`, { watch }, async (page, video) => {
    // Another file while this one is still being read.
    const first = await video.evaluate(element => element.src);
    const response = await fetch(`${url}/range/video-only.mkv`);
    await page.getByLabel('Open video files').first().setInputFiles({
      name: 'video-only.mkv', mimeType: 'video/x-matroska', buffer: Buffer.from(await response.arrayBuffer()),
    });
    await page.getByRole('button', { name: /video-only\.mkv/ }).first().click().catch(() => {});
    await page.waitForFunction(source => {
      const video = document.querySelector('video');
      return video.src !== source && video.readyState >= 2 && video.videoWidth === 320;
    }, first);
    assert.equal(await video.evaluate(element => element.error), null);
  });

  await withRefusedMkv(browser, `${appURL}/playground`, null, { watch }, async page => {
    await checkElement((run, ...args) => page.evaluate(([code, values]) => (0, eval)(`(${code})`)(...values), [String(run), args]), url);
  });

  // A browser that does not answer is not waited for.
  await withRefusedMkv(browser, appURL, `${url}/range/tracks.mkv`, { silent: true, watch }, async (page, video) => {
    assert(await video.evaluate(element => element.videoWidth > 0), 'the picture should show');
    const waited = await page.evaluate(() => window.mkvStreamedAt - window.mkvOpenedAt);
    assert(waited > 0 && waited < 10000, `a slow answer of the browser should not hold up the video for ${Math.round(waited)} ms`);
  });

  await checkColours(browser, appURL, `${url}/range/tracks.mkv`, watch);
  assert.equal(await checkColours(browser, appURL, `${url}/range/colours.mkv`, watch), 'smpte170m', 'the file should name its colours');

  // Chromium has no HEVC decoder, and another container would not give it one.
  await withRefusedMkv(browser, appURL, null, { watch }, async page => {
    await playerReady(page);
    const response = await fetch(`${url}/range/hevc.mkv`);
    await page.getByLabel('Open video files').setInputFiles({
      name: 'hevc.mkv', mimeType: 'video/x-matroska', buffer: Buffer.from(await response.arrayBuffer()),
    });
    await page.getByText('This video could not be displayed. Try a version encoded as H.264 MP4.').first().waitFor();
  });
  assert.deepEqual(converted, [], 'no file should be converted');
  console.log('MKV files played piece by piece in the React player and in the element');
}

/** The element of the playground. Also used in Safari, which reads no MKV files itself. */
async function checkElement(evaluate, url) {
  await evaluate(() => {
    [...document.querySelectorAll('[aria-label="Integration target"] button')]
      .find(button => button.textContent.trim() === 'Web Component').click();
  });
  const { waitFor } = playerControls(evaluate);
  await waitFor('the player', ({ controls }) => controls);
  const source = `${url}/range/tracks.mkv`;
  await evaluate(src => {
    const player = document.querySelector('lightbird-player');
    player.mediaElement.muted = true;
    player.setAttribute('src', src);
  }, source);
  await waitFor('the first frame', state => state.source === source && state.ready >= 2 && !state.error);
  await evaluate(() => document.querySelector('lightbird-player').mediaElement.play());
  await waitFor('playback', ({ time }) => time > 0.5);
  for (const time of [3, 1]) {
    await evaluate(seconds => { document.querySelector('lightbird-player').mediaElement.currentTime = seconds; }, time);
    await waitFor(`playback from ${time}`, state => state.time > time + 0.2 && state.time < time + 2 && state.ready >= 3);
  }
}

module.exports = { checkMkvIncremental, checkElement };

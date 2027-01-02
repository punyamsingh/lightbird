'use strict';

const assert = require('node:assert/strict');

/** The parts of the canvas with the colour of the line, of the sign and of the picture subtitle, as shares of its size. */
function drawn(canvas) {
  const { width, height } = canvas;
  const box = { left: Infinity, top: Infinity, right: 0, bottom: 0 };
  const found = { line: { ...box }, sign: { ...box }, picture: { ...box } };
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  for (let i = 0; i < data.length; i += 4) {
    const [red, green, blue, alpha] = data.subarray(i, i + 4);
    if (alpha < 200 || red < 200) continue;
    const name = green > 200 && blue < 60 ? 'line' : green < 60 && blue > 200 ? 'sign' : green > 200 && blue > 200 ? 'picture' : null;
    if (!name) continue;
    const x = (i / 4 % width) / width;
    const y = Math.floor(i / 4 / width) / height;
    const area = found[name];
    Object.assign(area, {
      left: Math.min(area.left, x), right: Math.max(area.right, x), top: Math.min(area.top, y), bottom: Math.max(area.bottom, y),
    });
  }
  // After a resize, the next frame has the new drawing.
  const fits = width === Math.round(canvas.clientWidth * devicePixelRatio) && height === Math.round(canvas.clientHeight * devicePixelRatio);
  return { ...found, fits, label: canvas.getAttribute('aria-label') };
}

const isEmpty = ({ line, sign, picture, label }) => line.right === 0 && sign.right === 0 && picture.right === 0 && label === null;

async function waitForDrawing(canvas, expected) {
  let state;
  for (const deadline = Date.now() + 10000; Date.now() < deadline;) {
    state = await canvas.evaluate(drawn);
    if (expected(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`The drawn subtitles are not as expected: ${JSON.stringify(state)}`);
}

/** The box of something in the 320x180 picture of the video, also when there are bars around it. */
async function inVideo(canvas, { left, right, top, bottom }) {
  const size = await canvas.evaluate(element => ({ width: element.clientWidth, height: element.clientHeight }));
  const scale = Math.min(size.width / 320, size.height / 180);
  const x = share => (share * size.width - (size.width - 320 * scale) / 2) / scale;
  const y = share => (share * size.height - (size.height - 180 * scale) / 2) / scale;
  return { left: x(left), right: x(right), top: y(top), bottom: y(bottom) };
}

/** The picture subtitle is the word of bitmap-caption.cjs, shown from 1 to 3 seconds. */
async function checkPicture(canvas, video) {
  await pauseAt(video, 2);
  const { picture } = await waitForDrawing(canvas, ({ line, sign, picture, fits, label }) =>
    fits && picture.right > 0 && line.right === 0 && sign.right === 0 && label === 'Subtitle shown as a picture');
  const box = await inVideo(canvas, picture);
  for (const [side, wanted] of Object.entries({ left: 142, right: 178, top: 144, bottom: 172 })) {
    assert(Math.abs(box[side] - wanted) <= 3, `${side} of the picture is at ${box[side].toFixed(1)}, not ${wanted}`);
  }
  await pauseAt(video, 3.5);
  await waitForDrawing(canvas, isEmpty);
  await pauseAt(video, 1.5);
  await waitForDrawing(canvas, ({ picture }) => picture.right > 0);
}

/** The sign is at the top left and the line at the bottom centre of a 16:9 picture, also when there are bars around it. */
async function checkPlaces(canvas) {
  const { line, sign } = await waitForDrawing(canvas, ({ line, sign, fits, label }) =>
    fits && line.right > 0 && sign.right > 0 && label?.includes('Fixture line') && label.includes('Fixture sign'));
  const [lineBox, signBox] = [await inVideo(canvas, line), await inVideo(canvas, sign)];
  const near = (actual, wanted, by, name) =>
    assert(Math.abs(actual - wanted) <= by, `${name} is at ${actual.toFixed(1)}, not ${wanted}`);
  near(signBox.left, 16, 4, 'left of the sign');
  near(signBox.top, 9, 8, 'top of the sign');
  near((lineBox.left + lineBox.right) / 2, 160, 4, 'middle of the line');
  near(lineBox.bottom, 180 - 12, 8, 'bottom of the line');
  assert(lineBox.right - lineBox.left > 60, 'the line is too small');
}

const pauseAt = (video, seconds) => video.evaluate((element, time) => { element.pause(); element.currentTime = time; }, seconds);

/** `choose(name)` selects from the Subtitles menu of the React player. */
async function checkReactMkv(page, video, choose) {
  const canvas = page.locator('.lb-styled-subtitles');
  const plain = page.locator('.lb-video-surface').getByText('Fixture plain', { exact: true });
  await pauseAt(video, 2);
  await choose(/^Plain/);
  await plain.waitFor();
  await choose(/^Styled/);
  await plain.waitFor({ state: 'detached' });
  await checkPlaces(canvas);

  await page.setViewportSize({ width: 1500, height: 500 });
  await checkPlaces(canvas);
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('f');
  await page.waitForFunction(() => document.fullscreenElement);
  await checkPlaces(canvas);
  await page.keyboard.press('f');
  await page.waitForFunction(() => !document.fullscreenElement);

  await pauseAt(video, 3.5);
  await waitForDrawing(canvas, isEmpty);
  await video.evaluate(element => { element.playbackRate = 2; });
  await pauseAt(video, 1.5);
  await checkPlaces(canvas);
  await choose('Off');
  await waitForDrawing(canvas, isEmpty);
  await choose(/^Styled/);
  await checkPlaces(canvas);

  await choose(/^Bitmap/);
  await checkPicture(canvas, video);
  await choose(/^Styled/);
  await checkPlaces(canvas);

  // Two seconds later, the cues from 1 to 3 seconds show from 3 to 5. They keep their own style.
  const dialog = page.getByRole('dialog', { name: 'Subtitles' });
  const openSettings = async () => {
    await page.getByRole('button', { name: 'Subtitles', exact: true }).click();
    await dialog.getByRole('button', { name: 'Subtitle settings' }).click();
  };
  const closeSettings = async () => {
    await page.keyboard.press('Escape');
    // A toast takes the first Escape.
    await dialog.waitFor({ state: 'hidden', timeout: 2000 }).catch(() => page.keyboard.press('Escape'));
    await dialog.waitFor({ state: 'hidden' });
  };
  await openSettings();
  await dialog.getByRole('spinbutton', { name: 'Timing in seconds' }).fill('2');
  await closeSettings();
  await waitForDrawing(canvas, isEmpty);
  await pauseAt(video, 3.5);
  await checkPlaces(canvas);
  // The viewer can have their text in the same style as that of other subtitles.
  await openSettings();
  await dialog.getByRole('checkbox', { name: /Replace the style/ }).click();
  await waitForDrawing(canvas, isEmpty);
  await page.locator('.lb-captions').getByText('Fixture line').waitFor();
  await dialog.getByRole('button', { name: 'Reset style and position' }).click();
  await dialog.getByRole('button', { name: 'Reset timing' }).click();
  await closeSettings();
  await pauseAt(video, 1.5);
  await checkPlaces(canvas);
}

/** The subtitles of a TV recording, whose times do not begin at zero. */
async function checkReactTs(page, video, choose) {
  await choose(/English/);
  await checkPicture(page.locator('.lb-styled-subtitles'), video);
}

async function checkReactMp4(page, video, choose) {
  const line = page.locator('.lb-video-surface').getByText('Fixture plain', { exact: true });
  await pauseAt(video, 2);
  await choose(/Track 1/);
  await line.waitFor();
  await pauseAt(video, 3.5);
  await line.waitFor({ state: 'detached' });
  await pauseAt(video, 1.5);
  await line.waitFor();
  await choose('Off');
  await line.waitFor({ state: 'detached' });
}

async function checkElementMkv(browser, appURL, url) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  page.setDefaultTimeout(15000);
  try {
    await page.goto(new URL('/playground', appURL).href);
    const player = page.locator('lightbird-player');
    await player.evaluate((element, src) => {
      element.removeAttribute('sources');
      element.setAttribute('controls', '');
      element.setAttribute('src', src);
    }, url);
    const video = player.locator('video');
    const canvas = player.locator('canvas');
    const button = player.getByRole('button', { name: 'Subtitles', exact: true });
    await button.waitFor();
    const choose = async name => {
      await button.click();
      await player.getByRole('button', { name }).click();
    };
    /** The cues that the browser draws itself. */
    const waitForShowing = async expected => {
      let cues;
      for (const deadline = Date.now() + 10000; Date.now() < deadline;) {
        cues = await video.evaluate(element => Array.from(element.textTracks).filter(track => track.mode === 'showing')
          .flatMap(track => Array.from(track.activeCues ?? [], cue => cue.text)));
        if (JSON.stringify(cues) === JSON.stringify(expected)) return;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.deepEqual(cues, expected);
    };
    await pauseAt(video, 2);
    await button.click();
    // Each track once.
    assert.deepEqual(await player.locator('.lb-subtitle-menu button').allTextContents(),
      ['Off', 'Plain - [English]', 'Styled - [Japanese]', 'Bitmap', 'Subtitle settings']);
    await button.click();
    await choose(/^Plain/);
    await waitForShowing(['Fixture plain']);
    await choose(/^Styled/);
    await checkPlaces(canvas);
    await waitForShowing([]);
    await pauseAt(video, 3.5);
    await waitForDrawing(canvas, isEmpty);
    await pauseAt(video, 1.5);
    await checkPlaces(canvas);
    await choose(/^Bitmap/);
    await checkPicture(canvas, video);
    await choose(/^Plain/);
    await waitForDrawing(canvas, isEmpty);
    await waitForShowing(['Fixture plain']);

    // A new timing has the element draw them, at their own place in time.
    const layer = player.locator('.lb-captions').getByText('Fixture plain', { exact: true });
    await button.click();
    await player.getByRole('button', { name: 'Subtitle settings' }).click();
    await player.getByRole('spinbutton', { name: 'Timing in seconds' }).fill('2');
    await pauseAt(video, 3.5);
    await layer.waitFor();
    await pauseAt(video, 1.5);
    await layer.waitFor({ state: 'detached' });
    await player.getByRole('button', { name: 'Reset timing' }).click();
    await page.keyboard.press('Escape');
    await waitForShowing(['Fixture plain']);
    await choose('Off');
    await waitForShowing([]);
  } finally {
    await page.close();
  }
}

module.exports = { checkReactMkv, checkReactMp4, checkReactTs, checkElementMkv };

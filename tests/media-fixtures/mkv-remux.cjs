'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { playerReady } = require('../../scripts/open-app.cjs');

/** Opens a page where the browser does not read MKV files, and the fixture in the React player if there is one. */
async function withRefusedMkv(browser, appURL, fixtureURL, { convert = false, silent = false, watch }, check) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.setDefaultTimeout(30000);
  watch?.(page);
  try {
    await page.addInitScript(({ convert, silent }) => {
      // Without these, LightBird cannot play the file piece by piece and converts it.
      if (convert) window.MediaSource = window.ManagedMediaSource = undefined;
      const mkvUrls = new Set();
      const createObjectURL = URL.createObjectURL;
      URL.createObjectURL = blob => {
        const url = createObjectURL(blob);
        if (blob instanceof File && blob.name.endsWith('.mkv')) {
          mkvUrls.add(url);
          window.mkvOpenedAt ??= performance.now();
        } else if (window.MediaSource && blob instanceof MediaSource) {
          window.mkvStreamedAt ??= performance.now();
        }
        return url;
      };

      // Reject only the detached native input probe. The real video element
      // and any subsequent MP4 frame probes still use Chromium's decoder.
      const load = HTMLMediaElement.prototype.load;
      HTMLMediaElement.prototype.load = function () {
        if (this.isConnected || !mkvUrls.has(this.src)) load.call(this);
        // As a browser that is still opening a large file.
        else if (silent) this.removeAttribute('src');
        else this.dispatchEvent(new Event('error'));
      };
    }, { convert, silent });

    await page.goto(appURL, { waitUntil: 'domcontentloaded' });
    if (!fixtureURL) return await check(page);
    await playerReady(page);
    const response = await fetch(fixtureURL);
    assert(response.ok, `Fixture fetch failed: ${fixtureURL}`);
    await page.getByLabel('Open video files').setInputFiles({
      name: fixtureURL.split('/').at(-1),
      mimeType: 'video/x-matroska',
      buffer: Buffer.from(await response.arrayBuffer()),
    });
    await page.waitForFunction(() => document.querySelector('video').src.startsWith('blob:'));
    await page.getByRole('button', { name: 'Subtitles', exact: true }).waitFor();
    return await check(page, page.locator('video'));
  } finally {
    await page.close();
  }
}

const withForcedRemux = (browser, appURL, fixtureURL, check) =>
  withRefusedMkv(browser, appURL, fixtureURL, { convert: true }, check);

async function readMp4Streams(video) {
  const { type, bytes } = await video.evaluate(async element => {
    const blob = await (await fetch(element.src)).blob();
    return { type: blob.type, bytes: Array.from(new Uint8Array(await blob.arrayBuffer())) };
  });
  assert.equal(type, 'video/mp4', 'Playback must use the remuxed MP4');
  const result = execFileSync(process.env.FFPROBE || 'ffprobe', [
    '-v', 'error', '-of', 'json', '-show_entries', 'stream=codec_type,codec_name:stream_tags=language', 'pipe:0',
  ], { input: Buffer.from(bytes), encoding: 'utf8' });
  return JSON.parse(result).streams;
}

async function checkMkvRemux(browser, appURL, url) {
  await withForcedRemux(browser, appURL, `${url}/range/video-only.mkv`, async (page, video) => {
    const streams = await readMp4Streams(video);
    assert.deepEqual(streams.map(s => [s.codec_type, s.codec_name]), [['video', 'h264']]);
    assert.equal(await page.getByRole('button', { name: 'Audio track', exact: true }).count(), 0);

    await video.evaluate(element => {
      element.requestVideoFrameCallback((_now, { width, height, presentedFrames }) => {
        element.remuxFrame = { width, height, presentedFrames };
      });
    });
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForFunction(() => {
      const video = document.querySelector('video');
      return video.currentTime > 0 && video.remuxFrame?.presentedFrames > 0;
    });
    const frame = await video.evaluate(element => element.remuxFrame);
    assert.equal(frame.width, 320);
    assert.equal(frame.height, 180);
    console.log('Video-only remux presented a frame', frame);
  });

  await withForcedRemux(browser, appURL, `${url}/range/tracks.mkv`, async (page, video) => {
    const initialSource = await video.evaluate(element => element.src);
    const audioLanguages = async () => (await readMp4Streams(video))
      .filter(s => s.codec_type === 'audio').map(s => s.tags?.language);
    assert.deepEqual(await audioLanguages(), ['eng']);
    await page.getByRole('button', { name: 'Audio track', exact: true }).click();
    await page.getByRole('radio', { name: 'Alternate Spanish', exact: true }).click();
    await page.waitForFunction(source => document.querySelector('video').src !== source, initialSource);
    assert.deepEqual(await audioLanguages(), ['spa']);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Subtitles', exact: true }).click();
    await page.getByRole('radio', { name: 'Styled text', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Chapters', exact: true }).click();
    const chapters = page.getByRole('dialog', { name: 'Chapters', exact: true });
    await chapters.getByRole('button', { name: /Intro/ }).waitFor();
    await chapters.getByRole('button', { name: /End/ }).waitFor();
    console.log('Two-audio-track remux selected Spanish and kept subtitles and chapters available');
  });
}

module.exports = { checkMkvRemux, withRefusedMkv };

'use strict';

const assert = require('node:assert/strict');

/**
 * Files whose video no browser decodes, or whose container none reads, and whether to open them from a URL.
 * LightBird takes them apart, and converts nothing.
 */
const unwrappedVideos = [
  ['audio-with-unsupported-video.mkv', false],
  ['legacy.avi', false],
  ['divx.avi', false],
  ['divx.avi', true],
  ['h264.avi', false],
  ['h264.avi', true],
  ['broadcast.ts', false],
  ['broadcast.ts', true],
  ['camera.m2ts', false],
  ['web.flv', false],
  ['web.flv', true],
  ['mpeg2.mkv', false],
  ['mpeg2.avi', false],
  ['disc.mpg', false],
  ['disc.mpg', true],
  // These two need the add-on for Windows Media.
  ['media.wmv', true],
  ['vc1.wmv', false],
  ['vc1.wmv', true],
  ['wmv9.wmv', false],
];

/** Files that nothing here decodes, and what the player calls their codec. */
const unplayableVideos = [['sorenson.flv', 'Sorenson Spark']];

const FRAME = 1 / 24;

/**
 * The player shows the right picture at the right time: that of an H.264 copy of the same video, which the browser
 * decodes itself.
 */
async function checkUnwrappedVideo(page, video, reference) {
  await page.waitForFunction(() => document.querySelector('video').currentTime > 0.5);
  const quality = await video.evaluate(element => {
    element.pause();
    return { ...element.fixturePlayback, width: element.videoWidth, error: element.error };
  });
  assert.equal(quality.width, 320);
  assert.equal(quality.error, null);
  // Late in a frame: the MKV begins half a frame late, which leaves room for the samples that AAC starts with.
  for (const time of [62.75, 21.75, 81.75].map(frames => frames * FRAME)) {
    const found = await video.evaluate(async (element, { time, reference, FRAME }) => {
      const pixels = source => {
        const context = new OffscreenCanvas(160, 90).getContext('2d');
        context.drawImage(source, 0, 0, 160, 90);
        return context.getImageData(0, 0, 160, 90).data;
      };
      const seek = (target, to) => new Promise(resolve => {
        // Firefox still draws the frame before for a moment.
        target.addEventListener('seeked', () => setTimeout(resolve, 100), { once: true });
        target.currentTime = to;
      });
      await seek(element, time);
      const shown = pixels(element);
      const copy = document.createElement('video');
      copy.crossOrigin = 'anonymous';
      copy.muted = true;
      copy.src = reference;
      await new Promise((resolve, reject) => { copy.onloadeddata = resolve; copy.onerror = () => reject(copy.error); });
      const differences = [];
      for (let offset = -3; offset <= 3; offset++) {
        await seek(copy, time + offset * FRAME);
        const expected = pixels(copy);
        differences.push([offset, shown.reduce((sum, value, i) => sum + Math.abs(value - expected[i]), 0) / shown.length]);
      }
      return differences.sort((a, b) => a[1] - b[1]);
    }, { time, reference, FRAME });
    const [[offset, difference], [, next]] = found;
    assert(offset === 0 && difference < 4 && next > difference * 1.2,
      `a seek to ${time} should show the frame of that time: ${JSON.stringify(found)}`);
  }
  // To the end, without the sound and the picture waiting for each other.
  await video.evaluate(element => element.play());
  await page.waitForFunction(() => document.querySelector('video').ended);
}

module.exports = { checkUnwrappedVideo, unplayableVideos, unwrappedVideos };

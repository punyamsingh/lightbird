'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { withFixtures } = require('./server.cjs');
const { checkMkvRemux } = require('./mkv-remux.cjs');

const appURL = process.env.LIGHTBIRD_TEST_URL || 'http://127.0.0.1:9002';
const baseline = process.argv.includes('--baseline');

async function inPlayer(browser, url, useStream, check) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  page.setDefaultTimeout(15000);
  try {
    await page.goto(appURL, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Open video', exact: true }).waitFor();
    const video = page.locator('video');
    await video.evaluate(element => {
      element.fixturePlayback = { canplay: false, playing: false, frame: null };
      element.addEventListener('canplay', () => { element.fixturePlayback.canplay = true; });
      element.addEventListener('playing', () => { element.fixturePlayback.playing = true; });
      element.requestVideoFrameCallback((_now, { width, height, presentedFrames }) => {
        element.fixturePlayback.frame = { width, height, presentedFrames };
      });
    });
    if (useStream) {
      await page.getByRole('button', { name: 'Open URL', exact: true }).click();
      await page.getByRole('textbox', { name: 'Video URL' }).fill(url);
      await page.getByRole('button', { name: 'Add video URL' }).click();
    } else {
      const response = await fetch(url);
      assert(response.ok, `Fixture fetch failed: ${response.status} ${url}`);
      await page.getByLabel('Open video files').setInputFiles({
        name: url.split('/').at(-1),
        mimeType: response.headers.get('content-type'),
        buffer: Buffer.from(await response.arrayBuffer()),
      });
    }
    await page.waitForFunction(() => document.querySelector('video').fixturePlayback.canplay);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await check(page, video);
  } finally {
    await page.close();
  }
}

async function checkPresentedFrame(page, video) {
  await page.waitForFunction(() => {
    const { frame, playing } = document.querySelector('video').fixturePlayback;
    return playing && frame?.width > 0 && frame.height > 0 && frame.presentedFrames > 0;
  });
  return video.evaluate(element => element.fixturePlayback.frame);
}

async function checkAudioOnly(browser, url) {
  const page = await browser.newPage();
  try {
    await page.goto(appURL, { waitUntil: 'domcontentloaded' });
    const evidence = await page.evaluate(async source => {
      const audio = document.createElement('audio');
      audio.muted = true;
      audio.crossOrigin = 'anonymous';
      audio.src = source;
      const timeupdate = new Promise(resolve => {
        audio.addEventListener('timeupdate', () => {
          if (audio.currentTime >= 0.25 && audio.webkitAudioDecodedByteCount > 0) {
            resolve({ seconds: audio.currentTime, audioBytes: audio.webkitAudioDecodedByteCount });
          }
        });
      });
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('No decoded audio')), 10000));
      const result = await Promise.race([audio.play().then(() => timeupdate), timeout]);
      audio.pause();
      return result;
    }, url);
    console.log('Intentional audio-only fixture', evidence);
  } finally {
    await page.close();
  }
}

withFixtures(async url => {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox'],
  });
  try {
    console.log(`Chromium ${browser.version()}`);
    if (!baseline) await checkMkvRemux(browser, appURL, url);
    for (const [name, stream] of [
      ['native.mp4', false], ['native.webm', false], ['hls/master.m3u8', true], ['live/master.m3u8', true],
    ]) {
      await inPlayer(browser, `${url}/range/${name}`, stream, async (page, video) => {
        console.log(name, await checkPresentedFrame(page, video));
      });
    }
    await checkAudioOnly(browser, `${url}/range/audio-only.m4a`);

    if (baseline) {
      await inPlayer(browser, `${url}/range/audio-with-unsupported-video.mkv`, false, async (page, video) => {
        await page.waitForFunction(() => {
          const element = document.querySelector('video');
          return element.fixturePlayback.playing && element.currentTime >= 0.75 && element.webkitAudioDecodedByteCount > 0;
        });
        const evidence = await video.evaluate(element => ({
          ...element.fixturePlayback, seconds: element.currentTime, width: element.videoWidth,
          audioBytes: element.webkitAudioDecodedByteCount,
        }));
        assert.equal(evidence.width, 0);
        assert.equal(evidence.frame, null);
        console.log('Readiness defect on baseline', evidence);
      });
    }
  } finally {
    await browser.close();
  }
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});

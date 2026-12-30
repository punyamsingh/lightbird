'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { runChecks } = require('../../scripts/run-checks.cjs');
const { withFixtures } = require('./server.cjs');
const { checkMkvRemux } = require('./mkv-remux.cjs');

const appURL = process.env.LIGHTBIRD_TEST_URL || 'http://127.0.0.1:9002';
const baseline = process.argv.includes('--baseline');

async function inPlayer(browser, url, useStream, check, { failure, pausedFrame, setup } = {}) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  page.setDefaultTimeout(15000);
  let ffmpegLoaded = false;
  page.on('response', response => {
    if (response.ok() && response.url().endsWith('/ffmpeg/ffmpeg-core.wasm')) ffmpegLoaded = true;
  });
  try {
    await setup?.(page);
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
    if (failure) {
      await page.getByRole('alert').getByText(failure).waitFor({ timeout: 30000 });
      assert(ffmpegLoaded, 'the FFmpeg fallback should load before the terminal error');
      assert.deepEqual(await video.evaluate(element => element.fixturePlayback), {
        canplay: false, playing: false, frame: null,
      });
      return;
    }
    await page.waitForFunction(() => document.querySelector('video').fixturePlayback.canplay);
    if (pausedFrame) {
      await page.waitForFunction(() => document.querySelector('video').fixturePlayback.frame?.presentedFrames > 0);
      assert(await video.evaluate(element => element.paused), 'opening the MKV should leave playback paused');
    }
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

async function checkHlsSubtitles(page, video) {
  // Use the desktop controls so the subtitle menu has its own button.
  await page.setViewportSize({ width: 1600, height: 900 });
  await checkPresentedFrame(page, video);
  // Keep the eight-second fixture open while menus, seeks and segment loads finish.
  await video.evaluate(element => { element.pause(); element.currentTime = 1.25; });
  const button = page.getByRole('button', { name: 'Subtitles', exact: true });
  const checkCue = async text => {
    await page.waitForFunction(expected => {
      const showing = Array.from(document.querySelector('video').textTracks)
        .filter(track => track.mode === 'showing');
      return showing.length === 1 && Array.from(showing[0].activeCues ?? []).some(cue => cue.text === expected);
    }, text);
  };
  const choose = async name => {
    await button.click();
    const option = page.getByRole('radio', { name, exact: true });
    await option.click();
    assert.equal(await option.getAttribute('aria-checked'), 'true');
    await page.keyboard.press('Escape');
  };

  await checkCue('Fixture English');
  await choose('Spanish');
  await checkCue('Fixture Spanish');
  await choose('Signs (forced)');
  await video.evaluate(element => { element.currentTime = 5.25; });
  await checkCue('Fixture signs');
  await choose('Off');
  await page.waitForFunction(() => !Array.from(document.querySelector('video').textTracks)
    .some(track => track.mode === 'showing'));
}

async function checkLiveControls(page, video) {
  await checkPresentedFrame(page, video);
  const seek = page.getByRole('slider', { name: 'Live seek position', exact: true });
  await seek.waitFor();
  const start = Number(await seek.getAttribute('min'));
  assert(Number(await seek.getAttribute('max')) > start);
  await video.evaluate(element => element.pause());
  await seek.press('Home');
  const goLive = page.getByRole('button', { name: 'Go Live', exact: true });
  await goLive.waitFor();
  assert.match(await seek.getAttribute('aria-valuetext'), /seconds behind live/);
  await goLive.click();
  await goLive.waitFor({ state: 'hidden' });
  assert.equal(await seek.getAttribute('aria-valuetext'), 'LIVE');
  assert(await video.evaluate(element => element.paused), 'Go Live should preserve pause');
}

async function checkManifestError(browser, status, message) {
  const page = await browser.newPage();
  const manifest = new URL('/fixture-broken.m3u8?token=private-fixture', appURL).href;
  let attempts = 0;
  try {
    await page.route(manifest, route => {
      attempts += 1;
      return route.fulfill({
        status,
        contentType: 'application/vnd.apple.mpegurl',
        body: 'not an HLS manifest',
      });
    });
    await page.goto(appURL, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Open URL', exact: true }).click();
    await page.getByRole('textbox', { name: 'Video URL' }).fill(manifest);
    await page.getByRole('button', { name: 'Add video URL' }).click();
    const alert = page.getByRole('alert').filter({ hasText: message });
    await alert.waitFor({ timeout: 30000 });
    assert(!((await alert.textContent()).includes('private-fixture')));
    const retry = alert.getByRole('button', { name: 'Retry', exact: true });
    assert.equal(await retry.count(), status === 404 || status === 503 ? 1 : 0);
    assert.equal(attempts, status === 503 ? 4 : 1, 'manifest retry count must stay bounded');
    if (status === 404) {
      const before = attempts;
      const pendingRequest = page.waitForRequest(manifest);
      await retry.click();
      await pendingRequest;
      await alert.waitFor({ timeout: 30000 });
      assert.equal(attempts, before + 1, 'a manual retry starts one fresh session');
    }
    console.log('Manifest failure', { status, attempts, message });
  } finally {
    await page.close();
  }
}

async function checkHlsNetworkRecovery(browser, fixtureURL) {
  const manifest = fixtureURL + '/range/hls/master.m3u8';
  let manifestRequests = 0;
  const fragments = new Map();
  let failedFragment;
  const failOnce = route => route.fulfill({
    status: 503,
    headers: { 'access-control-allow-origin': '*' },
  });
  await inPlayer(browser, manifest, true, async (page, video) => {
    await checkPresentedFrame(page, video);
    assert.equal(manifestRequests, 2, 'initial manifest should be retried once');
    assert.equal(fragments.get(failedFragment), 2, 'the failed fragment should be retried once');
    assert.equal(await page.getByRole('heading', { name: 'Playback Error', exact: true }).count(), 0);
    const before = await video.evaluate(element => {
      element.pause();
      element.currentTime = 2.25;
      const source = element.src;
      Object.defineProperty(element, 'error', { configurable: true, value: { code: 3 } });
      element.dispatchEvent(new Event('error'));
      delete element.error;
      return source;
    });
    await page.waitForFunction(source => {
      const element = document.querySelector('video');
      return element.src.startsWith('blob:') && element.src !== source && element.readyState >= 2 &&
        !element.seeking && Math.abs(element.currentTime - 2.25) < 0.15 && element.paused;
    }, before);
    assert.equal(manifestRequests, 2, 'decoder recovery should reattach without reloading the manifest');
    assert.equal(await page.getByRole('heading', { name: 'Playback Error', exact: true }).count(), 0);
    console.log('HLS manifest and fragment retries and paused decoder recovery passed');
  }, {
    setup: async page => {
      await page.route(manifest, route => ++manifestRequests === 1 ? failOnce(route) : route.continue());
      await page.route(/\/hls\/(low|high)\/\d+\.ts$/, route => {
        const url = route.request().url();
        fragments.set(url, (fragments.get(url) ?? 0) + 1);
        if (failedFragment) return route.continue();
        failedFragment = url;
        return failOnce(route);
      });
    },
  });
}

async function checkBoundedPlaylistFailure(browser) {
  const page = await browser.newPage();
  try {
    await page.goto(appURL, { waitUntil: 'domcontentloaded' });
    const video = page.locator('video');
    await video.evaluate(element => {
      element.fixtureSources = new Set();
      new MutationObserver(() => {
        if (element.src.startsWith('blob:')) element.fixtureSources.add(element.src);
      }).observe(element, { attributes: true, attributeFilter: ['src'] });
    });
    await page.getByLabel('Open video files').setInputFiles(
      ['first.mp4', 'second.mp4'].map(name => ({
        name, mimeType: 'video/mp4', buffer: Buffer.from('invalid video bytes'),
      })),
    );
    await page.getByText('No item in the playlist could be played', { exact: true }).waitFor();
    assert.equal(await video.evaluate(element => element.fixtureSources.size), 2);
  } finally {
    await page.close();
  }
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
    const checks = [];
    if (!baseline) {
      // The slowest go first, so that none of them runs on its own at the end.
      checks.push(
        ['MKV remux', () => checkMkvRemux(browser, appURL, url)],
        ['audio-with-unsupported-video.mkv', () => inPlayer(browser, `${url}/range/audio-with-unsupported-video.mkv`, false, null, {
          failure: 'This MKV could not display video. Try a version encoded as H.264 MP4.',
        })],
        ['manifest 503', () => checkManifestError(browser, 503, 'Media is unavailable')],
        ['manifest 403', () => checkManifestError(browser, 403, 'Open a fresh authorized link')],
        ['manifest 404', () => checkManifestError(browser, 404, 'Media is unavailable')],
        ['unreadable manifest', () => checkManifestError(browser, 200, 'The media could not be read')],
        ['HLS recovery', () => checkHlsNetworkRecovery(browser, url)],
        ['unplayable playlist', () => checkBoundedPlaylistFailure(browser)],
        ['HLS subtitles', () => inPlayer(browser, url + '/range/hls/subtitles.m3u8', true, checkHlsSubtitles)],
      );
    }
    for (const [name, stream] of [
      ['native.mp4', false], ['native.webm', false], ['hls/master.m3u8', true], ['live/master.m3u8', true],
    ]) {
      checks.push([name, () => inPlayer(browser, `${url}/range/${name}`, stream, async (page, video) => {
        console.log(name, await checkPresentedFrame(page, video));
      })]);
    }
    if (!baseline) checks.push(['live controls', () => inPlayer(browser, url + '/range/live/master.m3u8', true, checkLiveControls)]);
    checks.push(['audio-only.m4a', () => checkAudioOnly(browser, `${url}/range/audio-only.m4a`)]);

    if (baseline) {
      checks.push(['audio-with-unsupported-video.mkv', () => inPlayer(browser, `${url}/range/audio-with-unsupported-video.mkv`, false, async (page, video) => {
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
      })]);
    } else {
      checks.push(
        ['paced MP4', () => inPlayer(browser, `${url}/slow/native.mp4`, true, async (page, video) => {
          console.log('Paced MP4 frame', await checkPresentedFrame(page, video));
        })],
        ['video-only.mkv', () => inPlayer(browser, `${url}/range/video-only.mkv`, false, async (page, video) => {
          console.log('Paused MKV frame', await checkPresentedFrame(page, video));
        }, { pausedFrame: true })],
        ['audio-only.mkv', () => inPlayer(browser, `${url}/range/audio-only.mkv`, false, async (page, video) => {
          await page.waitForFunction(() => {
            const element = document.querySelector('video');
            return element.currentTime >= 0.25 && element.webkitAudioDecodedByteCount > 0;
          });
          assert.equal(await video.evaluate(element => element.fixturePlayback.frame), null);
        })],
      );
    }
    await runChecks(checks, 4);
  } finally {
    await browser.close();
  }
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});

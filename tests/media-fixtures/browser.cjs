'use strict';

const assert = require('node:assert/strict');
const { join } = require('node:path');
const { chromium } = require('playwright');
const { openApp } = require('../../scripts/open-app.cjs');
const { runChecks } = require('../../scripts/run-checks.cjs');
const { checkUnwrappedVideo, unplayableVideos, unwrappedVideos } = require('./unwrapped-video.cjs');
const { withFixtures } = require('./server.cjs');
const { checkMkvIncremental } = require('./mkv-incremental.cjs');
const { checkMkvRemux } = require('./mkv-remux.cjs');
const { checkAudioSwitch, checkElementAudioSwitch } = require('./audio-switch.cjs');
const { checkElementMkv, checkReactMkv, checkReactMp4, checkReactTs } = require('./embedded-subtitles.cjs');
const { checkDiagnostics } = require('./diagnostics.cjs');
const { checkRemoteMkv } = require('./remote-mkv.cjs');

const appURL = process.env.LIGHTBIRD_TEST_URL || 'http://127.0.0.1:9002';
const baseline = process.argv.includes('--baseline');
/** CI runs the checks of files and those of streams and subtitles in two jobs. Without an argument, all of them run. */
const only = ['files', 'streams'].find(part => process.argv.includes(`--${part}`));
const files = only !== 'streams';
const streams = only !== 'files';

async function inPlayer(browser, url, useStream, check, { failure, pausedFrame, setup } = {}) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  page.setDefaultTimeout(15000);
  let ffmpegLoaded = false;
  page.on('response', response => {
    if (response.ok() && response.url().endsWith('/ffmpeg-core.wasm')) ffmpegLoaded = true;
  });
  try {
    await setup?.(page);
    await openApp(page, appURL);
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
      assert(!ffmpegLoaded, 'a conversion cannot help, and should not be tried');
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

/** Opens the wide layout, where each menu has its own button, and returns ways to use and read it. */
async function openTrackMenus(page, video) {
  await page.setViewportSize({ width: 1600, height: 900 });
  await checkPresentedFrame(page, video);
  const withMenu = async (menu, use) => {
    await page.getByRole('button', { name: menu, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: menu, exact: true });
    await use(dialog);
    await page.keyboard.press('Escape');
    // A toast, such as the one about slow playback, takes the first Escape.
    await dialog.waitFor({ state: 'hidden', timeout: 2000 }).catch(() => page.keyboard.press('Escape'));
    await dialog.waitFor({ state: 'hidden' });
  };
  return {
    withMenu,
    choose: (menu, name) => withMenu(menu, async dialog => {
      await dialog.getByRole('radio', { name }).click();
      await dialog.getByRole('radio', { name, checked: true }).waitFor();
    }),
    checkChosen: (menu, name) => withMenu(menu, dialog => dialog.getByRole('radio', { name, checked: true }).waitFor()),
    /** Exactly one caption track may show, so that a cue is neither drawn nor announced twice. */
    checkCue: text => page.waitForFunction(expected => {
      const showing = Array.from(document.querySelector('video').textTracks).filter(track => track.mode === 'showing');
      return expected === null ? showing.length === 0
        : showing.length === 1 && Array.from(showing[0].activeCues ?? []).some(cue => cue.text.trim() === expected);
    }, text),
    // Keep the eight-second fixture open while menus, seeks and segment loads finish.
    pauseAt: seconds => video.evaluate((element, time) => { element.pause(); element.currentTime = time; }, seconds),
  };
}

async function checkHlsSubtitles(page, video) {
  const { choose, checkChosen, checkCue, pauseAt } = await openTrackMenus(page, video);
  await pauseAt(1.25);
  await checkCue('Fixture English');
  await choose('Subtitles', 'Spanish');
  await checkCue('Fixture Spanish');
  await choose('Subtitles', 'Signs Forced');
  await pauseAt(5.25);
  await checkCue('Fixture signs');
  await choose('Subtitles', 'Spanish');
  await checkCue('Fixture Spanish');
  // A file from the viewer changes nothing until it is picked.
  await page.locator('input[accept=".vtt,.srt,.ass,.ssa"]').setInputFiles({
    name: 'added.vtt', mimeType: 'text/vtt',
    buffer: Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:08.000\nAdded caption\n'),
  });
  // The browser selects tracks a moment after one is added.
  await page.waitForTimeout(300);
  await checkCue('Fixture Spanish');
  // The forced track stays when the others are off, and the menu says Off.
  await choose('Subtitles', 'Off');
  await checkCue('Fixture signs');
  // The file replaces the stream's subtitles, the forced ones too.
  await choose('Subtitles', /^added\.vtt/);
  const added = page.locator('.lb-video-surface').getByText('Added caption', { exact: true });
  await added.waitFor();
  await checkCue(null);
  await choose('Subtitles', 'English');
  await added.waitFor({ state: 'detached' });
  await checkCue('Fixture English');
  await choose('Subtitles', 'Off');
  await checkCue('Fixture signs');
  await checkChosen('Subtitles', 'Off');
}

/** The stream has no default subtitle, two audio languages, and a subtitle group per rendition. */
async function checkDubbedSubtitles(page, video) {
  const { choose, checkChosen, checkCue, pauseAt } = await openTrackMenus(page, video);
  await pauseAt(1.25);
  await checkCue('Fixture signs');
  await checkChosen('Subtitles', 'Off');
  await choose('Audio track', 'Spanish');
  await checkCue('Fixture carteles');
  await checkChosen('Subtitles', 'Off');

  await choose('Subtitles', 'English');
  await checkCue('Fixture English');
  await choose('Audio track', 'English');
  await checkCue('Fixture English');
  // Each switch brings the other subtitle group, in another order.
  const chooseQuality = async (name, width, seconds) => {
    await choose('Quality', new RegExp('^' + name));
    await checkChosen('Quality', new RegExp('^' + name + '.*\\(active\\)'));
    // A paused video keeps its size until it draws a frame of the new rendition.
    await pauseAt(seconds);
    await page.waitForFunction(expected => document.querySelector('video').videoWidth === expected, width);
  };
  for (const [quality, width, seconds] of [['90p', 160, 2.25], ['180p', 320, 3.25]]) {
    await chooseQuality(quality, width, seconds);
    await checkCue('Fixture English');
    await checkChosen('Subtitles', 'English');
  }
  await choose('Subtitles', 'Off');
  await checkCue('Fixture signs');
  await chooseQuality('90p', 160, 4.25);
  await checkCue('Fixture signs');
}

/** Captions carried inside the video, which the playlist only names. */
async function checkClosedCaptions(page, video) {
  const { choose, checkCue, pauseAt } = await openTrackMenus(page, video);
  await pauseAt(1.7);
  await choose('Subtitles', 'Fixture CC');
  await checkCue('Fixture CC one');
  await pauseAt(5.7);
  await checkCue('Fixture CC two');
  await choose('Subtitles', 'Off');
  await checkCue(null);
}

/** Reads the cues of a live stream while its playlist moves on and its media timestamps start over. */
async function checkLiveSubtitles(page, video) {
  const { choose } = await openTrackMenus(page, video);
  const readCues = async (label, count) => {
    const cues = await video.evaluate((element, { label, count }) => new Promise((resolve, reject) => {
      const seen = new Map();
      const deadline = setTimeout(() => finish(reject, new Error('Only saw ' + JSON.stringify([...seen]))), 30000);
      let time = element.currentTime;
      const timer = setInterval(() => {
        // hls.js jumps to catch up with the live edge, and a busy page polls late. Both pass over
        // cues, so count again from there.
        if (Math.abs(element.currentTime - time) > 0.5) seen.clear();
        time = element.currentTime;
        const showing = Array.from(element.textTracks).filter(track => track.mode === 'showing');
        for (const cue of showing.length === 1 && showing[0].label === label ? showing[0].activeCues ?? [] : []) {
          // Right after a jump, the cue from before it can still be listed.
          if (cue.startTime > time || cue.endTime <= time) continue;
          seen.set(cue.text.trim(), { start: cue.startTime, end: cue.endTime });
        }
        if (seen.size >= count) finish(resolve, [...seen]);
      }, 50);
      function finish(settle, value) {
        clearInterval(timer);
        clearTimeout(deadline);
        settle(value);
      }
    }), { label, count });
    return cues.map(([text, { start, end }]) => ({ text, number: Number(text.split(' ').at(-1)), start, end }));
  };
  // Nine numbers in a row always cross the point where the eight-second clip starts over.
  const english = await readCues('English', 9);
  for (const [index, cue] of english.entries()) {
    assert.equal(cue.text, 'Fixture English ' + cue.number);
    assert(Math.abs(cue.end - cue.start - 1) < 0.1, 'each cue lasts one second');
    if (!index) continue;
    assert.equal(cue.number, english[index - 1].number + 1, 'no cue is skipped: ' + JSON.stringify(english));
    assert(Math.abs(cue.start - english[index - 1].start - 1) < 0.1, 'cues keep following each other in time');
  }
  await choose('Subtitles', 'Spanish');
  assert.match((await readCues('Spanish', 1))[0].text, /^Fixture Spanish \d+$/);
  await choose('Subtitles', 'Off');
  assert.match((await readCues('Signs', 1))[0].text, /^Fixture signs \d+$/);
}

/** The captions of one stream must not reach the next one. */
async function checkSubtitlesAcrossSources(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.setDefaultTimeout(15000);
  try {
    await page.goto(appURL + '/playground', { waitUntil: 'domcontentloaded' });
    const integration = page.getByRole('group', { name: 'Integration target' });
    await integration.getByRole('button', { name: 'Web Component' }).click();
    const player = page.locator('lightbird-player');
    await player.getByRole('button', { name: 'Play', exact: true }).waitFor();
    const open = source => player.evaluate((element, src) => element.setAttribute('src', src), source);
    const checkCue = text => page.waitForFunction(expected => {
      const video = document.querySelector('lightbird-player').mediaElement;
      if (video.readyState < 2) return false;
      // A cue becomes active once the clock moves.
      if (video.currentTime < 1) video.currentTime = 1.25;
      const showing = Array.from(video.textTracks).filter(track => track.mode === 'showing');
      return expected === null ? showing.length === 0
        : showing.length === 1 && Array.from(showing[0].activeCues ?? []).some(cue => cue.text === expected);
    }, text);
    const menu = player.getByRole('button', { name: 'Subtitles', exact: true });
    const choose = async name => {
      await menu.click();
      await player.getByRole('button', { name, exact: true }).click();
    };

    await open(url + '/range/hls/subtitles.m3u8');
    await checkCue('Fixture English');
    await choose('Spanish');
    await checkCue('Fixture Spanish');
    await choose('Off');
    await checkCue('Fixture signs');

    await open(url + '/range/hls/master.m3u8');
    await menu.waitFor({ state: 'hidden' });
    await checkCue(null);

    await open(url + '/range/hls/subtitles.m3u8');
    await checkCue('Fixture English');
  } finally {
    await page.close();
  }
}

/** A request policy replaces the loader of hls.js. The stream must still play, seek and show its subtitles. */
async function checkHlsWithPolicy(browser, url) {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  const loaders = new Set();
  page.on('request', request => { if (request.url().startsWith(url)) loaders.add(request.resourceType()); });
  try {
    await page.goto(appURL + '/playground', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => customElements.get('lightbird-player'));
    await page.evaluate(origin => {
      const player = document.createElement('lightbird-player');
      player.id = 'with-policy';
      player.requests = { rules: [{ origins: [origin], credentials: 'omit' }] };
      player.muted = true;
      player.src = origin + '/range/hls/subtitles.m3u8';
      document.body.prepend(player);
    }, url);
    const at = (seconds, cue) => page.waitForFunction(([time, text]) => {
      const video = document.querySelector('#with-policy').mediaElement;
      if (video.readyState < 2 || video.seeking) return false;
      if (Math.abs(video.currentTime - time) > 0.1) {
        video.currentTime = time;
        return false;
      }
      // Right after a jump, the cue from before it can still be listed.
      return video.videoWidth > 0 && Array.from(video.textTracks).some(track => track.mode === 'showing'
        && Array.from(track.activeCues ?? []).some(active => active.text === text
          && active.startTime <= time && active.endTime > time));
    }, [seconds, cue]);
    await at(1.25, 'Fixture English');
    await at(6.25, 'Fixture English');
    assert.deepEqual([...loaders], ['fetch'], 'every request goes through the policy');
  } finally {
    await page.close();
  }
}

/** The files that a page adds to a stream must not show together with another subtitle. */
async function checkFilesAddedToStream(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.setDefaultTimeout(15000);
  try {
    await page.goto(appURL + '/playground', { waitUntil: 'domcontentloaded' });
    await page.getByRole('group', { name: 'Integration target' }).getByRole('button', { name: 'Web Component' }).click();
    const player = page.locator('lightbird-player');
    await player.getByRole('button', { name: 'Play', exact: true }).waitFor();
    await player.evaluate((element, src) => element.setAttribute('src', src), url + '/range/hls/subtitles.m3u8');
    const addFiles = files => player.evaluate((element, list) => {
      element.subtitles = list.map(([label, srclang, isDefault]) => ({
        label, srclang, default: isDefault,
        src: 'data:text/vtt,' + encodeURIComponent(`WEBVTT\n\n00:00:00.000 --> 00:00:08.000\n${label}\n`),
      }));
    }, files);
    const checkShowing = async label => {
      const isOnlyOne = expected => {
        const showing = Array.from(document.querySelector('lightbird-player').mediaElement.textTracks)
          .filter(track => track.mode === 'showing');
        return showing.length === 1 && showing[0].label === expected;
      };
      await page.waitForFunction(isOnlyOne, label);
      // The browser selects tracks a moment after they are added.
      await page.waitForTimeout(300);
      assert(await page.evaluate(isOnlyOne, label), 'only ' + label + ' shows');
    };
    const spanish = ['File Spanish', 'es'];
    const english = ['File English', 'en'];
    const french = ['File French', 'fr', true];

    await checkShowing('English');
    await addFiles([spanish, english]);
    await checkShowing('English');
    await player.getByRole('button', { name: 'Subtitles', exact: true }).click();
    await player.getByRole('button', { name: 'File Spanish', exact: true }).click();
    await checkShowing('File Spanish');
    await addFiles([spanish]);
    await checkShowing('File Spanish');
    await addFiles([french, spanish, english]);
    await checkShowing('File Spanish');
    // The forced subtitles of the stream come back with the file gone, also when another one is added.
    await addFiles([['File German', 'de'], ['Other English', 'en']]);
    await checkShowing('Signs');
  } finally {
    await page.close();
  }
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
    await openApp(page, appURL);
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
    await openApp(page, appURL);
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

withFixtures(async (url, directory) => {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox'],
  });
  try {
    console.log(`Chromium ${browser.version()}`);
    const checks = [];
    // The slowest go first, so that none of them runs on its own at the end.
    if (!baseline && files) {
      checks.push(
        ['remote MKV', () => checkRemoteMkv(browser, appURL, join(directory, 'remote.mkv'))],
        ['MKV remux', () => checkMkvRemux(browser, appURL, url)],
        ['MKV piece by piece', () => checkMkvIncremental(browser, appURL, url)],
        ['another audio track', () => {
          const requests = [];
          return inPlayer(browser, `${url}/range/languages.mkv`, false, async (page, video) => {
            const { choose, withMenu } = await openTrackMenus(page, video);
            await checkAudioSwitch(page, video, choose, withMenu);
            assert.deepEqual(requests.filter(address => /ffmpeg-core/.test(address)), [], 'nothing should be converted');
          }, { setup: page => page.on('request', request => requests.push(request.url())) });
        }],
        ['another audio track in the custom element', () => checkElementAudioSwitch(browser, appURL, `${url}/range/languages.mkv`)],
        ['playback diagnostics', () => checkDiagnostics(browser, appURL, url)],
        ...unwrappedVideos.map(([name, stream]) => [`${name} ${stream ? 'from a URL' : 'from a file'}`, () => {
          const requests = [];
          return inPlayer(browser, `${url}/range/${name}`, stream, async (page, video) => {
            await checkUnwrappedVideo(page, video, `${url}/range/native.mp4`);
            assert.deepEqual(requests.filter(address => /ffmpeg-core/.test(address)), [], 'nothing should be converted');
          }, { setup: page => page.on('request', request => requests.push(request.url())) });
        }]),
        ...unplayableVideos.flatMap(([name, codec]) => [false, true].map(stream => [`${name} ${stream ? 'from a URL' : 'from a file'}`,
          () => inPlayer(browser, `${url}/range/${name}`, stream, null, { failure: `encoded as ${codec}` })])),
      );
    }
    if (!baseline && streams) {
      checks.push(
        ['manifest 503', () => checkManifestError(browser, 503, 'Media is unavailable')],
        ['manifest 403', () => checkManifestError(browser, 403, 'Open a fresh authorized link')],
        ['manifest 404', () => checkManifestError(browser, 404, 'Media is unavailable')],
        ['unreadable manifest', () => checkManifestError(browser, 200, 'The media could not be read')],
        ['HLS discovery after a redirect', () => inPlayer(browser, url + '/stream', true, async (page, video) => {
          console.log('Extensionless HLS frame', await checkPresentedFrame(page, video));
        })],
        ['MKV from a URL', () => inPlayer(browser, url + '/range/subtitles.mkv', true, async (page, video) => {
          const { choose } = await openTrackMenus(page, video);
          await checkReactMkv(page, video, name => choose('Subtitles', name));
        })],
        ['HLS recovery', () => checkHlsNetworkRecovery(browser, url)],
        ['unplayable playlist', () => checkBoundedPlaylistFailure(browser)],
        ['live HLS subtitles', () => inPlayer(browser, url + '/range/live/subtitles.m3u8', true, checkLiveSubtitles)],
        ['HLS subtitles', () => inPlayer(browser, url + '/range/hls/subtitles.m3u8', true, checkHlsSubtitles)],
        ['dubbed HLS subtitles', () => inPlayer(browser, url + '/range/hls/dubbed.m3u8', true, checkDubbedSubtitles)],
        ['HLS closed captions', () => inPlayer(browser, url + '/range/hls/captions.m3u8', true, checkClosedCaptions)],
        ['embedded MKV subtitles', () => inPlayer(browser, url + '/range/subtitles.mkv', false, async (page, video) => {
          const { choose } = await openTrackMenus(page, video);
          await checkReactMkv(page, video, name => choose('Subtitles', name));
        })],
        ['embedded MP4 subtitles', () => inPlayer(browser, url + '/range/subtitles.mp4', false, async (page, video) => {
          const { choose } = await openTrackMenus(page, video);
          await checkReactMp4(page, video, name => choose('Subtitles', name));
        })],
        ['embedded TS subtitles', () => inPlayer(browser, url + '/range/subtitles.ts', false, async (page, video) => {
          const { choose } = await openTrackMenus(page, video);
          await checkReactTs(page, video, name => choose('Subtitles', name));
        })],
        ['embedded MKV subtitles in the custom element', () => checkElementMkv(browser, appURL, url + '/range/subtitles.mkv')],
        ['HLS subtitles across sources', () => checkSubtitlesAcrossSources(browser, url)],
        ['HLS with a request policy', () => checkHlsWithPolicy(browser, url)],
        ['files added to an HLS stream', () => checkFilesAddedToStream(browser, url)],
      );
    }
    for (const [name, stream] of [
      ...(files ? [['native.mp4', false], ['native.webm', false]] : []),
      ...(streams ? [['hls/master.m3u8', true], ['live/master.m3u8', true]] : []),
    ]) {
      checks.push([name, () => inPlayer(browser, `${url}/range/${name}`, stream, async (page, video) => {
        console.log(name, await checkPresentedFrame(page, video));
      })]);
    }
    if (!baseline && streams) checks.push(['live controls', () => inPlayer(browser, url + '/range/live/master.m3u8', true, checkLiveControls)]);
    if (files) checks.push(['audio-only.m4a', () => checkAudioOnly(browser, `${url}/range/audio-only.m4a`)]);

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
    } else if (files) {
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
}, { remote: !baseline && files }).catch(error => {
  console.error(error);
  // Not `exitCode`: a check that was still running can keep the process alive until CI gives up.
  process.exit(1);
});

'use strict';

const assert = require('node:assert/strict');

/** The tone of each audio track of `languages.mkv`, in hertz. The last one is Opus, the others are AAC. */
const TONES = { Main: 440, Alternate: 880, Third: 1320 };
const names = { Main: /^Main/, Alternate: /^Alternate/, Third: /^Third/ };

/** Listens to what the element plays. Resolves to a function that waits until only the tone of `track` is heard. */
async function listenTo(page, video) {
  await video.evaluate(async element => {
    const context = new AudioContext();
    await context.resume();
    const analyser = context.createAnalyser();
    analyser.smoothingTimeConstant = 0;
    context.createMediaElementSource(element).connect(analyser);
    analyser.connect(context.destination);
    const levels = new Float32Array(analyser.frequencyBinCount);
    window.tonesHeard = tones => {
      analyser.getFloatFrequencyData(levels);
      return tones.filter(tone => levels[Math.round(tone * analyser.fftSize / context.sampleRate)] > -50);
    };
  });
  return track => page.waitForFunction(({ tones, tone }) => {
    const heard = window.tonesHeard(tones);
    window.toneSince = heard.length === 1 && heard[0] === tone ? window.toneSince ?? performance.now() : undefined;
    if (!window.toneSince || performance.now() - window.toneSince < 300) return false;
    window.toneSince = undefined;
    return true;
  }, { tones: Object.values(TONES), tone: TONES[track] });
}

const stateOf = video => video.evaluate(element => ({
  src: element.src, time: element.currentTime, paused: element.paused, rate: element.playbackRate,
  poster: element.getAttribute('poster'), error: element.error?.message,
}));

/** Nearly at the end of a group of frames, where a new start has the most to decode. */
async function playFrom(video, time) {
  await video.evaluate(async (element, seconds) => {
    element.currentTime = seconds;
    await element.play();
  }, time);
}

/** A file that Chromium reads itself: the first change gives it the file piece by piece, the others only change the sound. */
async function checkAudioSwitch(page, video, choose, openMenu) {
  const hears = await listenTo(page, video);
  await playFrom(video, 7);
  await hears('Main');
  const file = await stateOf(video);

  await choose('Audio track', names.Alternate);
  await hears('Alternate');
  const pieces = await stateOf(video);
  assert.notEqual(pieces.src, file.src);
  assert(pieces.time > file.time && pieces.time < 12, `the video should go on from ${file.time}, not at ${pieces.time}`);
  assert.deepEqual([pieces.paused, pieces.poster, pieces.error], [false, null, undefined]);

  // Another codec, at another speed.
  await playFrom(video, 7);
  await video.evaluate(element => { element.playbackRate = 0.5; });
  await choose('Audio track', names.Third);
  await hears('Third');
  const opus = await stateOf(video);
  assert.deepEqual([opus.src, opus.rate, opus.paused], [pieces.src, 0.5, false], 'only the sound should change');
  await video.evaluate(element => { element.playbackRate = 1; });

  // The last of some quick choices.
  await playFrom(video, 2);
  await openMenu('Audio track', async dialog => {
    await dialog.evaluate((element, order) => {
      const radios = [...element.querySelectorAll('[role=radio]')];
      for (const name of order) radios.find(radio => radio.textContent.includes(name) || radio.getAttribute('aria-label')?.includes(name) ||
        element.querySelector(`label[for="${radio.id}"]`)?.textContent.includes(name)).click();
    }, ['Main', 'Alternate', 'Main']);
    await dialog.getByRole('radio', { name: names.Main, checked: true }).waitFor();
  });
  await hears('Main');

  await video.evaluate(element => element.pause());
  const before = await stateOf(video);
  await choose('Audio track', names.Alternate);
  const after = await stateOf(video);
  assert.deepEqual(after, before, 'a paused video should stay as it is');
  await video.evaluate(element => element.play());
  await hears('Alternate');
  console.log('Audio tracks changed without a conversion', { file: file.src !== pieces.src, inPlace: after.src === pieces.src });
}

/** The same file from a server, which the custom element gets piece by piece from the start. */
async function checkElementAudioSwitch(browser, appURL, url) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  page.setDefaultTimeout(15000);
  const converted = [];
  page.on('request', request => { if (/ffmpeg-core/.test(request.url())) converted.push(request.url()); });
  try {
    await page.goto(new URL('/playground', appURL).href);
    const player = page.locator('lightbird-player');
    await player.evaluate((element, src) => {
      element.removeAttribute('sources');
      element.setAttribute('controls', '');
      element.setAttribute('src', src);
    }, url);
    const video = player.locator('video');
    const button = player.getByRole('button', { name: 'Audio track', exact: true });
    await button.waitFor();
    const hears = await listenTo(page, video);
    await playFrom(video, 7);
    await hears('Main');
    const { src } = await stateOf(video);
    for (const track of ['Alternate', 'Third', 'Main']) {
      // The controls hide during playback, and showing them again can take until the end of the clip.
      await video.evaluate(element => element.pause());
      await button.click();
      await playFrom(video, 7);
      await player.getByRole('button', { name: names[track] }).click();
      await hears(track);
      const state = await stateOf(video);
      assert.deepEqual([state.src, state.paused, state.error], [src, false, undefined], `${track} should only change the sound`);
    }
    assert.deepEqual(converted, [], 'no file should be converted');
  } finally {
    await page.close();
  }
}

module.exports = { checkAudioSwitch, checkElementAudioSwitch };

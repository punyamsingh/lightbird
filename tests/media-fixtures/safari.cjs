'use strict';

/**
 * Checks HLS subtitles in Safari itself, through safaridriver, on both of the player's paths:
 * hls.js, and the HLS player of the browser. Then an MKV file, which Safari does not read. It needs a running web app, and takes the directory
 * with the generated fixtures, so that the Mac needs no FFmpeg.
 */
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { startFixtureServer } = require('./server.cjs');

const appURL = process.env.LIGHTBIRD_TEST_URL || 'http://127.0.0.1:9002';
const driverPort = 4444;

/** Ways to use and read the `<lightbird-player>` of the playground. `evaluate` runs a function in the page. */
function playerControls(evaluate) {
  const readState = () => evaluate(() => {
    const player = document.querySelector('lightbird-player');
    const video = player?.mediaElement;
    return video && {
      source: player.getAttribute('src'), controls: player.hasAttribute('controls'), time: video.currentTime, paused: video.paused, ready: video.readyState, error: video.error?.message,
      native: video.currentSrc.endsWith('.m3u8'),
      menu: [...player.shadowRoot.querySelectorAll('[role][aria-label="Subtitles"] .lb-menu-item')]
        .map(item => (item.getAttribute('aria-pressed') === 'true' ? '*' : '') + item.textContent),
      tracks: [...video.textTracks].map(track => ({
        kind: track.kind, label: track.label, language: track.language, mode: track.mode,
        active: [...track.activeCues ?? []].map(cue => cue.text),
        cues: [...track.cues ?? []].map(cue => `${cue.startTime}-${cue.endTime} ${cue.text}`),
      })),
    };
  });
  async function waitFor(what, isReady) {
    const deadline = Date.now() + 20000;
    let state;
    while (Date.now() < deadline) {
      state = await readState();
      if (state && isReady(state)) return state;
      await delay(100);
    }
    throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(state, null, 1)}`);
  }
  return {
    waitFor,
    /** Opens a stream paused at 1.25 seconds, or playing in a loop. */
    async open(source, { playing }) {
      await evaluate(src => {
        const player = document.querySelector('lightbird-player');
        player.mediaElement.muted = true;
        player.setAttribute('src', src);
      }, source);
      await waitFor('the first frame', state => state.source === source && state.ready >= 2);
      await evaluate(async playing => {
        const video = document.querySelector('lightbird-player').mediaElement;
        video.loop = playing;
        await video.play();
        if (playing) return;
        video.pause();
        video.currentTime = 1.25;
      }, playing);
    },
    choose: (menu, name) => evaluate((label, text) => {
      const items = [...document.querySelector('lightbird-player').shadowRoot
        .querySelectorAll(`[role][aria-label="${label}"] .lb-menu-item`)];
      const item = items.find(({ textContent }) => textContent === text);
      if (!item) throw new Error(`No ${text} in ${label}: ${items.map(({ textContent }) => textContent)}`);
      item.click();
    }, menu, name),
    /** Exactly one track shows `cue`, or none does, and the menu marks `selected`. */
    checkCue: (cue, selected) => waitFor(`${cue} with ${selected} selected`, ({ menu, tracks }) => {
      const showing = tracks.filter(track => track.mode === 'showing');
      return menu.includes('*' + selected) && (cue === null ? showing.length === 0
        : showing.length === 1 && showing[0].active.some(text => text.trim() === cue));
    }),
  };
}

async function checkSubtitles(evaluate, media, native) {
  await evaluate(native => {
    // hls.js looks for these when a stream opens. Without them the player leaves HLS to the browser.
    if (native) window.MediaSource = window.ManagedMediaSource = window.WebKitMediaSource = undefined;
    [...document.querySelectorAll('[aria-label="Integration target"] button')]
      .find(button => button.textContent.trim() === 'Web Component').click();
  }, native);
  const { open, choose, checkCue, waitFor } = playerControls(evaluate);
  // Safari's own player hands out cues as it plays them, and none while it is paused.
  const mode = { playing: native };
  // The playground creates the player and then sets its own attributes, which would undo ours.
  await waitFor('the player', ({ controls }) => controls);

  await open(`${media}/subtitles.m3u8`, mode);
  const { native: isNative } = await waitFor('the subtitle menu', ({ menu }) => menu.length > 1);
  if (isNative !== native) throw new Error(`Expected the ${native ? 'browser' : 'hls.js'} to play the stream`);
  await choose('Subtitles', 'Spanish');
  await checkCue('Fixture Spanish', 'Spanish');
  await choose('Subtitles', 'Off');
  await checkCue('Fixture signs', 'Off');
  await choose('Subtitles', 'English');
  await checkCue('Fixture English', 'English');

  await open(`${media}/master.m3u8`, mode);
  // This stream does not say whether it has captions, so Safari's own player lists an empty track for them.
  await waitFor('no subtitles of the stream before', ({ source, menu, tracks }) => source.endsWith('/master.m3u8')
    && menu.every(item => native && ['Off', 'Closed captions'].includes(item.replace('*', '')))
    && tracks.every(({ mode, cues }) => cues.length === 0 && (native || mode !== 'showing')));

  await open(`${media}/dubbed.m3u8`, mode);
  await waitFor('the subtitle menu', ({ menu }) => menu.length > 1);
  await choose('Subtitles', 'Off');
  await checkCue('Fixture signs', 'Off');
  await choose('Audio track', 'Spanish');
  await checkCue('Fixture carteles', 'Off');
}

async function command(method, path, body) {
  const response = await fetch(`http://127.0.0.1:${driverPort}${path}`, { method, body: body && JSON.stringify(body) });
  const { value } = await response.json();
  if (!response.ok) throw new Error(`${path}: ${value.error}: ${value.message}`);
  return value;
}

async function inSafari(check) {
  const { sessionId, capabilities } = await command('POST', '/session', {
    capabilities: { alwaysMatch: { browserName: 'safari' } },
  });
  const session = `/session/${sessionId}`;
  try {
    console.log(`Safari ${capabilities.browserVersion}`);
    await command('POST', `${session}/url`, { url: `${appURL}/playground` });
    await check(async (run, ...args) => {
      const { value, error } = await command('POST', `${session}/execute/async`, {
        script: `const done = arguments[arguments.length - 1];
          Promise.resolve().then(() => (${run})(...Array.from(arguments).slice(0, -1)))
            .then(value => done({ value }), error => done({ error: String(error) }));`,
        args,
      });
      if (error) throw new Error(error);
      return value;
    });
  } finally {
    await command('DELETE', session);
  }
}

async function main(directory) {
  const fixtures = await startFixtureServer(directory);
  const driver = spawn('safaridriver', ['-p', String(driverPort)], { stdio: 'inherit' });
  try {
    for (let attempt = 0; !(await command('GET', '/status').catch(() => null)); attempt++) {
      if (attempt > 50) throw new Error('safaridriver did not start');
      await delay(200);
    }
    // One at a time: safaridriver allows a single session.
    for (const native of [false, true]) {
      await inSafari(evaluate => checkSubtitles(evaluate, `${fixtures.url}/range/hls`, native));
      console.log(`HLS subtitles passed with ${native ? 'the HLS player of Safari' : 'hls.js'}`);
    }
    // Loaded here, because that file uses this one.
    const { checkElement } = require('./mkv-incremental.cjs');
    await inSafari(evaluate => checkElement(evaluate, fixtures.url));
    console.log('An MKV file passed');
  } finally {
    driver.kill();
    await fixtures.close();
  }
}

if (require.main === module) {
  main(process.argv[2]).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { checkSubtitles, playerControls };

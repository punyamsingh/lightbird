'use strict';

/** The pages, players and servers of the browser checks for streams. */

const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startOrigin } = require('./stream-server.cjs');

const appURL = process.env.LIGHTBIRD_TEST_URL || 'http://127.0.0.1:9002';

/**
 * Opens players by name. Each answer of a hook is an address, `null`, `'reject'`, `'wait'`, or
 * `{ src }` to set the address itself and return nothing. `setup` adds properties and attributes.
 */
async function openPlayers(context, players) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(appURL + '/playground', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => customElements.get('lightbird-player'));
  await page.evaluate(options => {
    document.querySelectorAll('lightbird-player').forEach(player => player.remove());
    window.players = {};
    for (const [name, { src, answers, subtitles, id = name, autoplay = true, setup = {} }] of Object.entries(options)) {
      const player = document.createElement('lightbird-player');
      const record = { player, video: player.mediaElement, asked: [], errors: [], answers, lowest: Infinity };
      window.players[name] = record;
      player.addEventListener('error', ({ detail }) => record.errors.push(detail));
      record.video.addEventListener('timeupdate', () => {
        if (record.video.readyState >= 2) record.lowest = Math.min(record.lowest, record.video.currentTime);
      });
      if (answers) player.renewSource = ({ mediaId, url, error }) => {
        record.asked.push({ mediaId, url, code: error.code });
        const answer = record.answers.shift();
        if (answer?.src) {
          player.src = answer.src;
          return null;
        }
        if (answer === 'reject') throw new Error('private-failure');
        return answer === 'wait' ? new Promise(resolve => { record.answer = resolve; }) : answer;
      };
      player.mediaId = id;
      Object.assign(player, setup.properties);
      for (const [key, value] of Object.entries(setup.attributes ?? {})) player.setAttribute(key, value);
      if (subtitles) player.subtitles = subtitles;
      player.muted = true;
      player.autoplay = autoplay;
      player.src = src;
      document.body.prepend(player);
    }
  }, players);
  return page;
}

const reaches = (page, name, seconds) => page.waitForFunction(([key, time]) => {
  const { video } = window.players[key];
  return video.readyState >= 2 && !video.seeking && video.currentTime >= time;
}, [name, seconds]);
const asks = (page, name, count = 1) => page.waitForFunction(([key, times]) => window.players[key].asked.length >= times, [name, count]);
const record = (page, name) => page.evaluate(key => {
  const { player, video, asked, errors, lowest } = window.players[key];
  const engine = player.streamPlayer;
  const track = engine?.getAudioTracks?.().find(({ id }) => id === engine.getActiveAudioTrackId());
  return {
    asked, errors, lowest, time: video.currentTime, paused: video.paused, rate: video.playbackRate,
    level: engine?.getRequestedLevel(), audio: track?.name, subtitle: engine?.getActiveSubtitleTrackId(),
    cues: Array.from(video.textTracks).filter(({ mode }) => mode === 'showing')
      .flatMap(({ activeCues }) => Array.from(activeCues ?? [], ({ text }) => text)),
  };
}, name);
const failure = async (page, name) => {
  await page.waitForFunction(key => window.players[key].errors.length, name);
  const { errors } = await record(page, name);
  assert(!/private|https?:/.test(JSON.stringify(errors)), 'an error must not name the media or its access');
  return errors[0].playbackError;
};

/** Two servers with the files of `contentOf`, a browser, and what the checks of a script share. */
async function startSession(contentOf) {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;
  const browser = await chromium.launch({ executablePath, args: ['--autoplay-policy=no-user-gesture-required'] });
  const tokens = new Map();
  const media = await startOrigin('127.0.0.1', tokens, contentOf);
  const cdn = await startOrigin('localhost', tokens, contentOf);
  let used = 0;
  /** Another address for a file, with the access that `rule` gives. */
  const address = (file, rule = true, origin = media) => {
    const token = `private-${++used}`;
    tokens.set(token, rule);
    return `${origin.url}/${token}/${file}`;
  };
  const askedFor = (url, files = /./) => [...media.requests, ...cdn.requests]
    .filter(({ token, name }) => url.includes(`/${token}/`) && files.test(name)).length;
  const until = async (condition, what) => {
    for (const deadline = Date.now() + 15000; !condition();) {
      assert(Date.now() < deadline, `${what} did not happen`);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };

  /** Runs the checks, `limit` at a time, or those with the first argument of the script in their name. */
  async function run(checks, limit = 4) {
    try {
      const only = process.argv[2];
      const queue = checks.filter(({ name }) => !only || name.includes(only));
      let failed = 0;
      // Each check has a browser profile and addresses of its own, so a few can run side by side.
      await Promise.all(Array.from({ length: limit }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          const context = await browser.newContext();
          try {
            await next.run(context);
            console.log(`ok  ${next.name}`);
          } catch (error) {
            failed++;
            const state = await context.pages()[0]?.evaluate(() => Object.entries(window.players ?? {}).map(([name, { asked, errors, video }]) =>
              ({ name, asked, errors, time: video.currentTime, readyState: video.readyState, paused: video.paused }))).catch(() => null);
            console.error(`FAILED  ${next.name}`, error, JSON.stringify(state));
          } finally {
            await context.close();
          }
        }
      }));
      assert.equal(failed, 0, `${failed} checks failed`);
    } finally {
      await browser.close();
      await Promise.all([media.close(), cdn.close()]);
    }
  }
  return { address, askedFor, until, media, cdn, run };
}

module.exports = { appURL, asks, failure, openPlayers, reaches, record, startSession };

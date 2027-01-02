'use strict';

/**
 * Checks in a real browser that the web component and the React player play MPEG-DASH: recordings
 * and live streams, their tracks and qualities, how they recover, and what they ask a server for.
 * The unit tests use a stand-in for Shaka Player.
 *
 * Run against a production server that serves this checkout's build.
 */

const assert = require('node:assert/strict');
const { dashFile, LICENSE_URL } = require('./dash-streams.cjs');
const { openApp } = require('./open-app.cjs');
const { expiring, readRecording } = require('./stream-server.cjs');
const { appURL, asks, failure, openPlayers, reaches, record, startSession } = require('./stream-players.cjs');

const video = readRecording('renewal-video.mp4');
const clip = Buffer.concat([video.init, ...video.segments]);

const segment = /^(live-)?(video|small|audio)-\d+\.m4s$/;
const fromSegment = first => name => Number(/^(?:video|small)-(\d+)\.m4s$/.exec(name)?.[1] ?? -1) >= first;
const state = (page, name = 'film') => page.evaluate(key => {
  const { player, video: element } = window.players[key];
  const engine = player.streamPlayer;
  return {
    levels: engine.getQualityLevels().map(({ height }) => height),
    current: engine.getCurrentLevel(),
    requested: engine.getRequestedLevel(),
    audio: engine.getAudioTracks().map(track => track.name),
    subtitles: engine.getSubtitles().map(track => [track.name, track.forced]),
    path: engine.getPlaybackPath(),
    metadata: engine.getMetadata(),
    live: engine.getLiveWindow(),
    size: [element.videoWidth, element.videoHeight],
    duration: element.duration,
    time: element.currentTime,
  };
}, name);
const choose = (page, what, index, name = 'film') => page.evaluate(async ([key, kind, at]) => {
  const engine = window.players[key].player.streamPlayer;
  if (kind === 'quality') engine.setQualityLevel(at);
  if (kind === 'audio') await engine.switchAudioTrack(engine.getAudioTracks()[at].id);
  if (kind === 'subtitle') await engine.switchSubtitle(engine.getSubtitles()[at]?.id ?? '-1');
}, [name, what, index]);
const shows = (page, cue) => page.waitForFunction(text => {
  const showing = Array.from(window.players.film.video.textTracks).filter(({ mode }) => mode === 'showing');
  return showing.flatMap(({ activeCues }) => Array.from(activeCues ?? [], ({ text: value }) => value)).join('|') === text;
}, cue);
const isLive = (page, name = 'live') => page.waitForFunction(key => {
  const { player, video: element } = window.players[key];
  return !element.paused && element.readyState >= 3 && !element.seeking && element.currentTime > 0 && player.streamPlayer?.getLiveWindow()?.edge;
}, name);
/** The button that shows once the viewer is behind the live edge. */
const goLive = (page, name = 'live') => page.evaluateHandle(key => window.players[key].player.shadowRoot.querySelector('.lb-go-live'), name);

/** Opens the React player of the web app, and starts the stream as soon as it can: a live one that starts later is behind. */
async function openReact(context, url) {
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await openApp(page, appURL);
  await page.locator('video').evaluate(element => { element.muted = element.autoplay = true; });
  await page.getByRole('button', { name: 'Open URL', exact: true }).click();
  await page.getByRole('textbox', { name: 'Video URL' }).fill(url);
  await page.getByRole('button', { name: 'Add video URL' }).click();
  await page.waitForFunction(() => {
    const element = document.querySelector('video');
    return element.readyState >= 2 && !element.paused;
  });
  return page;
}
const pick = async (page, menu, choice) => {
  await page.locator('video').hover();
  await page.getByRole('button', { name: menu, exact: true }).click();
  const option = page.getByRole('radio', { name: choice });
  await option.click();
  await page.waitForFunction(element => element.getAttribute('aria-checked') === 'true', await option.elementHandle());
  await page.keyboard.press('Escape');
};

async function main() {
  const session = await startSession(name => name === 'clip.mp4' ? clip : dashFile(name));
  const { address, askedFor, until, media, cdn } = session;
  const checks = [];
  const check = (name, run) => checks.push({ name, run });
  const open = openPlayers;
  const clean = async (page, name = 'film') => assert.deepEqual((await record(page, name)).errors, []);

  check('a recording lists its qualities and tracks, and plays to its end', async context => {
    const page = await open(context, { film: { src: address('vod.mpd') } });
    await reaches(page, 'film', 0.5);
    const { levels, requested, current, audio, subtitles, path, metadata, live, duration } = await state(page);
    assert.deepEqual([levels, requested, audio], [[90, 180], -1, ['English', 'German']]);
    assert(current >= 0);
    assert.deepEqual(subtitles, [['English', false], ['German', false], ['German', true]]);
    assert.deepEqual([path, live], [{ engine: 'shaka', audioDecoder: 'browser' }, null]);
    assert.deepEqual([metadata.container, metadata.videoCodec, metadata.streamRenditions], ['DASH', 'VP9', 2]);
    assert(Math.abs(duration - 8) < 0.2, `it lasts ${duration}`);
    assert.deepEqual((await record(page, 'film')).cues, [], 'subtitles start off');
    await page.evaluate(() => { window.players.film.video.currentTime = 6.5; });
    await page.waitForFunction(() => window.players.film.video.ended);
    await clean(page);
  });

  check('every quality stays on offer when a busy device drops frames', async context => {
    const page = await open(context, { film: { src: address('vod.mpd') } });
    await reaches(page, 'film', 0.2);
    await page.evaluate(() => {
      const { video: element } = window.players.film;
      const measure = element.getVideoPlaybackQuality.bind(element);
      element.getVideoPlaybackQuality = () => {
        const { totalVideoFrames, creationTime } = measure();
        return { totalVideoFrames, creationTime, droppedVideoFrames: totalVideoFrames };
      };
    });
    // Shaka looks every two seconds.
    await reaches(page, 'film', 5);
    assert.deepEqual((await state(page)).levels, [90, 180]);
  });

  check('a picked quality stays, and automatic quality comes back', async context => {
    const src = address('vod.mpd');
    const page = await open(context, { film: { src } });
    // A slow computer can take the rest of the film to show a quality, and after its end nothing new shows.
    await page.evaluate(() => { window.players.film.video.loop = true; });
    await reaches(page, 'film', 0.2);
    for (const [level, height] of [[0, 90], [1, 180]]) {
      await choose(page, 'quality', level);
      await page.waitForFunction(size => window.players.film.video.videoHeight === size, height);
      const { requested, current } = await state(page);
      assert.deepEqual([requested, current], [level, level]);
      await choose(page, 'audio', level);
      await page.waitForFunction(() => window.players.film.video.readyState >= 3);
      assert.deepEqual([(await state(page)).current, (await record(page, 'film')).audio], [level, ['English', 'German'][level]]);
    }
    await choose(page, 'quality', -1);
    assert.equal((await state(page)).requested, -1);
    await reaches(page, 'film', 2);
    await clean(page);
  });

  check('audio and subtitles follow the choice of the viewer', async context => {
    const src = address('vod.mpd');
    const page = await open(context, { film: { src } });
    await reaches(page, 'film', 0.3);
    await choose(page, 'subtitle', 0);
    await shows(page, 'English one');
    await choose(page, 'subtitle', 1);
    await shows(page, 'Deutsch one');
    await page.evaluate(() => { window.players.film.video.currentTime = 4.5; });
    await shows(page, '<i>Deutsch</i> two');
    await choose(page, 'subtitle', -1);
    await shows(page, '');
    // Signs in a foreign language still show while subtitles are off.
    await choose(page, 'audio', 1);
    await shows(page, '<i>Deutsch sign</i> two');
    const { audio, subtitle } = await record(page, 'film');
    assert.deepEqual([audio, subtitle], ['German', '-1']);
    await choose(page, 'audio', 0);
    await shows(page, '');
    await clean(page);
  });

  check('a stream in whole files plays, as in the on-demand profile', async context => {
    const src = address('file.mpd');
    const page = await open(context, { film: { src } });
    await reaches(page, 'film', 1);
    await page.evaluate(() => { window.players.film.video.currentTime = 6; });
    await reaches(page, 'film', 6.5);
    assert.deepEqual((await state(page)).levels, [90, 180]);
    assert(askedFor(src, /-file\.mp4$/) > 2);
    await clean(page);
  });

  check('a live stream stays at its edge, goes back in its window, and returns', async context => {
    const page = await open(context, { live: { src: address('live.mpd'), setup: { attributes: { controls: '' } } } });
    await isLive(page);
    const { live } = await state(page, 'live');
    assert.equal(live.kind, 'live');
    assert(live.canSeek && live.edge - live.start > 5, JSON.stringify(live));
    const behind = ({ live: { edge }, time }) => edge - time;
    const first = await state(page, 'live');
    await page.waitForTimeout(3000);
    const later = await state(page, 'live');
    assert(later.time - first.time > 2, 'it plays on');
    assert(later.live.edge > first.live.edge && later.live.start > first.live.start, 'the window moves');
    assert(Math.abs(behind(later) - behind(first)) < 1, `from ${behind(first)} to ${behind(later)} behind`);
    const button = await goLive(page);
    assert(await button.evaluate(element => element.hidden), 'it starts live');
    await page.evaluate(() => {
      const engine = window.players.live.player.streamPlayer;
      engine.seekLive(engine.getLiveWindow().start + 1);
    });
    await page.waitForFunction(element => !element.hidden, button);
    await isLive(page);
    assert(behind(await state(page, 'live')) > 5);
    await button.evaluate(element => element.click());
    await page.waitForFunction(element => element.hidden, button);
    await isLive(page);
    await clean(page, 'live');
  });

  check('a live stream with a small window offers no seeking', async context => {
    const page = await open(context, { live: { src: address('short.mpd') } });
    await isLive(page);
    const { live, time } = await state(page, 'live');
    assert.equal(live.canSeek, false);
    await page.waitForFunction(start => window.players.live.video.currentTime > start + 2, time);
    await clean(page, 'live');
  });

  check('a live stream goes on after its server was away', async context => {
    let away = false;
    const src = address('live.mpd', async (name, from, response) => {
      if (away) response.writeHead(503).end();
      return !away;
    });
    const page = await open(context, { live: { src } });
    await isLive(page);
    away = true;
    await page.waitForTimeout(6000);
    away = false;
    const { time } = await state(page, 'live');
    await page.waitForFunction(start => window.players.live.video.currentTime > start + 3, time);
    const { live, time: now } = await state(page, 'live');
    assert(now >= live.start, 'it plays within the window');
    await clean(page, 'live');
  });

  check('a live stream ends with an error when its server stays away', async context => {
    let away = false;
    const page = await open(context, { live: { src: address('live.mpd', async (name, from, response) => {
      if (away) response.writeHead(503).end();
      return !away;
    }) } });
    page.setDefaultTimeout(45000);
    await isLive(page);
    away = true;
    assert.equal((await failure(page, 'live')).code, 'unavailable');
  });

  check('a live stream that is refused asks for nothing more', async context => {
    const access = expiring(() => false);
    const src = address('live.mpd', async () => !access.isExpired());
    const page = await open(context, { live: { src } });
    await isLive(page);
    access.expire();
    assert.equal((await failure(page, 'live')).code, 'authorization');
    // Its manifest asks to be loaded again every second.
    await page.waitForTimeout(1500);
    const asked = askedFor(src);
    await page.waitForTimeout(5000);
    assert.equal(askedFor(src), asked);
  });

  check('a live stream under a request policy goes on after an error page without CORS headers', async context => {
    let away = false;
    let refused = 0;
    const src = address('live.mpd', async (name, from, response) => {
      if (away) {
        refused++;
        response.removeHeader('Access-Control-Allow-Origin');
        response.writeHead(502).end();
      }
      return !away;
    });
    const requests = { rules: [{ origins: [media.url], headers: { 'X-Access': 'private-pass' } }] };
    const page = await open(context, { live: { src, setup: { properties: { requests } } } });
    await isLive(page);
    away = true;
    await until(() => refused > 1, 'refusing requests');
    await page.waitForTimeout(3000);
    away = false;
    const { time } = await state(page, 'live');
    await page.waitForFunction(start => window.players.live.video.currentTime > start + 3, time);
    await clean(page, 'live');
  });

  check('an address without an extension plays with a hint or the type of the response', async context => {
    const page = await open(context, {
      hint: { src: address('unnamed'), setup: { attributes: { 'source-type': 'dash' } } },
      response: { src: address('stream') },
    });
    for (const name of ['hint', 'response']) {
      await reaches(page, name, 0.5);
      assert.deepEqual((await state(page, name)).levels, [90, 180]);
      await clean(page, name);
    }
  });

  for (const [file, rule, expected] of [
    ['protected.mpd', true, 'unsupported'],
    ['broken.mpd', true, 'corrupt'],
    ['vod.mpd', false, 'authorization'],
    ['vod.mpd', async name => !segment.test(name), 'authorization'],
  ]) {
    check(`${file} ${rule === true ? 'cannot play' : `refused ${rule ? 'in its segments' : 'as a whole'}`}: ${expected}`, async context => {
      const page = await open(context, { film: { src: address(file, rule) } });
      const { code, backend } = await failure(page, 'film');
      assert.deepEqual([code, backend], [expected, 'dash']);
      await page.waitForTimeout(300);
      assert.equal((await record(page, 'film')).errors.length, 1);
    });
  }

  check('licensed.mpd cannot play either, and nobody asks for its license', async context => {
    let asked = 0;
    await context.route(LICENSE_URL, route => {
      asked++;
      const key = { kty: 'oct', kid: 'EAAAABAAEAAQABAAAAAAAQ', k: 'EAAAABAAEAAQABAAAAAAAQ' };
      return route.fulfill({ json: { keys: [key], type: 'temporary' }, headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    const page = await open(context, { film: { src: address('licensed.mpd') } });
    assert.equal((await failure(page, 'film')).code, 'unsupported');
    assert.equal(asked, 0);
  });

  check('a Smooth Streaming manifest is named in the error, and no engine loads for it', async context => {
    const page = await open(context, { film: { src: address('smooth') } });
    const { code, message } = await failure(page, 'film');
    assert.equal(code, 'unsupported');
    assert.match(message, /Smooth Streaming.*HLS or DASH/);
    assert.equal((await record(page, 'film')).errors.length, 1);
    assert.equal(await page.evaluate(() => !!window.players.film.player.streamPlayer), false);
  });

  check('every request follows the request policy', async context => {
    const src = address('vod.mpd');
    const requests = { rules: [{ origins: [media.url], headers: { 'X-Access': 'private-pass' } }] };
    const page = await open(context, { film: { src, setup: { properties: { requests } } } });
    await reaches(page, 'film', 0.3);
    await choose(page, 'subtitle', 0);
    await shows(page, 'English one');
    const own = media.requests.filter(({ token }) => src.includes(`/${token}/`));
    for (const files of [/^vod\.mpd$/, segment, /^subtitle-en\.vtt$/]) {
      const asked = own.filter(({ name }) => files.test(name));
      assert(asked.length && asked.every(({ headers }) => headers['x-access'] === 'private-pass'), `${files}`);
    }
    await clean(page);
  });

  check('added headers do not follow a redirect to another server', async context => {
    const target = address('vod.mpd', true, cdn);
    const src = address('vod.mpd', { location: target.replace(/\/[^/]+$/, '') });
    const requests = { rules: [{ origins: [media.url], headers: { 'X-Access': 'private-pass' } }] };
    const page = await open(context, { film: { src, setup: { properties: { requests } } } });
    await failure(page, 'film');
    assert.equal(askedFor(target), 0);
    // Without added headers, a redirect is fine, and the segments come from there.
    const plain = await open(context, { film: { src } });
    await reaches(plain, 'film', 0.5);
    assert(askedFor(target, segment) > 0);
  });

  for (const policy of [false, true]) {
    check(`a stream goes on at a new address, with the choices of the viewer${policy ? ', under a request policy' : ''}`, async context => {
      const access = expiring(fromSegment(4));
      const first = address('vod.mpd', access.rule);
      const setup = { properties: policy ? { requests: { rules: [{ origins: [media.url], headers: { 'X-Access': 'private-pass' } }] } } : {} };
      const page = await open(context, { film: { src: first, answers: [address('vod.mpd')], setup } });
      await reaches(page, 'film', 0.3);
      await choose(page, 'quality', 0);
      await choose(page, 'audio', 1);
      await choose(page, 'subtitle', 1);
      await page.evaluate(() => { window.players.film.video.playbackRate = 1.25; });
      await reaches(page, 'film', 2.5);
      const before = await record(page, 'film');
      await page.evaluate(() => { window.players.film.lowest = Infinity; });
      access.expire();
      await asks(page, 'film');
      await reaches(page, 'film', 6.5);
      const after = await record(page, 'film');
      assert.deepEqual(after.asked, [{ mediaId: 'film', url: first, code: 'authorization' }]);
      assert.deepEqual(after.errors, []);
      assert(after.lowest >= before.time - 0.3, `went back from ${before.time} to ${after.lowest}`);
      assert.deepEqual([after.paused, after.rate, after.level, after.audio, after.cues], [false, 1.25, 0, 'German', ['<i>Deutsch</i> two']]);
      assert.equal(after.subtitle, before.subtitle);
      assert.deepEqual((await state(page)).size, [160, 90]);
    });
  }

  check('a paused stream stays paused where it was at a new address', async context => {
    const page = await open(context, { film: { src: address('vod.mpd') } });
    await reaches(page, 'film', 1.5);
    await page.evaluate(() => window.players.film.video.pause());
    const { time } = await record(page, 'film');
    const next = address('vod.mpd');
    await page.evaluate(src => { window.players.film.player.src = src; }, next);
    await until(() => askedFor(next, segment), 'loading the new address');
    await page.waitForFunction(() => window.players.film.video.readyState >= 3);
    await page.waitForTimeout(300);
    const after = await record(page, 'film');
    assert(Math.abs(after.time - time) < 0.1, `moved from ${time} to ${after.time}`);
    assert.equal(after.paused, true);
    await page.evaluate(() => window.players.film.video.play());
    await reaches(page, 'film', time + 1);
    await clean(page);
  });

  check('a live stream whose address expires goes on at its edge', async context => {
    const access = expiring(() => false);
    const page = await open(context, { live: { src: address('live.mpd', async () => !access.isExpired()), answers: [address('live.mpd')] } });
    await isLive(page);
    const before = await state(page, 'live');
    access.expire();
    await asks(page, 'live');
    await isLive(page);
    await page.waitForFunction(start => window.players.live.video.currentTime > start + 3, before.time);
    const { live, time } = await state(page, 'live');
    assert(Math.abs((live.edge - time) - (before.live.edge - before.time)) < 1.5, `${live.edge - time} behind`);
    const { asked, errors } = await record(page, 'live');
    assert.deepEqual([asked.length, asked[0].code, errors], [1, 'authorization', []]);
  });

  check('another source can take the place of a stream at once', async context => {
    const page = await open(context, { film: { src: address('vod.mpd') } });
    await reaches(page, 'film', 0.5);
    for (const [file, height] of [['clip.mp4', 180], ['vod.mpd', null], ['clip.mp4', 180]]) {
      await page.evaluate(src => {
        window.players.film.player.mediaId = src;
        window.players.film.player.src = src;
      }, address(file));
      if (height === null) await page.waitForTimeout(150);
      else {
        await reaches(page, 'film', 1);
        assert(await page.evaluate(() => window.players.film.video.currentSrc.endsWith('clip.mp4')), 'the file plays');
      }
    }
    const shown = await page.evaluate(() => Array.from(window.players.film.video.textTracks).filter(({ mode }) => mode !== 'disabled').length);
    assert.equal(shown, 0);
    await clean(page);
  });

  check('a subtitle file of the page works over a stream', async context => {
    const subtitles = [{ src: `data:text/vtt,${encodeURIComponent(dashFile('subtitle-en.vtt'))}`, label: 'Page', default: true }];
    const page = await open(context, { film: { src: address('vod.mpd'), subtitles } });
    await reaches(page, 'film', 0.5);
    await shows(page, 'English one');
    await choose(page, 'audio', 1);
    await page.waitForTimeout(300);
    await shows(page, 'English one');
    await clean(page);
  });

  check('React: a recording plays with its menus', async context => {
    const page = await openReact(context, address('vod.mpd'));
    await page.evaluate(() => { document.querySelector('video').loop = true; });
    await pick(page, 'Quality', /90p/);
    await page.waitForFunction(() => document.querySelector('video').videoHeight === 90);
    await pick(page, 'Quality', /180p/);
    await page.waitForFunction(() => document.querySelector('video').videoHeight === 180);
    await pick(page, 'Quality', /Auto/);
    await pick(page, 'Audio track', /German/);
    await pick(page, 'Subtitles', /^English/);
    await page.waitForFunction(() => Array.from(document.querySelector('video').textTracks)
      .some(({ mode, activeCues }) => mode === 'showing' && /English/.test(activeCues?.[0]?.text)));
  });

  check('React: a live stream goes back in its window and returns', async context => {
    const page = await openReact(context, address('live.mpd'));
    const seek = page.getByRole('slider', { name: 'Live seek position' });
    const button = page.getByRole('button', { name: 'Go Live' });
    await page.locator('video').hover();
    await seek.waitFor();
    // A slow start leaves it up to two seconds behind, and then the button shows as well. The start of
    // the window moves on, so Shaka goes back to a place that is three seconds behind or more.
    const slider = await seek.elementHandle();
    const nearEdge = live => page.waitForFunction(([{ max, valueAsNumber }, expected]) => max - valueAsNumber < 2.5 === expected, [slider, live]);
    await nearEdge(true);
    await seek.focus();
    await page.keyboard.press('Home');
    await nearEdge(false);
    await button.waitFor();
    await page.waitForFunction(() => document.querySelector('video').readyState >= 3);
    await button.click();
    await nearEdge(true);
  });

  await session.run(checks);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

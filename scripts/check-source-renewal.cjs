'use strict';

/**
 * Checks in a real browser that playback goes on when the address of a source expires. The unit
 * tests cannot show that hls.js and the video element take a new address in the middle of a video.
 *
 * Two local servers give each address a token and refuse it once it has expired. Run against a
 * production server that serves this checkout's build. The recordings in `fixtures` are fragmented
 * MP4 files, 8 seconds of VP9 and of Opus, with one fragment for each second.
 */

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { chromium } = require('playwright');

const appURL = process.env.LIGHTBIRD_TEST_URL || 'http://127.0.0.1:9002';

/** Splits a recording into the part every segment needs, and one segment for each fragment. */
function readRecording(name) {
  const file = readFileSync(join(__dirname, 'fixtures', name));
  const boxes = [];
  for (let at = 0; at < file.length; at += file.readUInt32BE(at)) {
    boxes.push({ type: file.toString('latin1', at + 4, at + 8), bytes: file.subarray(at, at + file.readUInt32BE(at)) });
  }
  const moov = boxes.find(({ type }) => type === 'moov').bytes;
  const mdhd = moov.indexOf('mdhd') + 4;
  const timescale = moov.readUInt32BE(mdhd + (moov[mdhd] ? 20 : 12));
  const segments = boxes.flatMap(({ type, bytes }, i) => type === 'moof' ? [Buffer.concat([bytes, boxes[i + 1].bytes])] : []);
  const starts = segments.map(bytes => {
    const tfdt = bytes.indexOf('tfdt') + 4;
    return (bytes[tfdt] ? Number(bytes.readBigUInt64BE(tfdt + 4)) : bytes.readUInt32BE(tfdt + 4)) / timescale;
  });
  return {
    segments,
    init: Buffer.concat(boxes.slice(0, boxes.findIndex(({ type }) => type === 'moof')).map(({ bytes }) => bytes)),
    durations: starts.map((start, i) => (starts[i + 1] ?? start + 1) - start),
  };
}

const video = readRecording('renewal-video.mp4');
const audio = readRecording('renewal-audio.mp4');
/** Browsers read a file in blocks that are larger than the recording, so padding keeps its halves apart. */
const padding = Buffer.alloc(256 * 1024);
padding.writeUInt32BE(padding.length);
padding.write('free', 4, 'latin1');
const firstHalf = Buffer.concat([video.init, ...video.segments.slice(0, 4), padding]);
const clip = Buffer.concat([firstHalf, ...video.segments.slice(4)]);
const LIVE_WINDOW = 7;
const liveBegan = Date.now() - 60_000;

function mediaPlaylist({ durations }, prefix) {
  return ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:2', '#EXT-X-PLAYLIST-TYPE:VOD', `#EXT-X-MAP:URI="${prefix}init.mp4"`,
    ...durations.flatMap((duration, i) => [`#EXTINF:${duration.toFixed(3)},`, `${prefix}${i}.m4s`]), '#EXT-X-ENDLIST'].join('\n');
}

/** Repeats the recording for ever. A segment keeps its number and time of day at every address. */
function livePlaylist() {
  const count = video.segments.length;
  const loop = video.durations.reduce((sum, duration) => sum + duration, 0);
  const startOf = number => Math.floor(number / count) * loop
    + video.durations.slice(0, number % count).reduce((sum, duration) => sum + duration, 0);
  let next = 0;
  while (startOf(next + 1) * 1000 <= Date.now() - liveBegan) next++;
  const first = next - LIVE_WINDOW;
  const lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:2', `#EXT-X-MEDIA-SEQUENCE:${first}`,
    `#EXT-X-DISCONTINUITY-SEQUENCE:${Math.floor(first / count)}`, '#EXT-X-MAP:URI="video-init.mp4"'];
  for (let number = first; number < next; number++) {
    if (number > first && number % count === 0) lines.push('#EXT-X-DISCONTINUITY');
    lines.push(`#EXT-X-PROGRAM-DATE-TIME:${new Date(liveBegan + startOf(number) * 1000).toISOString()}`,
      `#EXTINF:${video.durations[number % count].toFixed(3)},`, `video-${number % count}.m4s`);
  }
  return lines.join('\n');
}

/** hls.js reads the codec from here only. */
const oneVariant = uri => `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000,CODECS="vp09.00.10.08"\n${uri}`;
const subtitle = text => `WEBVTT\n\n00:00.000 --> 00:09.000\n${text}`;
const files = {
  'master.m3u8': () => ['#EXTM3U', '#EXT-X-VERSION:7',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8?en"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Deutsch",LANGUAGE="de",AUTOSELECT=YES,URI="audio.m3u8?de"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="English",LANGUAGE="en",URI="en.m3u8"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="Deutsch",LANGUAGE="de",URI="de.m3u8"',
    ...[[400_000, '320x180'], [800_000, '640x360']].flatMap(([bandwidth, size]) => [
      `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${size},CODECS="vp09.00.10.08,opus",AUDIO="a",SUBTITLES="s"`, `video.m3u8?${size}`,
    ])].join('\n'),
  'video.m3u8': () => mediaPlaylist(video, 'video-'),
  'audio.m3u8': () => mediaPlaylist(audio, 'audio-'),
  'live-video.m3u8': livePlaylist,
  'silent.m3u8': () => oneVariant('video.m3u8'),
  'live.m3u8': () => oneVariant('live-video.m3u8'),
  'clip.mp4': () => clip,
  'en.vtt': () => subtitle('English'),
  'de.vtt': () => subtitle('Deutsch'),
};
for (const language of ['en', 'de']) {
  files[`${language}.m3u8`] = () => ['#EXTM3U', '#EXT-X-TARGETDURATION:9', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXTINF:9,', `${language}.vtt`, '#EXT-X-ENDLIST'].join('\n');
}
for (const [name, recording] of Object.entries({ video, audio })) {
  files[`${name}-init.mp4`] = () => recording.init;
  recording.segments.forEach((bytes, i) => { files[`${name}-${i}.m4s`] = () => bytes; });
}

/**
 * Serves `/<token>/<file>`. `tokens` decides about each address: true lets it pass, false refuses it,
 * a function decides for each file, and can wait, and `{ location }` sends it to another origin.
 */
async function startOrigin(host, tokens) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const [, token, name] = new URL(request.url, 'http://localhost').pathname.split('/');
    const rule = tokens.get(token) ?? false;
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', 'Range');
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    response.setHeader('Cache-Control', 'no-store');
    if (request.method === 'OPTIONS') return response.writeHead(204).end();
    requests.push({ token, name });
    if (rule.location) return response.writeHead(302, { Location: `${rule.location}/${name}` }).end();
    const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range) ?? [];
    if (!(typeof rule === 'function' ? await rule(name, Number(from ?? 0), response) : rule)) {
      if (!response.headersSent && !response.destroyed) response.writeHead(403).end();
      return;
    }
    const body = Buffer.from(files[name]?.() ?? '');
    response.setHeader('Content-Type', name.endsWith('.mp4') ? 'video/mp4' : 'application/octet-stream');
    response.setHeader('Accept-Ranges', 'bytes');
    if (from === undefined || Number(from) >= body.length) return response.writeHead(body.length ? 200 : 404).end(body);
    const end = to ? Math.min(Number(to), body.length - 1) : body.length - 1;
    response.writeHead(206, { 'Content-Range': `bytes ${from}-${end}/${body.length}` }).end(body.subarray(Number(from), end + 1));
  });
  await new Promise(resolve => server.listen(0, host, resolve));
  const { port } = server.address();
  return {
    url: `http://${host === '127.0.0.1' ? host : 'localhost'}:${port}`,
    requests,
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }),
  };
}

/** Lets everything pass until `name` is asked for, and refuses from there once `expire` is called. */
function expiring(isRefused) {
  let expire;
  let expired = false;
  const gate = new Promise(resolve => { expire = resolve; }).then(() => { expired = true; });
  return {
    expire,
    expired: gate,
    isExpired: () => expired,
    rule: async name => {
      if (!expired && !isRefused(name)) return true;
      await gate;
      return false;
    },
  };
}
const fromSegment = first => name => Number(/^video-(\d+)\.m4s$/.exec(name)?.[1] ?? -1) >= first;

/**
 * Opens players by name. Each answer of a hook is an address, `null`, `'reject'`, `'wait'`, or
 * `{ src }` to set the address itself and return nothing.
 */
async function open(context, players) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(appURL + '/playground', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => customElements.get('lightbird-player'));
  await page.evaluate(options => {
    document.querySelectorAll('lightbird-player').forEach(player => player.remove());
    window.players = {};
    for (const [name, { src, answers, subtitles, id = name, autoplay = true }] of Object.entries(options)) {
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
  const engine = player.hlsPlayer;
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

async function main() {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;
  const browser = await chromium.launch({ executablePath, args: ['--autoplay-policy=no-user-gesture-required'] });
  const tokens = new Map();
  const media = await startOrigin('127.0.0.1', tokens);
  const cdn = await startOrigin('localhost', tokens);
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

  const checks = [];
  const check = (name, run) => checks.push({ name, run });

  check('a recorded stream goes on before the segment that was refused, with the choices of the viewer', async context => {
    const access = expiring(fromSegment(4));
    const first = address('master.m3u8', access.rule);
    const second = address('master.m3u8');
    const page = await open(context, { film: { src: first, answers: [second] } });
    await reaches(page, 'film', 0.5);
    await page.evaluate(async () => {
      const { player, video } = window.players.film;
      window.engine = player.hlsPlayer;
      window.engine.setQualityLevel(1);
      await window.engine.switchAudioTrack(window.engine.getAudioTracks().find(({ name }) => name === 'Deutsch').id);
      await window.engine.switchSubtitle(window.engine.getSubtitles().find(({ name }) => name === 'Deutsch').id);
      video.playbackRate = 1.25;
    });
    await page.waitForFunction(() => window.engine.getActiveSubtitleTrackId() !== '-1');
    await reaches(page, 'film', 2.5);
    const before = await record(page, 'film');
    await page.evaluate(() => { window.players.film.lowest = Infinity; });
    access.expire();
    await reaches(page, 'film', 6);
    const after = await record(page, 'film');
    assert.deepEqual(after.asked, [{ mediaId: 'film', url: first, code: 'authorization' }]);
    assert.deepEqual(after.errors, []);
    assert(after.lowest >= before.time - 0.3, `went back from ${before.time} to ${after.lowest}`);
    assert.equal(after.paused, false);
    for (const key of ['rate', 'level', 'audio', 'subtitle']) assert.equal(after[key], before[key], key);
    assert.deepEqual([after.rate, after.level, after.audio, after.cues], [1.25, 1, 'Deutsch', ['Deutsch']]);
    assert(await page.evaluate(() => window.engine === window.players.film.player.hlsPlayer), 'the session stays');
  });

  check('a paused stream stays paused where it was', async context => {
    const access = expiring(fromSegment(4));
    const page = await open(context, { film: { src: address('silent.m3u8', access.rule), answers: [address('silent.m3u8')] } });
    await reaches(page, 'film', 1.5);
    await page.evaluate(() => window.players.film.video.pause());
    const before = await record(page, 'film');
    access.expire();
    await asks(page, 'film');
    await page.waitForFunction(() => {
      const { buffered } = window.players.film.video;
      return buffered.length && buffered.end(buffered.length - 1) > 6;
    });
    const after = await record(page, 'film');
    assert(Math.abs(after.time - before.time) < 0.1, `moved from ${before.time} to ${after.time}`);
    assert.equal(after.paused, true);
    await page.evaluate(() => window.players.film.video.play());
    await reaches(page, 'film', 5);
  });

  check('a live stream goes on at the live edge', async context => {
    const access = expiring(() => false);
    const page = await open(context, { live: { src: address('live.m3u8', access.rule), answers: [address('live.m3u8')] } });
    const date = () => page.evaluate(() => window.players.live.player.hlsPlayer.hls.playingDate?.getTime());
    const plays = () => page.waitForFunction(() => {
      const { video } = window.players.live;
      return !video.paused && video.readyState >= 3 && !video.seeking && window.players.live.player.hlsPlayer.hls.playingDate;
    });
    await plays();
    const delay = Date.now() - await date();
    access.expire();
    await asks(page, 'live');
    await plays();
    const from = await date();
    await page.waitForFunction(start => window.players.live.player.hlsPlayer.hls.playingDate?.getTime() > start + 2000, from);
    const after = await record(page, 'live');
    assert.equal(after.asked.length, 1);
    assert.deepEqual(after.errors, []);
    assert(Date.now() - await date() < delay + 2500, 'it must stay as close to the live edge');
  });

  check('a viewer who is behind in a live stream stays at the same moment', async context => {
    const access = expiring(() => false);
    const next = address('live.m3u8');
    const page = await open(context, { live: { src: address('live.m3u8', access.rule), answers: [next] } });
    const date = () => page.evaluate(() => window.players.live.player.hlsPlayer.hls.playingDate?.getTime());
    await page.waitForFunction(() => window.players.live.player.hlsPlayer?.hls?.playingDate && window.players.live.video.played.length);
    await page.evaluate(() => {
      const { video } = window.players.live;
      video.pause();
      video.currentTime = video.seekable.start(0) + 2.5;
    });
    await page.waitForFunction(() => {
      const { video } = window.players.live;
      return !video.seeking && video.readyState >= 2;
    });
    const before = await date();
    access.expire();
    await asks(page, 'live');
    // By then the old stream, which was ready and paused too, is gone.
    await until(() => askedFor(next, /^video-\d/), 'loading video from the new address');
    await page.waitForFunction(() => {
      const { video, player } = window.players.live;
      return !video.seeking && video.readyState >= 2 && player.hlsPlayer.hls.playingDate;
    });
    const after = await date();
    const oldest = await page.evaluate(() => window.players.live.player.hlsPlayer.hls.latestLevelDetails.fragments[0].programDateTime);
    assert(Math.abs(after - Math.max(before, oldest)) < 1500, `moved by ${after - before} ms`);
    assert.equal((await record(page, 'live')).paused, true);
  });

  check('a redirect leads the new address to another origin', async context => {
    const access = expiring(fromSegment(3));
    const target = address('', true, cdn).slice(0, -1);
    const page = await open(context, {
      film: { src: address('silent.m3u8', access.rule), answers: [address('silent.m3u8', { location: target })] },
    });
    await reaches(page, 'film', 1);
    access.expire();
    await reaches(page, 'film', 5);
    assert(cdn.requests.some(({ name }) => name === 'video-5.m4s'), 'segments come from the final origin');
    assert.deepEqual((await record(page, 'film')).errors, []);
  });

  for (const [name, file] of [['stream', 'silent.m3u8'], ['file', 'clip.mp4']]) {
    check(`a ${name} that was refused shows its error, and the viewer can try again`, async context => {
      const src = address(file, false);
      const page = await open(context, { film: { src, answers: ['reject', address(file)] } });
      const error = await failure(page, 'film');
      assert.equal(error.retryable, true);
      await page.locator('lightbird-player').getByRole('button', { name: 'Retry playback' }).click();
      await reaches(page, 'film', 1);
      assert.deepEqual((await record(page, 'film')).asked.map(({ url }) => url), [src, src]);
    });

    check(`a host that declines gets no second question for a ${name}`, async context => {
      const page = await open(context, { film: { src: address(file, false), answers: [null] } });
      await failure(page, 'film');
      await page.waitForTimeout(500);
      assert.equal((await record(page, 'film')).asked.length, 1);
    });
  }

  for (const file of ['silent.m3u8', 'clip.mp4']) {
    check(`a pause before the first frame of ${file} stays`, async context => {
      const access = expiring(() => true);
      const src = address(file, access.rule);
      const page = await open(context, { film: { src, answers: [address(file)] } });
      // Before the address is set, a pause has no effect on a start by itself.
      await until(() => askedFor(src), 'asking for the first address');
      await page.evaluate(async () => {
        const { video } = window.players.film;
        video.play().catch(() => {});
        video.pause();
      });
      access.expire();
      await asks(page, 'film');
      await page.waitForFunction(() => window.players.film.video.readyState === 4);
      await page.waitForTimeout(500);
      const { paused, time } = await record(page, 'film');
      assert.deepEqual([paused, time], [true, 0]);
    });

    check(`a hook can set the address of ${file} itself`, async context => {
      const page = await open(context, { film: { src: address(file, false), answers: [{ src: address(file) }] } });
      await reaches(page, 'film', 1);
      const { asked, errors } = await record(page, 'film');
      assert.deepEqual([asked.length, errors], [1, []]);
    });

    check(`a subtitle file of the page stays on or off over ${file}`, async context => {
      const src = file === 'clip.mp4' ? file : 'master.m3u8';
      const subtitles = [{ src: address('en.vtt'), label: 'Page', default: true }];
      const page = await open(context, { film: { src: address(src), subtitles } });
      await reaches(page, 'film', 0.5);
      for (const mode of ['showing', 'disabled']) {
        const modes = () => page.evaluate(() => Array.from(window.players.film.video.textTracks).map(track => [track.label, track.mode]));
        await page.evaluate(value => { window.players.film.video.querySelector('track').track.mode = value; }, mode);
        await page.waitForTimeout(100);
        const next = address(src);
        await page.evaluate(url => { window.players.film.player.src = url; }, next);
        await until(() => askedFor(next, /^(video-\d|clip)/), 'loading the new address');
        await page.waitForFunction(() => window.players.film.video.readyState >= 3);
        await page.waitForTimeout(300);
        const shown = (await modes()).filter(([, value]) => value === 'showing').map(([label]) => label);
        assert.deepEqual(shown, mode === 'showing' ? ['Page'] : [], mode);
      }
    });
  }

  check('a segment that every address refuses ends after two new addresses', async context => {
    const refusing = async name => !fromSegment(4)(name);
    const answers = Array.from({ length: 5 }, () => address('silent.m3u8', refusing));
    const page = await open(context, { film: { src: address('silent.m3u8', refusing), answers, autoplay: false } });
    assert.equal((await failure(page, 'film')).code, 'authorization');
    await page.waitForTimeout(500);
    const { asked, errors } = await record(page, 'film');
    assert.deepEqual([asked.length, errors.length], [2, 1]);
  });

  check('an answer that comes after the viewer has moved on changes nothing', async context => {
    const late = address('silent.m3u8');
    const page = await open(context, { film: { src: address('silent.m3u8', false), answers: ['wait'] } });
    await asks(page, 'film');
    await page.evaluate(src => {
      const { player } = window.players.film;
      player.mediaId = 'next';
      player.src = src;
    }, address('clip.mp4'));
    await reaches(page, 'film', 0.5);
    await page.evaluate(url => window.players.film.answer(url), late);
    await reaches(page, 'film', 2);
    const { errors } = await record(page, 'film');
    assert.deepEqual(errors, []);
    assert.equal(askedFor(late), 0);
  });

  check('two players each get the address of their own media', async context => {
    const access = { one: expiring(fromSegment(3)), two: expiring(fromSegment(3)) };
    const next = { one: address('silent.m3u8'), two: address('silent.m3u8') };
    const page = await open(context, {
      one: { src: address('silent.m3u8', access.one.rule), answers: [next.one] },
      two: { src: address('silent.m3u8', access.two.rule), answers: [next.two] },
    });
    await Promise.all(['one', 'two'].map(name => reaches(page, name, 1)));
    access.one.expire();
    access.two.expire();
    for (const name of ['one', 'two']) {
      await reaches(page, name, 5);
      const { asked, errors } = await record(page, name);
      assert.deepEqual([asked.length, asked[0].mediaId, errors.length], [1, name, 0]);
      assert(askedFor(next[name]) > 0);
    }
  });

  check('a file goes on when its address expires during the download', async context => {
    const access = expiring(() => false);
    // Sends the first half, and ends the connection when the address expires. Without ranges, as the
    // browser would look at every fragment of the file before it starts.
    const first = address('clip.mp4', async (name, from, response) => {
      if (access.isExpired()) return false;
      response.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': clip.length });
      response.write(firstHalf);
      await access.expired;
      response.destroy();
      return false;
    });
    const page = await open(context, { film: { src: first, answers: [address('clip.mp4')] } });
    await reaches(page, 'film', 1.5);
    const before = await record(page, 'film');
    await page.evaluate(() => { window.players.film.lowest = Infinity; });
    access.expire();
    await reaches(page, 'film', 6);
    const after = await record(page, 'film');
    assert.equal(after.asked.length, 1);
    assert.deepEqual(after.errors, []);
    assert(after.lowest >= before.time - 0.3, `went back from ${before.time} to ${after.lowest}`);
  });

  for (const file of ['silent.m3u8', 'clip.mp4']) {
    check(`a host can change the address of ${file} before it expires`, async context => {
      const next = address(file);
      const page = await open(context, { film: { src: address(file) } });
      await reaches(page, 'film', 2);
      const { time } = await record(page, 'film');
      await page.evaluate(src => {
        window.players.film.lowest = Infinity;
        window.players.film.player.src = src;
      }, next);
      await reaches(page, 'film', time + 1.5);
      assert((await record(page, 'film')).lowest >= time - 0.3, 'it goes on where it was');
      assert(askedFor(next) > 0);
    });
  }

  try {
    const only = process.argv[2];
    const queue = checks.filter(({ name }) => !only || name.includes(only));
    let failed = 0;
    // Each check has a browser profile and addresses of its own, so a few can run side by side.
    await Promise.all(Array.from({ length: 3 }, async () => {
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

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

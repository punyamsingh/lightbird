'use strict';

/**
 * Checks in a real browser that playback goes on when the address of a source expires. The unit
 * tests cannot show that hls.js and the video element take a new address in the middle of a video.
 *
 * Two local servers give each address a token and refuse it once it has expired. Run against a
 * production server that serves this checkout's build.
 */

const assert = require('node:assert/strict');
const { expiring, readRecording } = require('./stream-server.cjs');
const { asks, failure, openPlayers: open, reaches, record, startSession } = require('./stream-players.cjs');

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

const fromSegment = first => name => Number(/^video-(\d+)\.m4s$/.exec(name)?.[1] ?? -1) >= first;

async function main() {
  const session = await startSession(name => files[name]?.());
  const { address, askedFor, until, cdn } = session;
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
      window.engine = player.streamPlayer;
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
    assert(await page.evaluate(() => window.engine === window.players.film.player.streamPlayer), 'the session stays');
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
    const date = () => page.evaluate(() => window.players.live.player.streamPlayer.hls.playingDate?.getTime());
    const plays = () => page.waitForFunction(() => {
      const { video } = window.players.live;
      return !video.paused && video.readyState >= 3 && !video.seeking && window.players.live.player.streamPlayer.hls.playingDate;
    });
    await plays();
    const delay = Date.now() - await date();
    access.expire();
    await asks(page, 'live');
    await plays();
    const from = await date();
    await page.waitForFunction(start => window.players.live.player.streamPlayer.hls.playingDate?.getTime() > start + 2000, from);
    const after = await record(page, 'live');
    assert.equal(after.asked.length, 1);
    assert.deepEqual(after.errors, []);
    assert(Date.now() - await date() < delay + 2500, 'it must stay as close to the live edge');
  });

  check('a viewer who is behind in a live stream stays at the same moment', async context => {
    const access = expiring(() => false);
    const next = address('live.m3u8');
    const page = await open(context, { live: { src: address('live.m3u8', access.rule), answers: [next] } });
    const date = () => page.evaluate(() => window.players.live.player.streamPlayer.hls.playingDate?.getTime());
    await page.waitForFunction(() => window.players.live.player.streamPlayer?.hls?.playingDate && window.players.live.video.played.length);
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
      return !video.seeking && video.readyState >= 2 && player.streamPlayer.hls.playingDate;
    });
    const after = await date();
    const oldest = await page.evaluate(() => window.players.live.player.streamPlayer.hls.latestLevelDetails.fragments[0].programDateTime);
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

  await session.run(checks);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

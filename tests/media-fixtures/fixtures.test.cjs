'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { test } = require('node:test');
const { withFixtures } = require('./server.cjs');

const inspect = (file, ...options) => JSON.parse(execFileSync(process.env.FFPROBE || 'ffprobe',
  ['-v', 'error', '-of', 'json', ...options, file], { encoding: 'utf8' }));
const bytes = async response => Buffer.from(await response.arrayBuffer());

test('generated playback corpus', async t => {
  let clock = 0;
  await withFixtures(async (url, directory) => {
    await t.test('codec profiles, tracks and progressive keyframes', () => {
      const expected = {
        'native.mp4': [['h264', 'Main'], ['aac', 'LC']],
        'native.webm': [['vp9', 'Profile 0'], ['opus', undefined]],
        'audio-only.m4a': [['aac', 'LC']],
        'audio-only.mkv': [['aac', 'LC']],
        'audio-with-unsupported-video.mkv': [['mpeg4', 'Simple Profile'], ['aac', 'LC']],
        'video-only.mkv': [['h264', 'Main']],
        'hevc.mkv': [['hevc', 'Main'], ['aac', 'LC']],
        'colours.mkv': [['h264', 'Constrained Baseline']],
        'legacy.avi': [['mpeg4', 'Simple Profile']],
        'divx.avi': [['mpeg4', 'Advanced Simple Profile'], ['mp3', undefined]],
        'h264.avi': [['h264', 'Main'], ['mp3', undefined]],
        'broadcast.ts': [['h264', 'Main'], ['aac', 'LC']],
        'camera.m2ts': [['h264', 'Main'], ['ac3', undefined]],
        'web.flv': [['h264', 'Main'], ['aac', 'LC']],
        'disc.mpg': [['mpeg2video', 'Main'], ['mp2', undefined]],
        'media.wmv': [['wmv2', undefined], ['wmav2', undefined]],
        'vc1.wmv': [['wmav2', undefined], ['vc1', 'Advanced']],
        'wmv9.wmv': [['wmapro', undefined], ['wmv3', 'Main']],
        'sorenson.flv': [['flv1', undefined], ['mp3', undefined]],
        'mpeg2.mkv': [['mpeg2video', 'Main'], ['ac3', undefined]],
        'mpeg2.avi': [['mpeg2video', 'Main'], ['ac3', undefined]],
        'tracks.mkv': [['h264', 'Main'], ['aac', 'LC'], ['aac', 'LC'],
          ['ass', undefined], ['hdmv_pgs_subtitle', undefined]],
        'languages.mkv': [['h264', 'Main'], ['aac', 'LC'], ['aac', 'LC'], ['opus', undefined]],
        'subtitles.mkv': [['h264', 'Main'], ['aac', 'LC'],
          ['subrip', undefined], ['ass', undefined], ['hdmv_pgs_subtitle', undefined]],
        'subtitles.ts': [['h264', 'Main'], ['aac', 'LC'], ['dvb_subtitle', undefined]],
        'subtitles.mp4': [['h264', 'Main'], ['aac', 'LC'], ['mov_text', undefined]],
      };
      for (const [name, streams] of Object.entries(expected)) {
        const file = join(directory, name);
        assert.deepEqual(inspect(file, '-show_streams').streams.map(s => [s.codec_name, s.profile]), streams, name);
        if (name === 'audio-only.m4a' || name === 'audio-only.mkv') continue;
        // Their encoders move key frames to where no frame depends on a later one.
        if (name === 'divx.avi' || name.startsWith('mpeg2.')) continue;
        // Windows chose them.
        if (name === 'vc1.wmv' || name === 'wmv9.wmv') continue;
        const keyInterval = name === 'languages.mkv' ? 10 : 2;
        const { packets } = inspect(file, '-select_streams', 'v:0',
          '-show_packets', '-show_entries', 'packet=pts_time,dts_time,flags');
        const times = packets.filter(packet => packet.flags.includes('K'))
          .map(packet => Number(packet.pts_time ?? packet.dts_time));
        assert.equal(times.length, 2, name);
        // MPEG streams do not count from zero.
        assert(times[0] >= 0 && (times[0] < 0.1 || /\.(ts|m2ts|mpg)$/.test(name)), name);
        assert(Math.abs(times[1] - times[0] - keyInterval) < 0.05, name);
      }
      const { streams, chapters } = inspect(join(directory, 'tracks.mkv'), '-show_streams', '-show_chapters');
      assert.deepEqual(streams.slice(1, 3).map(s => [s.tags.title, s.tags.language]),
        [['Main', 'eng'], ['Alternate', 'spa']]);
      assert.deepEqual(streams.slice(3).map(s => [s.tags.title, s.disposition.forced]),
        [['Styled text', 0], ['Bitmap', 1]]);
      assert.deepEqual(chapters.map(chapter => [chapter.tags?.title, Number(chapter.start_time), Number(chapter.end_time)]),
        [['Intro', 0, 2], ['End', 2, 4]]);
    });

    await t.test('identical media under range, ignore-range, paced and failed delivery', async () => {
      const expected = await readFile(join(directory, 'native.mp4'));
      const headers = { Range: 'bytes=32-10031' };
      const ranged = await fetch(`${url}/range/native.mp4`, { headers });
      assert.equal(ranged.status, 206);
      assert.equal(ranged.headers.get('Content-Range'), `bytes 32-10031/${expected.length}`);
      assert.deepEqual(await bytes(ranged), expected.subarray(32, 10032));
      const suffix = await fetch(`${url}/range/native.mp4`, { headers: { Range: 'bytes=-32' } });
      assert.equal(suffix.status, 206);
      assert.deepEqual(await bytes(suffix), expected.subarray(-32));
      const ignored = await fetch(`${url}/ignore-range/native.mp4`, { headers });
      assert.equal(ignored.status, 200);
      assert.equal(ignored.headers.get('Accept-Ranges'), 'none');
      assert.deepEqual(await bytes(ignored), expected);

      const begin = performance.now();
      const slow = await fetch(`${url}/slow/native.mp4`, { headers });
      assert.equal(slow.status, 206);
      assert.deepEqual(await bytes(slow), expected.subarray(32, 10032));
      assert(performance.now() - begin >= 150, 'three paced chunks should take about 180 ms');
      const aborted = await fetch(`${url}/slow/native.mp4`);
      const reader = aborted.body.getReader();
      assert(!(await reader.read()).done);
      await reader.cancel();

      assert.equal((await fetch(`${url}/fail/native.mp4`, { headers })).status, 503);
      const invalid = await fetch(`${url}/range/native.mp4`, { headers: { Range: 'bytes=999999999-' } });
      assert.equal(invalid.status, 416);
      assert.equal(invalid.headers.get('Content-Range'), `bytes */${expected.length}`);
      assert.deepEqual(await bytes(invalid), Buffer.alloc(0));
    });

    await t.test('virtual large MP4 serves a valid free box and a bounded suffix', async () => {
      const raw = await readFile(join(directory, 'native.mp4'));
      const size = 4 * 1024 ** 3;
      const large = `${url}/range/large.mp4`;
      const head = await fetch(large, { method: 'HEAD' });
      assert.equal(head.headers.get('Content-Length'), String(size));
      const boundary = await fetch(large, { headers: { Range: `bytes=${raw.length - 2}-${raw.length + 15}` } });
      assert.equal(boundary.status, 206);
      const box = await bytes(boundary);
      assert.deepEqual(box.subarray(0, 2), raw.subarray(-2));
      assert.equal(box.readUInt32BE(2), 1);
      assert.equal(box.toString('ascii', 6, 10), 'free');
      assert.equal(box.readBigUInt64BE(10), BigInt(size - raw.length));
      const tail = await fetch(large, { headers: { Range: 'bytes=-32' } });
      assert.equal(tail.status, 206);
      assert.equal(tail.headers.get('Content-Range'), `bytes ${size - 32}-${size - 1}/${size}`);
      assert.deepEqual(await bytes(tail), Buffer.alloc(32));
    });

    await t.test('HLS renditions align, and the live window advances across a loop', async () => {
      const hls = `${url}/range/hls`;
      const master = await (await fetch(`${hls}/master.m3u8`)).text();
      assert.match(master, /RESOLUTION=160x90[^\n]*\nlow\/index\.m3u8/);
      assert.match(master, /RESOLUTION=320x180[^\n]*\nhigh\/index\.m3u8/);
      for (const [quality, width] of [['low', 160], ['high', 320]]) {
        const playlist = await (await fetch(`${hls}/${quality}/index.m3u8`)).text();
        assert.match(playlist, /#EXT-X-ENDLIST/);
        assert.equal((playlist.match(/^#EXTINF:1\.000000,/gm) || []).length, 8);
        for (const segment of [0, 7]) {
          const file = join(directory, 'hls', quality, `${segment}.ts`);
          const { frames: [first] } = inspect(file, '-select_streams', 'v:0', '-show_frames',
            '-show_entries', 'frame=key_frame,width');
          assert.deepEqual({ key: first.key_frame, width: first.width }, { key: 1, width });
        }
      }

      const live = `${url}/range/live`;
      assert.equal(await (await fetch(`${live}/master.m3u8`)).text(), master);
      const variant = `${live}/high/index.m3u8`;
      const initial = await (await fetch(variant)).text();
      assert.match(initial, /#EXT-X-MEDIA-SEQUENCE:0\n/);
      assert.doesNotMatch(initial, /#EXT-X-ENDLIST/);
      clock = 7000;
      const crossing = await (await fetch(variant)).text();
      assert.match(crossing, /#EXT-X-MEDIA-SEQUENCE:7\n/);
      assert.match(crossing, /7\.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:1\.000000,\n8\.ts/);
      assert.deepEqual(await bytes(await fetch(`${live}/high/8.ts`)), await bytes(await fetch(`${hls}/high/0.ts`)));
      clock = 8000;
      const looped = await (await fetch(variant)).text();
      assert.match(looped, /#EXT-X-DISCONTINUITY-SEQUENCE:1\n/);
    });

    await t.test('live subtitles move with the video and name their segment', async () => {
      const live = `${url}/range/live`;
      const text = async name => (await fetch(`${live}/${name}`)).text();
      clock = 7000;
      assert.equal(await text('en.m3u8'), (await text('high/index.m3u8')).replace(/^(\d+)\.ts$/gm, 'en-$1.vtt'));
      assert.match(await text('en-7.vtt'), /00:00:07\.000 --> 00:00:08\.000\nFixture English 7\n/);
      assert.match(await text('signs-8.vtt'), /00:00:00\.000 --> 00:00:01\.000\nFixture signs 8\n/);
    });

    await t.test('closed captions sit in the video of their stream only', () => {
      const captioned = name => inspect(join(directory, 'hls', name), '-select_streams', 'v:0', '-show_frames',
        '-show_entries', 'frame=side_data_list').frames
        .some(frame => frame.side_data_list?.some(({ side_data_type: type }) => /Closed Captions/.test(type)));
      assert.equal(captioned('cc/1.ts'), true);
      assert.equal(captioned('low/1.ts'), false);
    });
  }, { now: () => clock });
});

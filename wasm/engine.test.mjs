// Needs wasm/dist (see build.sh) and an ffmpeg binary, which makes the fixtures.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, openSync, readFileSync, readSync, closeSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import createEngine from './dist/engine.mjs';
import createWmv from './dist/wmv.mjs';

const { bitmapCaption } = createRequire(import.meta.url)('../tests/media-fixtures/bitmap-caption.cjs');

const EOF_CODE = -541478725; // AVERROR_EOF
const EXIT_CODE = -1414092869; // AVERROR_EXIT
const dir = mkdtempSync(join(tmpdir(), 'engine-'));
const path = (name) => join(dir, name);
const ffmpeg = (...args) => execFileSync(process.env.FFMPEG || 'ffmpeg',
  ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'] });
const tone = (hz) => ['-f', 'lavfi', '-i', `sine=${hz}:r=48000`];
const picture = ['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=24000/1001'];
const h264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '48'];

/** One for each reader that the files with a picture do not cover. */
const soundFiles = ['a.ogg', 'a.wav', 'a.flac', 'a.mp3', 'a.aac', 'a.ac3', 'a.eac3', 'a.dts', 'a.thd', 'a.vob'];

/** Of Blu-ray, DVD and television, each where it usually is. */
const pictureSubtitles = [
  ['bluray.mkv', 'copy'], ['bluray.m2ts', 'copy'], ['dvd.mkv', 'dvdsub'], ['dvd.vob', 'dvdsub', '-c:v', 'mpeg2video'], ['tv.ts', 'dvbsub'],
];

/** One media file open in its own module instance. */
async function open(name, { size, read, probe = 0 } = {}) {
  const file = openSync(path(name), 'r');
  const stats = { bytes: 0, reads: 0, waiting: 0 };
  const m = await createEngine({
    async onRead(_id, offset, length) {
      stats.reads++;
      if (read) await read(offset, length, stats);
      await null;
      const data = new Uint8Array(length);
      const count = readSync(file, data, 0, length, offset);
      stats.bytes += count;
      return data.subarray(0, count);
    },
  });
  const wait = (fn, ...args) => m.ccall(fn, 'number', args.map(() => 'number'), args, { async: true });
  const engine = m._lb_create(1);
  const code = await wait('lb_open', engine, size ?? statSync(path(name)).size, probe);
  const describe = () => JSON.parse(m.UTF8ToString(m._lb_describe(engine)));
  return {
    m, engine, code, stats, wait, describe,
    media: code === 0 ? describe() : null,
    async packet() {
      const result = await wait('lb_read_packet', engine);
      if (result !== 1) return result;
      const [pts, dts, duration] = m.HEAPF64.slice(engine >> 3, (engine >> 3) + 3);
      const [data, length, stream, key] = m.HEAP32.slice((engine + 24) >> 2, (engine + 40) >> 2);
      return { pts, dts, duration, stream, key: key === 1, data: m.HEAPU8.slice(data, data + length) };
    },
    close() {
      m._lb_destroy(engine);
      closeSync(file);
    },
  };
}

/** What decode() and pictures() need to decode a stream in the add-on. The engine goes on reading the packets. */
async function withAddon(media, stream, change = (params) => params) {
  const from = media.m._lb_params(media.engine, stream);
  const params = change(media.m.HEAPU8.slice(from, from + media.m.HEAP32[from >> 2]));
  const m = await createWmv();
  const to = m._malloc(params.length);
  m.HEAPU8.set(params, to);
  const engine = m._lb_source(to);
  m._free(to);
  return { ...media, m, engine };
}

/** Decodes a stream from the current position and measures each channel. */
async function decode(media, stream, { channels = 8, rate = 0, until = Infinity } = {}) {
  const { m, engine } = media;
  const decoder = m._lb_audio_open(engine, stream, channels, rate);
  assert.notEqual(decoder, 0, 'decoder opens');
  const out = { parts: [], samples: 0, start: NaN, end: NaN, gaps: 0, channels: 0, rate: 0, wave: [] };
  const drain = () => {
    let count;
    while ((count = m._lb_audio_receive(decoder)) > 0) {
      const pts = m.HEAPF64[decoder >> 3];
      const [samples, channelCount, sampleRate] = m.HEAP32.slice((decoder + 8) >> 2, (decoder + 20) >> 2);
      assert.equal(samples, count);
      if (Number.isNaN(out.start)) out.start = pts;
      else if (Math.abs(pts - out.end) > 0.002) out.gaps++;
      out.end = pts + samples / sampleRate;
      out.samples += samples;
      out.channels = channelCount;
      out.rate = sampleRate;
      for (let c = 0; c < channelCount; c++) {
        const wave = (out.wave[c] ??= { low: false, first: 0, last: 0, waves: -1 });
        const plane = m.HEAP32[(decoder + 20 + c * 4) >> 2] >> 2;
        const values = m.HEAPF32.slice(plane, plane + samples);
        for (const [i, y] of values.entries()) {
          // Two levels, so that coding noise around silence does not count as a wave.
          if (y < -0.01) wave.low = true;
          else if (y > 0.01 && wave.low) {
            wave.low = false;
            wave.last = out.samples - samples + i;
            if (++wave.waves === 0) wave.first = wave.last;
          }
        }
        if (c === 0) out.parts.push(values);
      }
    }
    return count;
  };
  for (let packet; typeof (packet = await media.packet()) === 'object' && packet.pts < until;) {
    if (packet.stream !== stream) continue;
    const to = m._lb_audio_buffer(decoder, packet.data.length);
    m.HEAPU8.set(packet.data, to);
    assert.equal(m._lb_audio_send(decoder, packet.pts), 0);
    assert.equal(drain(), 0);
  }
  m._lb_audio_end(decoder);
  assert.equal(drain(), EOF_CODE);
  m._lb_audio_close(decoder);
  const seconds = out.samples / out.rate;
  return { ...out, seconds, hz: out.wave.map(({ first, last, waves }) => (waves < 1 ? 0 : Math.round((waves * out.rate) / (last - first)))) };
}

/** Decodes all pictures of a stream. Each has its time, its size and the samples of its three planes. */
async function pictures(media, stream, change = (packets) => packets) {
  const { m, engine } = media;
  const decoder = m._lb_video_open(engine, stream);
  assert.notEqual(decoder, 0, 'decoder opens');
  const out = [];
  const drain = () => {
    let result;
    while ((result = m._lb_video_receive(decoder)) === 1) {
      const [width, height] = m.HEAP32.slice((decoder + 8) >> 2, (decoder + 16) >> 2);
      const planes = [0, 1, 2].map((i) => {
        const stride = m.HEAP32[(decoder + 16 + i * 4) >> 2];
        const from = m.HEAP32[(decoder + 28 + i * 4) >> 2];
        const [w, h] = i ? [(width + 1) >> 1, (height + 1) >> 1] : [width, height];
        return Buffer.concat(Array.from({ length: h }, (_, y) => m.HEAPU8.slice(from + y * stride, from + y * stride + w)));
      });
      out.push({ time: m.HEAPF64[decoder >> 3], width, height, data: Buffer.concat(planes) });
    }
    return result;
  };
  const packets = [];
  for (let packet; typeof (packet = await media.packet()) === 'object';) if (packet.stream === stream) packets.push(packet);
  for (const packet of change(packets)) {
    m.HEAPU8.set(packet.data, m._lb_video_buffer(decoder, packet.data.length));
    assert.equal(m._lb_video_send(decoder, packet.pts, packet.dts, packet.key ? 1 : 0), 0);
    assert.equal(drain(), 0);
  }
  m._lb_video_end(decoder);
  assert.equal(drain(), EOF_CODE);
  m._lb_video_close(decoder);
  return out;
}

/** Every screen of a subtitle stream, with where its light pixels are. */
async function screens(media, stream) {
  const { m, engine } = media;
  const decoder = m._lb_subtitle_open(engine, stream);
  assert.notEqual(decoder, 0, 'decoder opens');
  // As in the player. Without sound, an MKV file says that it starts with its first subtitle.
  const start = media.media.format.includes('matroska') ? 0 : media.media.start;
  const out = [];
  for (let packet; typeof (packet = await media.packet()) === 'object';) {
    if (packet.stream !== stream) continue;
    m.HEAPU8.set(packet.data, m._lb_subtitle_buffer(decoder, packet.data.length));
    const result = m._lb_subtitle_send(decoder, packet.pts);
    assert.ok(result >= 0, m.UTF8ToString(m._lb_error(result)));
    if (!result) continue;
    const [from, to] = m.HEAPF64.slice(decoder >> 3, (decoder >> 3) + 2);
    const [width, height, count] = m.HEAP32.slice((decoder + 16) >> 2, (decoder + 28) >> 2);
    const light = { left: Infinity, top: Infinity, right: 0, bottom: 0 };
    for (let i = 0; i < count; i++) {
      const at = m._lb_subtitle_picture(decoder, i) >> 2;
      const [x, y, w, h, stride, pixels, colours] = m.HEAP32.slice(at, at + 7);
      for (let p = 0; p < w * h; p++) {
        const [column, line] = [p % w, Math.floor(p / w)];
        const [blue, green, red, alpha] = m.HEAPU8.subarray(colours + 4 * m.HEAPU8[pixels + line * stride + column]);
        if (alpha < 200 || Math.min(blue, green, red) < 200) continue;
        Object.assign(light, {
          left: Math.min(light.left, x + column), right: Math.max(light.right, x + column + 1),
          top: Math.min(light.top, y + line), bottom: Math.max(light.bottom, y + line + 1),
        });
      }
    }
    assert.equal(m._lb_subtitle_picture(decoder, count), 0);
    out.push({ from: from - start, to: to - start, width, height, light });
  }
  m._lb_subtitle_close(decoder);
  return out;
}

/** As many AVI files have it: two pictures in one packet, and then a packet that only takes up the time. */
function pack(packets) {
  const picture = ({ data }) => Buffer.from(data).indexOf(Buffer.from([0, 0, 1, 0xb6]));
  const isLater = (packet) => packet && packet.data[picture(packet) + 4] >> 6 === 2;
  const mark = Buffer.concat([Buffer.from([0, 0, 1, 0xb2]), Buffer.from('DivX503b1393p')]);
  return packets.map((packet, i) => {
    if (isLater(packet)) return { ...packet, data: Buffer.from([0, 0, 1, 0xb6, 0x50, 0x7f]) };
    const at = picture(packet);
    const next = packets[i + 1];
    return { ...packet, data: Buffer.concat([packet.data.slice(0, at), mark, packet.data.slice(at), isLater(next) ? next.data : Buffer.alloc(0)]) };
  });
}

before(() => {
  writeFileSync(path('en.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHello "there"\n\n2\n00:00:05,000 --> 00:00:06,000\nÜber\n');
  writeFileSync(path('chapters'), ';FFMETADATA1\n' + [['One', 0, 4000], ['Two \\\\ "q"', 4000, 10000]]
    .map(([title, start, end]) => `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${start}\nEND=${end}\ntitle=${title}\n`).join(''));
  ffmpeg(...picture, ...tone(300), ...tone(440), ...tone(550), ...tone(660), ...tone(770), '-i', 'en.srt', '-i', 'chapters',
    '-map', '0', '-map', '1', '-map', '2', '-map', '3', '-map', '4', '-map', '5', '-map', '6', '-map', '6',
    '-map_chapters', '7', '-t', '10', ...h264, '-strict', '-2',
    '-c:a:0', 'aac', '-c:a:1', 'ac3', '-c:a:2', 'eac3', '-c:a:3', 'dca', '-c:a:4', 'truehd', '-ac', '2',
    '-c:s:0', 'srt', '-c:s:1', 'ass', '-metadata:s:a:0', 'language=eng', '-metadata:s:a:0', 'title=Main "A"',
    '-metadata:s:a:1', 'language=hin', '-disposition:s:1', 'forced', 'tracks.mkv');
  // A tone in the left surround channel only.
  ffmpeg(...picture, ...tone(500), '-t', '4', ...h264, '-filter:a', 'pan=5.1|BL=c0', '-c:a', 'eac3', 'surround.mkv');
  ffmpeg('-stream_loop', '29', '-i', 'tracks.mkv', '-map', '0:v', '-map', '0:a:1', '-c', 'copy', 'long.mkv');
  const whole = readFileSync(path('tracks.mkv'));
  writeFileSync(path('cut.mkv'), whole.subarray(0, Math.floor(whole.length / 2)));
  writeFileSync(path('junk.mkv'), Buffer.from(Array.from({ length: 50_000 }, (_, i) => (i * 7919) % 251)));
  for (const [name, video, audio] of [['a.mp4', h264, ['-c:a', 'ac3']], ['a.ts', h264, ['-c:a', 'eac3']],
    ['a.avi', ['-c:v', 'mpeg4'], ['-c:a', 'ac3']], ['a.flv', h264, ['-c:a', 'aac']], ['a.wmv', ['-c:v', 'msmpeg4'], ['-c:a', 'ac3']]]) {
    ffmpeg(...picture, ...tone(440), '-t', '3', ...video, ...audio, '-ac', '2', name);
  }
  ffmpeg(...picture, ...tone(440), '-t', '3', '-r', '25', '-c:v', 'mpeg2video', '-c:a', 'mp2', 'disc.mpg');
  for (const name of soundFiles) ffmpeg(...tone(440), '-t', '3', '-strict', '-2', '-ac', '2', name);
  for (const name of ['b.avi', 'b.mkv']) {
    ffmpeg(...picture, '-t', '3', '-c:v', 'mpeg4', '-bf', '2', '-q:v', '3', '-vf', 'setsar=16/11', '-vtag', 'XVID', name);
  }
  ffmpeg(...picture, '-t', '3', '-c:v', 'mpeg4', '-bf', '1', '-b_strategy', '0', '-q:v', '3', 'packed.avi');
  for (const version of [1, 2]) {
    ffmpeg(...picture, '-t', '3', '-c:v', `mpeg${version}video`, '-g', '12', '-bf', '2', '-q:v', '3', `mpeg${version}.mkv`);
  }
  for (const gop of ['closed', 'open']) {
    ffmpeg(...picture, '-t', '6', ...h264.slice(0, 2), '-preset', 'fast', ...h264.slice(4), '-bf', '3',
      '-x264-params', `open-gop=${gop === 'open' ? 1 : 0}`, `${gop}.mp4`);
    ffmpeg('-i', `${gop}.mp4`, '-c', 'copy', '-bsf:v', 'h264_mp4toannexb', `${gop}.avi`);
  }
  writeFileSync(path('bitmap.sup'), bitmapCaption());
  for (const [name, codec, ...video] of pictureSubtitles) {
    // ffmpeg lets each file begin at 0, and the first screen is at one second.
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', '-fix_sub_duration', '-itsoffset', '1', '-i', 'bitmap.sup', '-map', '0', '-map', '1', '-t', '6',
      ...(video.length ? video : h264), '-c:s', codec, name);
  }
  // No program but the encoder of Windows makes the two later kinds. See encode.ps1 next to them.
  for (const name of ['vc1.wmv', 'wmv9.wmv']) copyFileSync(new URL(`../tests/media-fixtures/windows/${name}`, import.meta.url), path(name));
  ffmpeg('-i', 'vc1.wmv', '-c', 'copy', 'vc1.mkv');
  for (const n of [1, 2]) ffmpeg(...picture, ...tone(440), '-t', '4', '-c:v', `wmv${n}`, '-q:v', '3', '-c:a', `wmav${n}`, `wmv${6 + n}.wmv`);
  ffmpeg(...picture, '-t', '3', '-c:v', 'msmpeg4v2', '-q:v', '3', 'v2.avi');
  ffmpeg(...picture, '-t', '3', '-c:v', 'msmpeg4', '-q:v', '3', 'v3.avi');
});
after(() => rmSync(dir, { recursive: true, force: true }));

test('stays inside its download budget', () => {
  const { files } = JSON.parse(readFileSync(new URL('dist/manifest.json', import.meta.url), 'utf8'));
  assert.ok(files['engine.wasm'].gzip < 1.4 * 2 ** 20, `${files['engine.wasm'].gzip} bytes`);
  assert.ok(files['wmv.wasm'].gzip < 480 * 2 ** 10, `${files['wmv.wasm'].gzip} bytes`);
});

const windowsMedia = [
  ['wmv7.wmv', 'wmv1', 'wmav1'], ['wmv8.wmv', 'wmv2', 'wmav2'], ['wmv9.wmv', 'wmv3', 'wmapro'], ['vc1.wmv', 'vc1', 'wmav2'], ['vc1.mkv', 'vc1', 'wmav2'],
];

test('the files below cover every codec of the add-on', () => {
  const [addon, ...others] = JSON.parse(readFileSync(new URL('dist/manifest.json', import.meta.url), 'utf8')).addons;
  assert.deepEqual([addon.name, addon.files, others], ['wmv', ['wmv.mjs', 'wmv.wasm'], []]);
  assert.deepEqual([...addon.codecs].sort(), [...new Set(windowsMedia.flatMap(([, ...codecs]) => codecs))].sort());
});

for (const [name, videoCodec, audioCodec] of windowsMedia) {
  test(`gives the pictures and the sound of ${name} as the ffmpeg program does, in the add-on`, async () => {
    const media = await open(name);
    const video = media.media.streams.findIndex(({ type }) => type === 'video');
    const audio = media.media.streams.findIndex(({ type }) => type === 'audio');
    assert.deepEqual([video, audio].map((i) => [media.media.streams[i].codec, media.media.streams[i].decodable]), [[videoCodec, false], [audioCodec, false]]);
    assert.equal(media.m._lb_video_open(media.engine, video), 0, 'the engine itself has no decoder');
    const shown = await pictures(await withAddon(media, video), video);
    media.close();
    ffmpeg('-i', name, '-map', '0:v', '-pix_fmt', 'yuv420p', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'reference.yuv');
    const reference = readFileSync(path('reference.yuv'));
    assert.equal(shown.length, 96);
    assert.equal(reference.length, 96 * shown[0].data.length);
    let worst = 0;
    shown.forEach(({ time, data }, i) => {
      // Times in these files are whole milliseconds, and the rates are 24 and 23.976.
      if (i) assert.ok(Math.abs(time - shown[i - 1].time - 1 / 24) < 0.003, `picture ${i} at ${time}`);
      const expected = reference.subarray(i * data.length, (i + 1) * data.length);
      worst = Math.max(worst, data.reduce((sum, value, at) => sum + Math.abs(value - expected[at]), 0) / data.length);
    });
    assert.ok(worst < 1, `${videoCodec}: ${worst}`);

    const again = await open(name);
    const sound = await decode(await withAddon(again, audio), audio);
    again.close();
    assert.equal(sound.rate, 48000);
    assert.ok(Math.abs(sound.seconds - 4) < 0.15, `${sound.seconds} s`);
    for (const hz of sound.hz) assert.ok(Math.abs(hz - 440) <= 2, `${hz} Hz`);
    ffmpeg('-i', name, '-map', '0:a', '-af', 'pan=mono|c0=c0', '-c:a', 'pcm_f32le', '-f', 'f32le', 'reference.raw');
    const bytes = readFileSync(path('reference.raw'));
    const samples = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
    const ours = sound.parts.flatMap((part) => Array.from(part));
    const largest = ours.slice(0, samples.length).reduce((most, value, i) => Math.max(most, Math.abs(value - samples[i])), 0);
    console.log(`# ${name}: picture ${worst.toFixed(3)} of 255, sound ${largest.toExponential(1)}, ${ours.length} samples of ${samples.length}`);
    assert.equal(ours.length, samples.length);
    assert.ok(largest < 1e-3, `${audioCodec}: ${largest}`);
  });
}

test('an add-on takes nothing from an engine with another FFmpeg', async () => {
  const media = await open('vc1.wmv');
  assert.equal(media.m._lb_params(media.engine, 9), 0);
  const change = (at) => (params) => { new DataView(params.buffer).setUint32(at, 77, true); return params; };
  assert.notEqual((await withAddon(media, 0)).engine, 0);
  assert.equal((await withAddon(media, 0, change(0))).engine, 0, 'another size');
  assert.equal((await withAddon(media, 0, change(4))).engine, 0, 'another version');
  media.close();
});

test('lists every track and chapter', async () => {
  const { media, close } = await open('tracks.mkv');
  assert.match(media.format, /matroska/);
  assert.ok(Math.abs(media.duration - 10) < 0.1, `duration ${media.duration}`);
  assert.deepEqual(media.streams.map(({ type, codec }) => `${type}:${codec}`),
    ['video:h264', 'audio:aac', 'audio:ac3', 'audio:eac3', 'audio:dts', 'audio:truehd', 'subtitle:subrip', 'subtitle:ass']);
  const [video, aac, ac3] = media.streams;
  assert.deepEqual([video.width, video.height, video.frameRate.toFixed(3)], [160, 90, '23.976']);
  assert.ok(video.extradataSize > 0);
  assert.deepEqual([aac.language, aac.title, ac3.language], ['eng', 'Main "A"', 'hin']);
  assert.deepEqual([ac3.channels, ac3.sampleRate, ac3.decodable], [2, 48000, true]);
  assert.equal(media.streams[7].forced, true);
  assert.deepEqual(media.chapters.map(({ title, start, end }) => [title, start, end]),
    [['One', 0, 4], ['Two \\ "q"', 4, 10]]);
  close();
});

for (const [stream, codec, hz] of [[1, 'aac', 300], [2, 'ac3', 440], [3, 'eac3', 550], [4, 'dts', 660], [5, 'truehd', 770]]) {
  test(`decodes ${codec}`, async () => {
    const media = await open('tracks.mkv');
    assert.equal(media.media.streams[stream].codec, codec);
    const audio = await decode(media, stream);
    assert.deepEqual([audio.channels, audio.rate, audio.gaps], [2, 48000, 0]);
    assert.ok(Math.abs(audio.seconds - 10) < 0.1, `${audio.seconds} s`);
    for (const measured of audio.hz) assert.ok(Math.abs(measured - hz) <= 2, `${measured} Hz`);
    media.close();
  });
}

for (const [stream, codec] of [[2, 'ac3'], [3, 'eac3'], [4, 'dts'], [5, 'truehd']]) {
  test(`${codec} gives the same samples as the ffmpeg program`, async () => {
    const media = await open('tracks.mkv');
    const { parts } = await decode(media, stream);
    media.close();
    ffmpeg('-i', 'tracks.mkv', '-map', `0:${stream}`, '-af', 'pan=mono|c0=c0', '-c:a', 'pcm_f32le', '-f', 'f32le', 'reference.raw');
    const bytes = readFileSync(path('reference.raw'));
    const reference = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
    const ours = Float32Array.from(parts.flatMap((part) => Array.from(part)));
    const length = Math.min(ours.length, reference.length);
    let worst = 0;
    for (let i = 0; i < length; i++) worst = Math.max(worst, Math.abs(ours[i] - reference[i]));
    console.log(`# ${codec}: ${ours.length} samples, reference ${reference.length}, largest difference ${worst.toExponential(1)}`);
    assert.ok(Math.abs(ours.length - reference.length) <= 1536);
    assert.ok(worst < 1e-3, `largest difference ${worst}`);
  });
}

test('keeps surround channels, or mixes them down', async () => {
  const six = await open('surround.mkv');
  const surround = await decode(six, 1);
  assert.equal(surround.channels, 6);
  assert.deepEqual(surround.hz.map((hz) => (Math.abs(hz - 500) <= 2 ? 500 : hz)), [0, 0, 0, 0, 500, 0]);
  six.close();
  const two = await open('surround.mkv');
  const stereo = await decode(two, 1, { channels: 2 });
  assert.equal(stereo.channels, 2);
  assert.ok(Math.abs(stereo.hz[0] - 500) <= 2, `${stereo.hz}`);
  assert.equal(stereo.hz[1], 0);
  two.close();
});

test('resamples without moving the audio', async () => {
  const media = await open('tracks.mkv');
  const audio = await decode(media, 2, { rate: 44100 });
  assert.deepEqual([audio.rate, audio.gaps], [44100, 0]);
  assert.ok(Math.abs(audio.hz[0] - 440) <= 2, `${audio.hz}`);
  assert.ok(Math.abs(audio.start) < 0.01, `starts at ${audio.start}`);
  media.close();
});

test('returns subtitle text as it reads', async () => {
  const media = await open('tracks.mkv');
  const text = { 6: [], 7: [] };
  for (let p; typeof (p = await media.packet()) === 'object';) {
    text[p.stream]?.push([p.pts, p.duration, new TextDecoder().decode(p.data)]);
  }
  assert.deepEqual(text[6], [[1, 1, 'Hello "there"'], [5, 1, 'Über']]);
  assert.match(text[7][1][2], /Default,.*Über$/);
  media.close();
});

for (const [name] of pictureSubtitles) {
  test(`decodes the picture subtitles of ${name}`, async () => {
    const media = await open(name);
    const subtitle = media.media.streams.find(({ type }) => type === 'subtitle');
    assert.equal(subtitle.decodable, true);
    const found = await screens(media, subtitle.index);
    const shown = found.filter(({ light }) => light.right);
    assert.equal(shown.length, 1);
    const [{ from, to, width, height, light }] = shown;
    assert.ok(Math.abs(from - 1) < 0.1, `starts at ${from}`);
    // Either it has an end, or an empty screen comes after it.
    const next = found[found.indexOf(shown[0]) + 1];
    const end = Math.min(Number.isNaN(to) ? Infinity : to, next?.from ?? Infinity);
    assert.ok(Math.abs(end - 3) < 0.1, `ends at ${end}`);
    // A DVD itself does not say how large its screen is.
    if (name !== 'dvd.vob') assert.deepEqual([width, height], [320, 180]);
    for (const [side, wanted] of Object.entries({ left: 142, top: 144, right: 178, bottom: 172 })) {
      assert.ok(Math.abs(light[side] - wanted) <= 2, `${side} is ${light[side]}, not ${wanted}`);
    }
    media.close();
  });
}

test('opens no subtitle decoder for text', async () => {
  const media = await open('tracks.mkv');
  assert.equal(media.media.streams[6].decodable, false);
  assert.equal(media.m._lb_subtitle_open(media.engine, 6), 0);
  assert.equal(media.m._lb_subtitle_open(media.engine, 1), 0);
  media.close();
});

test('seeks a long file and reads only what it needs', async () => {
  const media = await open('long.mkv');
  const total = statSync(path('long.mkv')).size;
  const opened = media.stats.bytes;
  assert.equal(await media.wait('lb_seek', media.engine, 0, 200), 0);
  let packet;
  do packet = await media.packet(); while (packet.stream !== 0);
  assert.ok(packet.key && packet.pts <= 200 && packet.pts > 197, `${packet.pts}`);
  console.log(`# ${total} bytes: ${opened} to open, ${media.stats.bytes - opened} to seek`);
  assert.ok(media.stats.bytes < total / 5);
  const audio = await decode(media, 1, { until: 203 });
  assert.ok(Math.abs(audio.hz[0] - 440) <= 3, `${audio.hz}`);
  assert.ok(audio.start > 197 && audio.start < 201, `${audio.start}`);
  media.close();
});

test('skips streams that are off', async () => {
  const media = await open('tracks.mkv');
  for (let i = 0; i < 8; i++) media.m._lb_select(media.engine, i, i === 3 ? 1 : 0);
  const seen = new Set();
  for (let p; typeof (p = await media.packet()) === 'object';) seen.add(p.stream);
  assert.deepEqual([...seen], [3]);
  media.close();
});

test('reads media of unknown size', async () => {
  const media = await open('tracks.mkv', { size: -1 });
  assert.equal(media.code, 0);
  assert.equal(media.media.streams.length, 8);
  media.close();
});

// Every read waits, so a function that was left out of Asyncify by mistake shows here. See never-waits.mjs.
for (const name of ['a.mp4', 'a.ts', 'a.avi', 'a.flv', 'a.wmv', ...soundFiles]) {
  test(`opens and decodes ${name}`, async () => {
    const media = await open(name);
    assert.equal(media.code, 0, media.m.UTF8ToString(media.m._lb_error(media.code)));
    const { index } = media.media.streams.find(({ type }) => type === 'audio');
    const audio = await decode(media, index);
    assert.ok(Math.abs(audio.hz[0] - 440) <= 3, `${audio.hz}`);
    assert.ok(Math.abs(audio.seconds - 3) < 0.2, `${audio.seconds}`);
    const start = media.media.start ?? 0;
    assert.equal(await media.wait('lb_seek', media.engine, index, start + 2), 0);
    let packet;
    do packet = await media.packet(); while (packet.stream !== undefined && packet.stream !== index);
    // WMV and Ogg can only go to some places, up to a second apart in these files.
    const early = start + 2 - packet.pts;
    assert.ok(early > -0.001 && early < (['a.wmv', 'a.ogg'].includes(name) ? 1.1 : 0.1), `${early} s too early`);
    media.close();
  });
}

test('finds the video of an MPEG program stream, and decodes it', async () => {
  const disc = await open('disc.mpg');
  const { media } = disc;
  assert.deepEqual(media.streams.map(({ type, codec, decodable }) => [type, codec, decodable]).sort(),
    [['audio', 'mp2', true], ['video', 'mpeg2video', true]]);
  assert.equal((await pictures(disc, media.streams.find(({ type }) => type === 'video').index)).length, 75);
  disc.close();
});

for (const [name, codec] of [['b.avi', 'mpeg4'], ['b.mkv', 'mpeg4'], ['v2.avi', 'msmpeg4v2'], ['v3.avi', 'msmpeg4v3'],
  ['mpeg1.mkv', 'mpeg1video'], ['mpeg2.mkv', 'mpeg2video']]) {
  test(`gives the pictures of ${name} as the ffmpeg program does`, async () => {
    const media = await open(name);
    const [video] = media.media.streams;
    assert.deepEqual([video.codec, video.decodable], [codec, true]);
    const shown = await pictures(media, 0);
    media.close();
    ffmpeg('-i', name, '-pix_fmt', 'yuv420p', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'reference.yuv');
    const reference = readFileSync(path('reference.yuv'));
    assert.equal(shown.length, 72);
    assert.equal(reference.length, 72 * 160 * 90 * 1.5);
    let worst = 0;
    shown.forEach(({ time, width, height, data }, i) => {
      assert.deepEqual([width, height], [160, 90]);
      // AVI gives the time of a picture with the packet after it.
      if (i < 71 || name.endsWith('.mkv')) assert.ok(Math.abs(time - shown[0].time - (i * 1001) / 24000) < 0.002, `picture ${i} at ${time}`);
      const expected = reference.subarray(i * data.length, (i + 1) * data.length);
      worst = Math.max(worst, data.reduce((sum, value, at) => sum + Math.abs(value - expected[at]), 0) / data.length);
    });
    console.log(`# ${codec}: largest mean difference of a picture ${worst.toFixed(3)} of 255, first at ${shown[0].time}`);
    assert.ok(worst < 1, `${worst}`);
    if (codec === 'mpeg4') assert.deepEqual(video.pixelShape, [16, 11]);
  });
}

test('decodes packets that hold two pictures', async () => {
  const decode = async (change) => {
    const media = await open('packed.avi');
    const shown = await pictures(media, 0, change);
    media.close();
    return shown.map(({ time, data }) => [time, createHash('sha256').update(data).digest('hex')]);
  };
  const apart = await decode();
  assert.equal(apart.length, 72);
  assert.deepEqual(await decode(pack), apart);
});

for (const gop of ['closed', 'open']) {
  test(`tells the order in which to show H.264 from AVI, with ${gop} groups`, async () => {
    const read = async (name, seek) => {
      const media = await open(name);
      if (seek) assert.equal(await media.wait('lb_seek', media.engine, 0, seek), 0);
      const packets = [];
      for (let packet; typeof (packet = await media.packet()) === 'object';) {
        packets.push({ ...packet, order: media.m._lb_picture_order(media.engine) });
      }
      media.close();
      return packets;
    };
    const ranks = (values) => values.map((value) => values.filter((other) => other < value).length);
    const timed = await read(`${gop}.mp4`);
    const untimed = await read(`${gop}.avi`);
    assert.equal(untimed.length, timed.length);
    assert.ok(untimed.every(({ pts }) => Number.isNaN(pts)));
    // Numbers can start again at a key frame.
    let group = 0;
    let highest = -Infinity;
    const orders = untimed.map(({ key, order }) => {
      if (key && order <= highest) [group, highest] = [group + 1, -Infinity];
      highest = Math.max(highest, order);
      return group * 1e6 + order;
    });
    assert.deepEqual(ranks(orders), ranks(timed.map(({ pts }) => pts)));
    const later = await read(`${gop}.avi`, 4.2);
    assert.equal(later[0].key, true);
    const rest = timed.slice(-later.length);
    assert.deepEqual(ranks(later.map(({ order }) => order)).slice(0, 40), ranks(rest.map(({ pts }) => pts)).slice(0, 40));
  });
}

test('knows no order for other codecs', async () => {
  const media = await open('v3.avi');
  await media.packet();
  assert.equal(media.m._lb_picture_order(media.engine), -(2 ** 31));
  media.close();
});

test('opens no video decoder for what it cannot decode', async () => {
  const media = await open('tracks.mkv');
  assert.equal(media.media.streams[0].decodable, false);
  assert.equal(media.m._lb_video_open(media.engine, 0), 0);
  assert.equal(media.m._lb_video_open(media.engine, 1), 0);
  media.close();
});

test('plays what a cut file still holds', async () => {
  const media = await open('cut.mkv');
  assert.equal(media.code, 0);
  let count = 0;
  let result;
  while (typeof (result = await media.packet()) === 'object') count++;
  assert.equal(result, 0);
  assert.ok(count > 100);
  media.close();
});

test('refuses bytes that are not media', async () => {
  const media = await open('junk.mkv');
  assert.ok(media.code < 0);
  assert.match(media.m.UTF8ToString(media.m._lb_error(media.code)), /Invalid data/);
  media.close();
});

test('reports a failed read instead of the end', async () => {
  let broken = false;
  const media = await open('long.mkv', { read: () => { if (broken) throw new Error('gone'); } });
  broken = true;
  let result;
  while (typeof (result = await media.packet()) === 'object');
  assert.ok(result < 0, `${result}`);
  media.close();
});

test('abort ends a waiting read', async () => {
  let release;
  let hold = false;
  const media = await open('long.mkv', { read: () => hold && new Promise((_, reject) => { release = reject; }) });
  hold = true;
  const seeking = media.wait('lb_seek', media.engine, 0, 150);
  await new Promise((resolve) => setTimeout(resolve, 20));
  media.m._lb_abort(media.engine);
  release(new Error('aborted'));
  assert.equal(await seeking, EXIT_CODE);
  media.close();
});

test('opening and closing many times does not grow memory', async () => {
  const m = await createEngine({
    onRead: (_id, offset, length) => Promise.resolve(whole.subarray(offset, offset + length)),
  });
  const whole = new Uint8Array(readFileSync(path('tracks.mkv')));
  const once = async () => {
    const engine = m._lb_create(1);
    assert.equal(await m.ccall('lb_open', 'number', ['number', 'number', 'number'], [engine, whole.length, 0], { async: true }), 0);
    const decoder = m._lb_audio_open(engine, 2, 2, 0);
    m._lb_audio_close(decoder);
    m._lb_destroy(engine);
  };
  for (let i = 0; i < 20; i++) await once();
  const before = m.HEAPU8.length;
  for (let i = 0; i < 200; i++) await once();
  assert.equal(m.HEAPU8.length, before);
});

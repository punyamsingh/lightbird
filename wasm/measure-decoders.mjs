// Temporary: measures one build variant. Needs wasm/dist and an ffmpeg binary. Prints one RESULT line of JSON.
import { execFileSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import createEngine from './dist/engine.mjs';

const EOF_CODE = -541478725;
const dir = mkdtempSync(join(tmpdir(), 'measure-'));
const path = (name) => join(dir, name);
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args],
  { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'], maxBuffer: 2 ** 30 });
const round = (value, digits = 3) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : null);

const SECONDS = 10;
/** A picture that scrolls sideways, with a little noise. With `fields`, each half of the lines is a moment of its own. */
const source = (size, fields) => ['-f', 'lavfi', '-i',
  `testsrc2=size=${size}:rate=${fields ? 50 : 25},scroll=horizontal=0.01,noise=alls=6:allf=t,format=yuv420p${fields ? ',interlace' : ''}`];
const tone = ['-f', 'lavfi', '-i', 'sine=440:r=48000'];
const gop = ['-g', '12', '-bf', '2'];
const clips = [
  { name: 'mpeg4.avi', codec: 'mpeg4', video: ['-c:v', 'mpeg4', '-b:v', '2M', '-bf', '2'], audio: ['-c:a', 'ac3'] },
  { name: 'mpeg1.mpg', codec: 'mpeg1video', video: ['-c:v', 'mpeg1video', '-b:v', '2M', ...gop], audio: ['-c:a', 'mp2'] },
  { name: 'mpeg2.mpg', codec: 'mpeg2video', video: ['-c:v', 'mpeg2video', '-b:v', '6M', ...gop], audio: ['-c:a', 'mp2'] },
  { name: 'dvd-interlaced.vob', codec: 'mpeg2video', fields: true,
    video: ['-c:v', 'mpeg2video', '-b:v', '6M', '-flags', '+ildct+ilme', ...gop, '-aspect', '16:9', '-f', 'vob'], audio: ['-c:a', 'ac3'] },
  { name: 'hd-interlaced.ts', codec: 'mpeg2video', fields: true, size: '1920x1080',
    video: ['-c:v', 'mpeg2video', '-b:v', '15M', '-flags', '+ildct+ilme', ...gop], audio: ['-c:a', 'ac3'] },
  { name: 'wmv1.wmv', codec: 'wmv1', video: ['-c:v', 'wmv1', '-b:v', '2M'], audio: ['-c:a', 'wmav1', '-b:a', '128k'] },
  { name: 'wmv2.wmv', codec: 'wmv2', video: ['-c:v', 'wmv2', '-b:v', '2M'], audio: ['-c:a', 'wmav2', '-b:a', '128k'] },
];

async function open(name) {
  const file = openSync(path(name), 'r');
  const stats = { bytes: 0 };
  const m = await createEngine({
    async onRead(_id, offset, length) {
      const data = new Uint8Array(length);
      const count = readSync(file, data, 0, length, offset);
      stats.bytes += count;
      return data.subarray(0, count);
    },
  });
  const wait = (fn, ...args) => m.ccall(fn, 'number', args.map(() => 'number'), args, { async: true });
  const engine = m._lb_create(1);
  const code = await wait('lb_open', engine, statSync(path(name)).size, 0);
  if (code) throw new Error(`open ${name}: ${m.UTF8ToString(m._lb_error(code))}`);
  return {
    m, engine, wait, stats,
    media: JSON.parse(m.UTF8ToString(m._lb_describe(engine))),
    async packet() {
      const result = await wait('lb_read_packet', engine);
      if (result !== 1) return result;
      const [pts, dts] = m.HEAPF64.slice(engine >> 3, (engine >> 3) + 2);
      const [data, length, stream, key] = m.HEAP32.slice((engine + 24) >> 2, (engine + 40) >> 2);
      return { pts, dts, stream, key, data: m.HEAPU8.slice(data, data + length) };
    },
    close() { m._lb_destroy(engine); closeSync(file); },
  };
}

/** Sends all packets through a new decoder. `show` gets each picture. Returns counts and the milliseconds it took. */
function decodeVideo({ m, engine }, stream, packets, show) {
  const decoder = m._lb_video_open(engine, stream);
  if (!decoder) throw new Error('no video decoder');
  const out = { pictures: 0, failed: 0, refused: 0 };
  const drain = () => {
    let result;
    while ((result = m._lb_video_receive(decoder)) === 1) {
      show?.(m, decoder, out.pictures);
      out.pictures++;
    }
    if (result < 0 && result !== EOF_CODE) out.refused++;
  };
  const start = performance.now();
  for (const packet of packets) {
    m.HEAPU8.set(packet.data, m._lb_video_buffer(decoder, packet.data.length));
    if (m._lb_video_send(decoder, packet.pts, packet.dts, packet.key) < 0) out.failed++;
    drain();
  }
  m._lb_video_end(decoder);
  drain();
  out.ms = performance.now() - start;
  m._lb_video_close(decoder);
  return out;
}

function decodeAudio({ m, engine }, stream, packets) {
  const decoder = m._lb_audio_open(engine, stream, 2, 0);
  if (!decoder) return null;
  let samples = 0; let rate = 0; let low = false; let waves = -1; let first = 0; let last = 0;
  const drain = () => {
    let count;
    while ((count = m._lb_audio_receive(decoder)) > 0) {
      rate = m.HEAP32[(decoder + 16) >> 2];
      const plane = m.HEAP32[(decoder + 20) >> 2] >> 2;
      for (let i = 0; i < count; i++) {
        const y = m.HEAPF32[plane + i];
        if (y < -0.01) low = true;
        else if (y > 0.01 && low) { low = false; last = samples + i; if (++waves === 0) first = last; }
      }
      samples += count;
    }
  };
  let failed = 0;
  for (const packet of packets) {
    m.HEAPU8.set(packet.data, m._lb_audio_buffer(decoder, packet.data.length));
    if (m._lb_audio_send(decoder, packet.pts) < 0) failed++;
    drain();
  }
  m._lb_audio_end(decoder);
  drain();
  m._lb_audio_close(decoder);
  return { failed, seconds: round(samples / rate), hz: round((waves * rate) / (last - first), 1) };
}

/** Above 1 when neighbouring lines differ more than lines of the same field, which shows as combs. */
function combing(data, width, height) {
  let near = 0; let far = 0;
  for (let y = 0; y < height - 2; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      near += Math.abs(data[at] - data[at + width]);
      far += Math.abs(data[at] - data[at + 2 * width]);
    }
  }
  return near / far;
}

async function measure({ name, codec, video, audio, size = '720x576', fields = false }) {
  ffmpeg(...source(size, fields), ...tone, '-t', String(SECONDS), ...video, ...audio, '-ac', '2', name);
  const media = await open(name);
  const opened = media.stats.bytes;
  const v = media.media.streams.find(({ type }) => type === 'video');
  const a = media.media.streams.find(({ type }) => type === 'audio');
  const result = { name, codec: v.codec, sound: a?.codec, format: media.media.format, duration: round(media.media.duration),
    bytes: statSync(path(name)).size, opened, pixelFormat: v.pixelFormat ?? null, pixelShape: v.pixelShape ?? null,
    frameRate: v.frameRate ?? null, decodable: v.decodable, soundDecodable: a?.decodable };
  if (v.codec !== codec) throw new Error(`${name} has ${v.codec}`);
  const packets = { [v.index]: [], [a.index]: [] };
  for (let packet; typeof (packet = await media.packet()) === 'object';) packets[packet.stream]?.push(packet);
  if (a.decodable) result.audio = decodeAudio(media, a.index, packets[a.index]);
  if (v.decodable) {
    const [width, height] = size.split('x').map(Number);
    const count = 12;
    ffmpeg('-i', name, '-map', '0:v', '-pix_fmt', 'yuv420p', '-fps_mode', 'passthrough', '-frames:v', String(count), '-f', 'rawvideo', 'reference.yuv');
    const reference = readFileSync(path('reference.yuv'));
    const times = []; let worst = 0; let comb = 0;
    const checked = decodeVideo(media, v.index, packets[v.index], (m, decoder, i) => {
      times.push(m.HEAPF64[decoder >> 3]);
      if (i >= count) return;
      const planes = [0, 1, 2].map((p) => {
        const stride = m.HEAP32[(decoder + 16 + p * 4) >> 2];
        const from = m.HEAP32[(decoder + 28 + p * 4) >> 2];
        const [w, h] = p ? [width / 2, height / 2] : [width, height];
        return Buffer.concat(Array.from({ length: h }, (_, y) => m.HEAPU8.slice(from + y * stride, from + y * stride + w)));
      });
      const data = Buffer.concat(planes);
      const expected = reference.subarray(i * data.length, (i + 1) * data.length);
      let sum = 0;
      for (let at = 0; at < data.length; at++) sum += Math.abs(data[at] - expected[at]);
      worst = Math.max(worst, sum / data.length);
      if (i === count - 1) comb = combing(data, width, height);
    });
    let best = Infinity;
    for (let i = 0; i < 4; i++) best = Math.min(best, decodeVideo(media, v.index, packets[v.index]).ms);
    Object.assign(result, {
      pictures: checked.pictures, failed: checked.failed, refused: checked.refused,
      difference: round(worst), combing: round(comb), fps: Math.round((checked.pictures * 1000) / best),
      unknownTimes: times.filter(Number.isNaN).length,
      backwards: times.filter((time, i) => i && time <= times[i - 1]).length,
      first: round(times[0]), last: round(times.at(-1)),
    });
  }
  // Where reading goes on after a seek. The player wants a key frame at or before the time.
  const before = media.stats.bytes;
  const target = (media.media.start ?? 0) + 6;
  const code = await media.wait('lb_seek', media.engine, v.index, target);
  let packet; let first; 
  do {
    packet = await media.packet();
    if (packet.stream === v.index) first ??= packet;
  } while (typeof packet === 'object' && !(packet.stream === v.index && packet.key));
  result.seek = { code, target: round(target), firstPacket: round(first?.pts), firstIsKey: first?.key, firstKey: round(packet.pts), bytes: media.stats.bytes - before };
  media.close();
  return result;
}

const { files, decoders } = JSON.parse(readFileSync(new URL('dist/manifest.json', import.meta.url), 'utf8'));
const size = (name) => (({ raw, gzip, brotli }) => ({ raw, gzip, brotli }))(files[name]);
const out = { variant: process.env.VARIANT, cpu: cpus()[0].model, node: process.version, wasm: size('engine.wasm'), js: size('engine.mjs'), clips: [] };
for (const clip of clips.filter(({ codec }) => decoders.includes(codec))) {
  try {
    out.clips.push(await measure(clip));
  } catch (error) {
    out.clips.push({ name: clip.name, error: String(error) });
  }
}
// MPEG-2 for studios has more colour detail, which the engine refuses.
if (out.variant === 'mpg') try {
  ffmpeg(...source('720x576'), '-t', '1', '-c:v', 'mpeg2video', '-pix_fmt', 'yuv422p', '-b:v', '20M', 'studio.mpg');
  const media = await open('studio.mpg');
  const packets = [];
  for (let packet; typeof (packet = await media.packet()) === 'object';) packets.push(packet);
  const { pictures, refused } = decodeVideo(media, 0, packets);
  out.studio = { pixelFormat: media.media.streams[0].pixelFormat ?? null, pictures, refused };
  media.close();
} catch (error) {
  out.studio = String(error);
}
console.log(`RESULT ${JSON.stringify(out)}`);

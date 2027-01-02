// Temporary: plays the same files with one engine and with a core and packs. Needs wasm/out and ffmpeg.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';

const out = new URL('../out/', import.meta.url);
const dir = mkdtempSync(join(tmpdir(), 'compare-'));
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'] });
const load = async (variant, build) => (await import(new URL(`${variant}/${build}.mjs`, out))).default;

for (const variant of readdirSync(out).sort()) {
  for (const [build, s] of Object.entries(JSON.parse(readFileSync(new URL(`${variant}/sizes.json`, out), 'utf8')))) {
    console.log(`TABLE | ${variant} | ${build} | ${s.wasm.raw} | ${s.wasm.gzip} | ${s.wasm.brotli} | js ${s.js.gzip} | imports ${s.imports} | paused ${s.pausedCode} of ${s.code} |`);
  }
}

const picture = (size = '160x90') => ['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=25`];
const tone = ['-f', 'lavfi', '-i', 'sine=440:r=48000'];
const h264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '48'];
const make = (name, seconds, video, audio, size) => {
  try {
    ffmpeg(...picture(size), ...tone, '-t', String(seconds), ...video, ...audio, name);
    files.push(name);
  } catch (error) { console.log(`SKIPPED ${name} ${String(error).split('\n')[0]}`); }
};
const files = [];
const stereo = ['-ac', '2'];
const six = ['-filter:a', 'pan=5.1|FL=c0|BL=c0'];
for (const [codec, ...more] of [['aac'], ['ac3'], ['eac3'], ['dca', '-strict', '-2'], ['truehd', '-strict', '-2'], ['mp3'], ['mp2'], ['libopus'], ['libvorbis'], ['flac'], ['alac'], ['pcm_s16le'], ['pcm_s24le'], ['wmav2']]) {
  make(`${codec}.mkv`, 5, h264, ['-c:a', codec, ...more, ...stereo]);
}
for (const [codec, ...more] of [['ac3'], ['eac3'], ['dca', '-strict', '-2'], ['truehd', '-strict', '-2'], ['aac']]) make(`${codec}-six.mkv`, 5, h264, ['-c:a', codec, ...more, ...six]);
for (const [codec, ...more] of [['aac'], ['ac3'], ['eac3'], ['dca', '-strict', '-2'], ['mp2'], ['mp3'], ['libopus'], ['pcm_bluray', '-mpegts_m2ts_mode', '1']]) {
  // About 15 MB, so that reading on and on shows.
  make(`${codec}.ts`, 30, [...h264, '-b:v', '4M', '-minrate', '4M', '-maxrate', '4M', '-bufsize', '1M', '-x264-params', 'nal-hrd=cbr'], ['-c:a', codec, ...more, ...stereo], '640x360');
}
make('ac3.mp4', 5, h264, ['-c:a', 'ac3', ...stereo]);
make('alac.mov', 5, h264, ['-c:a', 'alac', ...stereo]);
make('aac.flv', 5, h264, ['-c:a', 'aac', ...stereo]);
for (const [name, ...video] of [['xvid.avi', '-vtag', 'XVID', '-bf', '2'], ['divx.avi', '-vtag', 'DIVX'], ['dx50-packed.avi', '-vtag', 'DX50', '-bf', '1'], ['xvid.mkv', '-bf', '2']]) {
  make(name, 5, ['-c:v', 'mpeg4', '-q:v', '3', ...video], ['-c:a', 'mp3', ...stereo]);
}
for (const codec of ['msmpeg4v2', 'msmpeg4']) make(`${codec}.avi`, 5, ['-c:v', codec, '-q:v', '3'], ['-c:a', 'ac3', ...stereo]);
for (const codec of ['mpeg1video', 'mpeg2video']) make(`${codec}.mpg`, 5, ['-c:v', codec, '-q:v', '3', '-g', '12', '-bf', '2'], ['-c:a', 'mp2', ...stereo], '320x240');
for (const [video, audio] of [['wmv1', 'wmav1'], ['wmv2', 'wmav2']]) make(`${video}.wmv`, 5, ['-c:v', video, '-q:v', '3'], ['-c:a', audio, '-b:a', '128k', ...stereo]);

async function open(factory, name) {
  const file = openSync(join(dir, name), 'r');
  const stats = { bytes: 0 };
  const m = await factory({
    async onRead(_id, offset, length) {
      // A real wait, so that every function on the stack has to be able to pause.
      await null;
      const data = new Uint8Array(length);
      const count = readSync(file, data, 0, length, offset);
      stats.bytes += count;
      return data.subarray(0, count);
    },
  });
  const wait = (fn, ...args) => m.ccall(fn, 'number', args.map(() => 'number'), args, { async: true });
  const engine = m._lb_create(1);
  const start = performance.now();
  const code = await wait('lb_open', engine, statSync(join(dir, name)).size, 0);
  if (code) throw new Error(`open: ${m.UTF8ToString(m._lb_error(code))}`);
  const openMs = performance.now() - start;
  const media = JSON.parse(m.UTF8ToString(m._lb_describe(engine)));
  const opened = stats.bytes;
  const packets = media.streams.map(() => []);
  const hash = createHash('sha256');
  for (let result; (result = await wait('lb_read_packet', engine)) !== 0;) {
    if (result < 0) throw new Error(`read: ${m.UTF8ToString(m._lb_error(result))}`);
    const times = m.HEAPF64.slice(engine >> 3, (engine >> 3) + 3);
    const [data, length, stream, key] = m.HEAP32.slice((engine + 24) >> 2, (engine + 40) >> 2);
    const packet = { pts: times[0], dts: times[1], key, data: m.HEAPU8.slice(data, data + length) };
    hash.update(String([...times, stream, key])).update(packet.data);
    packets[stream].push(packet);
  }
  // Pauses in the middle of a seek as well.
  const seek = await wait('lb_seek', engine, 0, (media.start ?? 0) + 3);
  const after = await wait('lb_read_packet', engine);
  hash.update(String([seek, after, m.HEAPF64[engine >> 3]]));
  return { m, engine, media, opened, openMs, packets, hash: hash.digest('hex'), close: () => closeSync(file) };
}

/** The same parameters in a pack. */
async function inPack(reader, factory, index) {
  const m = await factory({});
  const startMemory = m.HEAPU8.length;
  const from = reader.m._lb_params(reader.engine, index);
  const bytes = reader.m.HEAPU8.slice(from, from + reader.m.HEAP32[from >> 2]);
  const to = m._malloc(bytes.length);
  m.HEAPU8.set(bytes, to);
  return { m, engine: m._lb_source(to), index: 0, startMemory };
}

/** Everything that comes out of a decoder, as one hash. */
function decode({ m, engine, index }, type, packets, { hashed = true } = {}) {
  const f = type === 'audio' ? 'audio' : 'video';
  if (!m[`_lb_${f}_open`]) return 'not in this pack';
  const decoder = type === 'audio' ? m._lb_audio_open(engine, index, 6, 0) : m._lb_video_open(engine, index);
  if (!decoder) return 'does not open';
  const hash = createHash('sha256');
  const result = { count: 0, failed: 0 };
  const drain = () => {
    let count;
    while ((count = m[`_lb_${f}_receive`](decoder)) > 0) {
      result.count += count;
      if (!hashed) continue;
      hash.update(String(m.HEAPF64[decoder >> 3]));
      if (type === 'audio') {
        const [samples, channels, rate] = m.HEAP32.slice((decoder + 8) >> 2, (decoder + 20) >> 2);
        Object.assign(result, { channels, rate });
        for (let c = 0; c < channels; c++) {
          const plane = m.HEAP32[(decoder + 20 + c * 4) >> 2];
          hash.update(m.HEAPU8.slice(plane, plane + samples * 4));
        }
      } else {
        const [width, height] = m.HEAP32.slice((decoder + 8) >> 2, (decoder + 16) >> 2);
        for (let p = 0; p < 3; p++) {
          const stride = m.HEAP32[(decoder + 16 + p * 4) >> 2];
          const at = m.HEAP32[(decoder + 28 + p * 4) >> 2];
          const [w, h] = p ? [(width + 1) >> 1, (height + 1) >> 1] : [width, height];
          for (let y = 0; y < h; y++) hash.update(m.HEAPU8.slice(at + y * stride, at + y * stride + w));
        }
      }
    }
  };
  const start = performance.now();
  for (const { pts, dts, key, data } of packets) {
    const to = m[`_lb_${f}_buffer`](decoder, data.length);
    if (!to) continue;
    m.HEAPU8.set(data, to);
    if (m[`_lb_${f}_send`](decoder, pts, dts, key) < 0) result.failed++;
    drain();
  }
  m[`_lb_${f}_end`](decoder);
  drain();
  result.ms = performance.now() - start;
  m[`_lb_${f}_close`](decoder);
  return { ...result, hash: hashed ? hash.digest('hex').slice(0, 12) : '', memory: m.HEAPU8.length };
}

const same = (a, b) => typeof a === 'object' && typeof b === 'object' && a.hash === b.hash && a.count === b.count;
const brief = (r) => (typeof r === 'string' ? r : `${r.count} (${r.failed} failed)${r.channels ? ` ${r.channels} ch ${r.rate} Hz` : ''}`);
const streamsOf = (media) => media.streams.map(({ extradata, decodable, ...rest }) => rest);
const readers = { today: ['engine', 'slim'], all: ['all', 'slim'], core: ['core', 'slim'], 'core+aac': ['core-aac', 'slim'], 'core-parsers': ['core-fewer-parsers', 'slim'] };
const reference = await load('all', 'plain');
const packs = { audio: await load('sound', 'plain'), video: await load('video-wmv-mp3', 'plain') };
const count = { files: 0, packets: {}, decoded: 0, different: 0 };
let memory = { audio: 0, video: 0 };

for (const name of files) {
  try {
    const whole = await open(reference, name);
    count.files++;
    const notes = [];
    for (const [label, [variant, build]] of Object.entries(readers)) {
      let reader;
      try {
        reader = await open(await load(variant, build), name);
      } catch (error) {
        notes.push(`${label}: ${error}`);
        continue;
      }
      if (reader.hash === whole.hash) count.packets[label] = (count.packets[label] ?? 0) + 1;
      else notes.push(`${label}: other packets`);
      if (Math.abs(reader.opened - whole.opened) > 65536) notes.push(`${label}: opens after ${reader.opened} bytes, not ${whole.opened}`);
      const [a, b] = [streamsOf(whole.media), streamsOf(reader.media)];
      a.forEach((stream, i) => {
        for (const key of new Set([...Object.keys(stream), ...Object.keys(b[i] ?? {})])) {
          if (key !== 'bitRate' && JSON.stringify(stream[key]) !== JSON.stringify(b[i]?.[key])) {
            notes.push(`${label}: ${stream.codec} ${key} ${JSON.stringify(b[i]?.[key])}, not ${JSON.stringify(stream[key])}`);
          }
        }
      });
      if (label === 'core') {
        for (const [i, { type, codec }] of whole.media.streams.entries()) {
          if (codec === 'h264') continue;
          const expected = decode({ ...whole, index: i }, type, whole.packets[i]);
          // WMA is in the video pack. So are MP2 and MP3, a second time.
          const places = type === 'video' || codec.startsWith('wma') ? ['video'] : /^mp[23]$/.test(codec) ? ['audio', 'video'] : ['audio'];
          for (const place of places) {
            const pack = await inPack(reader, packs[place], i);
            const got = decode(pack, type, reader.packets[i]);
            count.decoded++;
            if (!same(expected, got)) { count.different++; notes.push(`${place} pack: ${codec} ${brief(got)}, not ${brief(expected)}`); }
            memory[place] = Math.max(memory[place], got.memory ?? 0);
            memory[`${place}Start`] = pack.startMemory;
          }
        }
      }
      reader.close();
    }
    whole.close();
    console.log(`FILE ${name}: ${notes.length ? notes.join('; ') : 'all the same'}`);
  } catch (error) { console.log(`FILE ${name}: ${error.stack}`); }
}
console.log(`SUMMARY ${JSON.stringify({ ...count, memory })}`);

// Speed. The best of five turns, taken one after the other so that a busy machine hits all builds.
ffmpeg(...picture('1280x720'), ...tone, '-t', '5', '-c:v', 'mpeg4', '-b:v', '3M', '-bf', '2', '-c:a', 'dca', '-strict', '-2', ...stereo, 'speed.mkv');
const core = await open(await load('core', 'slim'), 'speed.mkv');
const builds = {
  today: { ...await open(await load('engine', 'plain'), 'speed.mkv') },
  slim: { ...await open(await load('engine', 'slim'), 'speed.mkv') },
};
for (const [index, type] of [[0, 'video'], [1, 'audio']]) {
  const sources = { today: { ...builds.today, index }, slim: { ...builds.slim, index }, pack: await inPack(core, packs[type], index) };
  const best = {};
  for (let turn = 0; turn < 5; turn++) {
    for (const [label, source] of Object.entries(sources)) {
      best[label] = Math.min(best[label] ?? Infinity, decode(source, type, core.packets[index], { hashed: false }).ms);
    }
  }
  console.log(`SPEED ${type} ms for 5 s of media ${JSON.stringify(Object.fromEntries(Object.entries(best).map(([k, v]) => [k, Math.round(v)])))} (${cpus()[0].model})`);
}
process.exit(0);

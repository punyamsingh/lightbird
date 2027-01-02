// Temporary: plays the same files with one large engine and with today's engine and add-ons.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';

const part = process.argv[2];
const out = new URL('../out/', import.meta.url);
const dir = mkdtempSync(join(tmpdir(), 'check-'));
const run = (program, ...args) => execFileSync(program, args, { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28 });
const ffmpeg = (...args) => run('ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args);
const load = async (variant) => (await import(new URL(`${variant}/plain.mjs`, out))).default;
const attempt = (label, action) => { try { return action(); } catch (error) { console.log(`SKIPPED ${label}: ${String(error).split('\n')[0]}`); } };

async function open(factory, name) {
  const file = openSync(join(dir, name), 'r');
  const stats = { bytes: 0 };
  const m = await factory({
    async onRead(_id, offset, length) {
      await null;
      const data = new Uint8Array(length);
      const count = readSync(file, data, 0, length, offset);
      stats.bytes += count;
      return data.subarray(0, count);
    },
  });
  const wait = (fn, ...args) => m.ccall(fn, 'number', args.map(() => 'number'), args, { async: true });
  const engine = m._lb_create(1);
  const code = await wait('lb_open', engine, statSync(join(dir, name)).size, 0);
  if (code) throw new Error(`open: ${m.UTF8ToString(m._lb_error(code))}`);
  const media = JSON.parse(m.UTF8ToString(m._lb_describe(engine)));
  const opened = stats.bytes;
  const packets = media.streams.map(() => []);
  const hash = createHash('sha256');
  for (let result; (result = await wait('lb_read_packet', engine)) !== 0;) {
    if (result < 0) throw new Error(`read: ${m.UTF8ToString(m._lb_error(result))}`);
    const times = m.HEAPF64.slice(engine >> 3, (engine >> 3) + 3);
    const [data, length, stream, key] = m.HEAP32.slice((engine + 24) >> 2, (engine + 40) >> 2);
    hash.update(String([...times, stream, key])).update(m.HEAPU8.subarray(data, data + length));
    packets[stream]?.push({ pts: times[0], dts: times[1], key, data: m.HEAPU8.slice(data, data + length) });
  }
  return { m, engine, media, opened, packets, hash: hash.digest('hex') };
}

async function inPack(reader, factory, index) {
  const m = await factory({});
  const startMemory = m.HEAPU8.length;
  const from = reader.m._lb_params(reader.engine, index);
  const bytes = reader.m.HEAPU8.slice(from, from + reader.m.HEAP32[from >> 2]);
  const to = m._malloc(bytes.length);
  m.HEAPU8.set(bytes, to);
  return { m, engine: m._lb_source(to), index: 0, startMemory };
}

function decode({ m, engine, index }, type, packets, { hashed = true, shownOnly = false } = {}) {
  const f = type;
  if (!m[`_lb_${f}_open`]) return 'not in this pack';
  const decoder = type === 'audio' ? m._lb_audio_open(engine, index, 6, 0) : m[`_lb_${f}_open`](engine, index);
  if (!decoder) return 'does not open';
  const hash = createHash('sha256');
  const result = { count: 0, failed: 0, screens: [], times: [] };
  const drain = () => {
    let count;
    while ((count = m[`_lb_${f}_receive`](decoder)) > 0) {
      result.count += count;
      if (!hashed) continue;
      result.times.push(m.HEAPF64[decoder >> 3]);
      if (type === 'audio') {
        const [samples, channels] = m.HEAP32.slice((decoder + 8) >> 2, (decoder + 20) >> 2);
        for (let c = 0; c < channels; c++) {
          const plane = m.HEAP32[(decoder + 20 + c * 4) >> 2];
          hash.update(m.HEAPU8.subarray(plane, plane + samples * 4));
        }
      } else {
        const [width, height] = m.HEAP32.slice((decoder + 8) >> 2, (decoder + 16) >> 2);
        result.size = `${width}x${height}`;
        for (let p = 0; p < 3; p++) {
          const stride = m.HEAP32[(decoder + 16 + p * 4) >> 2];
          const at = m.HEAP32[(decoder + 28 + p * 4) >> 2];
          const [w, h] = p ? [(width + 1) >> 1, (height + 1) >> 1] : [width, height];
          for (let y = 0; y < h; y++) hash.update(m.HEAPU8.subarray(at + y * stride, at + y * stride + w));
        }
      }
    }
    if (count < 0 && count !== -541478725) result.error = m.UTF8ToString(m._lb_error(count));
  };
  const start = performance.now();
  for (const { pts, dts, key, data } of packets) {
    const to = m[`_lb_${f}_buffer`](decoder, data.length);
    if (!to) continue;
    m.HEAPU8.set(data, to);
    const sent = type === 'video' ? m._lb_video_send(decoder, pts, shownOnly && !Number.isNaN(pts) ? NaN : dts, key) : m[`_lb_${f}_send`](decoder, pts);
    if (sent < 0) result.failed++;
    if (type !== 'subtitle') drain();
    else if (sent > 0) {
      const [at, from, to2] = m.HEAPF64.slice(decoder >> 3, (decoder >> 3) + 3);
      const [count, width, height] = m.HEAP32.slice((decoder + 24) >> 2, (decoder + 36) >> 2);
      const rects = [];
      for (let i = 0; i < count; i++) {
        const [x, y, w, h, stride, pixels, palette] = m.HEAP32.slice(...[0, 7].map((n) => (m._lb_subtitle_rect(decoder, i) >> 2) + n));
        for (let line = 0; line < h; line++) hash.update(m.HEAPU8.subarray(pixels + line * stride, pixels + line * stride + w));
        if (palette) hash.update(m.HEAPU8.subarray(palette, palette + 1024));
        rects.push(`${w}x${h}+${x}+${y}`);
      }
      hash.update(String([at, from, to2, width, height, rects]));
      result.count++;
      result.size = `${width}x${height}`;
      result.screens.push(`${at.toFixed(2)}${to2 > 4e6 ? '' : `-${(at + to2).toFixed(2)}`} ${rects}`);
    }
  }
  if (type !== 'subtitle') { m[`_lb_${f}_end`](decoder); drain(); }
  result.ms = performance.now() - start;
  if (type !== 'subtitle') m[`_lb_${f}_close`](decoder);
  return { ...result, hash: hash.digest('hex').slice(0, 12), memory: m.HEAPU8.length };
}
const brief = (r) => (typeof r === 'string' ? r : `${r.count} out, ${r.failed} failed${r.size ? `, ${r.size}` : ''}${r.error ? `, ${r.error}` : ''}`);

if (part === 'same') {
  for (const variant of readdirSync(out).sort()) {
    const s = JSON.parse(readFileSync(new URL(`${variant}/sizes.json`, out), 'utf8')).plain;
    console.log(`TABLE | ${variant} | ${s.wasm.raw} | ${s.wasm.gzip} | ${s.wasm.brotli} | js ${s.js.gzip} | imports ${s.imports} |`);
  }
  const fate = 'https://fate-suite.ffmpeg.org';
  const old = 'https://samples.ffmpeg.org/V-codecs/WMV9';
  const urls = [
    `${old}/nokia_n90.wmv`, `${old}/buggyDMOdecoding.wmv`, `${old}/b52crash2.wmv`, `${old}/wmv3.avi`, `${fate}/wmv8/wmv8_x8intra.wmv`,
    ...['SA00040', 'SA00050', 'SA10091', 'SA10143', 'SA20021', 'ilaced_twomv'].map((n) => `${fate}/vc1/${n}.vc1`),
    ...['Beethovens_9th-1_small', 'latin_192_mulitchannel_cut', 'Classical_96_24_6_Q75_2_13_cut'].map((n) => `${fate}/wmapro/${n}.wma`),
    `${fate}/sub/pgs_sub.sup`, `${fate}/sub/vobsub.idx`, `${fate}/sub/vobsub.sub`, `${fate}/sub/dvbsubtest_filter.ts`,
  ];
  await Promise.all(urls.map(async (url) => {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw new Error(response.status);
      writeFileSync(join(dir, url.split('/').pop()), new Uint8Array(await response.arrayBuffer()));
    } catch (error) { console.log(`MISSING ${url} ${error}`); }
  }));
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.vc1'))) attempt(name, () => ffmpeg('-i', name, '-c', 'copy', `${name}.mkv`));
  const picture = ['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25'];
  attempt('pgs', () => ffmpeg('-i', 'pgs_sub.sup', ...picture, '-t', '20', '-map', '1:v', '-map', '0:s', '-c:v', 'libx264', '-c:s', 'copy', 'pgs.mkv'));
  attempt('vobsub', () => ffmpeg('-i', 'vobsub.idx', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=2', '-t', '300', '-map', '1:v', '-map', '0:s', '-c:v', 'libx264', '-c:s', 'copy', 'vobsub.mkv'));
  attempt('pgs in ts', () => ffmpeg('-i', 'pgs.mkv', '-c', 'copy', '-map', '0', 'pgs.m2ts'));
  attempt('dvb in mkv', () => ffmpeg('-i', 'dvbsubtest_filter.ts', '-c', 'copy', '-map', '0', 'dvb.mkv'));
  attempt('dvd', () => run('cp', 'vobsub.sub', 'vobsub.mpg'));
  const tone = ['-f', 'lavfi', '-i', 'sine=440:r=48000'];
  for (const [v, a] of [['wmv1', 'wmav1'], ['wmv2', 'wmav2']]) attempt(v, () => ffmpeg(...picture, ...tone, '-t', '5', '-c:v', v, '-q:v', '3', '-c:a', a, '-b:a', '128k', '-ac', '2', `${v}.wmv`));
  for (const [n, f, ...x] of [['hevc8', 'yuv420p'], ['hevc10', 'yuv420p10le'], ['hevcts', 'yuv420p']]) {
    attempt(n, () => ffmpeg(...picture, ...tone, '-t', '4', '-c:v', 'libx265', '-pix_fmt', f, '-x265-params', 'log-level=none', '-c:a', 'aac', `${n}.${n === 'hevcts' ? 'ts' : 'mkv'}`));
  }
  const files = readdirSync(dir).filter((n) => !/\.(vc1|sup|idx|sub)$/.test(n)).sort();
  const [all, engine, packs] = [await load('all'), await load('engine-subs'), {}];
  const packOf = { wmv1: 'wmv', wmv2: 'wmv', wmv3: 'wmv', vc1: 'wmv', wmav1: 'wmv', wmav2: 'wmv', wmapro: 'wmv', hevc: 'hevc', hdmv_pgs_subtitle: 'subs', dvd_subtitle: 'subs', dvb_subtitle: 'subs' };
  const total = { streams: 0, same: 0 };
  for (const name of files) {
    try {
      const whole = await open(all, name);
      const reader = await open(engine, name);
      const differ = (key) => whole.packets.map((list, i) => list.filter((p, k) => !Object.is(p[key], reader.packets[i][k]?.[key])).length);
      const notes = [`packets ${whole.packets.map((l) => l.length)}, without pts ${whole.packets.map((l) => l.filter((p) => Number.isNaN(p.pts)).length)}, other pts ${differ('pts')}, other dts ${differ('dts')}, other key ${differ('key')}`, reader.hash === whole.hash ? 'same packets' : 'OTHER PACKETS', `opens after ${reader.opened} bytes, ${whole.opened} with the decoders`];
      whole.media.streams.forEach((stream, i) => {
        for (const key of Object.keys(stream)) {
          if (!['extradata', 'decodable', 'bitRate'].includes(key) && JSON.stringify(stream[key]) !== JSON.stringify(reader.media.streams[i]?.[key])) {
            notes.push(`${stream.codec} ${key} ${JSON.stringify(reader.media.streams[i]?.[key])}, not ${JSON.stringify(stream[key])}`);
          }
        }
      });
      for (const [i, { type, codec }] of whole.media.streams.entries()) {
        if (!packOf[codec]) continue;
        const names = packOf[codec] === 'hevc' ? ['hevc-simd-o3'] : [packOf[codec]];
        const expected = decode({ ...whole, index: i }, type, whole.packets[i]);
        const seconds = reader.media.duration;
        for (const variant of names) {
          const pack = await inPack(reader, packs[variant] ??= await load(variant), i);
          const got = decode(pack, type, reader.packets[i]);
          const same = got.hash && got.hash === expected.hash && got.count === expected.count;
          const off = (a, b) => (a.times ?? []).filter((t, k) => !(Math.abs(t - b.times[k]) < 1e-5)).length;
          if (type === 'video' && got.hash) {
            const shown = decode(await inPack(reader, packs[variant], i), type, reader.packets[i], { shownOnly: true });
            const falls = (r) => r.times.filter((t, k) => k && !(t > r.times[k - 1])).length;
            notes.push(`${codec} other times ${off(got, expected)}, with pts alone ${off(shown, expected)}; not rising: ${falls(expected)}, ${falls(got)}, ${falls(shown)}`);
          }
          total.streams++;
          if (same) total.same++;
          notes.push(`${codec} in ${variant}: ${same ? 'SAME' : `DIFFERENT, ${brief(expected)} against`} ${brief(got)}; ${Math.round(got.ms)} ms of ${seconds?.toFixed(1)} s; memory ${pack.startMemory} to ${got.memory}`);
          if (got.screens?.length) notes.push(`screens: ${got.screens.slice(0, 6).join(' | ')}`);
        }
      }
      console.log(`FILE ${name}:\n   ${notes.join('\n   ')}`);
    } catch (error) { console.log(`FILE ${name}: ${error.stack}`); }
  }
  console.log(`SUMMARY ${JSON.stringify(total)}`);
} else {
  const response = await fetch('https://test-videos.co.uk/vids/jellyfish/mp4/h264/1080/Jellyfish_1080_10s_30MB.mp4');
  writeFileSync(join(dir, 'source.mp4'), new Uint8Array(await response.arrayBuffer()));
  const engine = await load('engine');
  console.log(`CPU ${cpus()[0].model}`);
  for (const [name, size, format, rate] of [
    ['720p-8bit', '1280:720', 'yuv420p', '2M'], ['1080p-8bit', '1920:1080', 'yuv420p', '5M'],
    ['1080p-10bit', '1920:1080', 'yuv420p10le', '5M'], ['4k-10bit', '3840:2160', 'yuv420p10le', '16M'],
  ]) {
    attempt(name, () => ffmpeg('-i', 'source.mp4', '-t', '4', '-an', '-r', '24', '-vf', `scale=${size}`, '-c:v', 'libx265', '-preset', 'fast', '-b:v', rate, '-pix_fmt', format, '-x265-params', 'log-level=none', `${name}.mkv`));
    if (!existsSync(join(dir, `${name}.mkv`))) continue;
    const reader = await open(engine, `${name}.mkv`);
    const speeds = {};
    for (const variant of ['hevc', 'hevc-o3', 'hevc-simd', 'hevc-simd-o3']) {
      const factory = await load(variant);
      let best = Infinity;
      let result;
      for (let turn = 0; turn < 3; turn++) {
        result = decode(await inPack(reader, factory, 0), 'video', reader.packets[0], { hashed: false });
        best = Math.min(best, result.ms);
      }
      speeds[variant] = `${(result.count / best * 1000).toFixed(1)} fps, ${(result.memory / 1e6).toFixed(0)} MB`;
    }
    const start = performance.now();
    ffmpeg('-threads', '1', '-i', `${name}.mkv`, '-f', 'null', '-');
    speeds.native = `${(reader.packets[0].length / (performance.now() - start) * 1000).toFixed(0)} fps`;
    console.log(`SPEED ${name} ${(statSync(join(dir, `${name}.mkv`)).size * 2 / 1e6).toFixed(1)} Mbit/s ${JSON.stringify(speeds)}`);
  }
}
process.exit(0);

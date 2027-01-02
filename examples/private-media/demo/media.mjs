/** Two minutes of made-up video, as one file and as a stream. No real recording and nobody's data. */
import { createRequire } from 'node:module';

const { readRecording } = createRequire(import.meta.url)('../../../scripts/stream-server.cjs');

const recording = readRecording('renewal-video.mp4');
const LOOPS = 16;
/** Between the seconds of the file. Without it a browser would load the whole film at once, and never ask again. */
const SPACING = 512 * 1024;

const u32 = (...values) => {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => bytes.writeUInt32BE(value, i * 4));
  return bytes;
};
const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]);
};
function boxesIn(bytes) {
  const found = [];
  for (let at = 0; at < bytes.length; at += bytes.readUInt32BE(at)) {
    found.push({ type: bytes.toString('latin1', at + 4, at + 8), body: bytes.subarray(at + 8, at + bytes.readUInt32BE(at)) });
  }
  return found;
}
const find = (bytes, ...path) => path.reduce((inside, type) => boxesIn(inside).find(child => child.type === type)?.body, bytes);

/** The sizes and durations of the frames in a segment, and their bytes. */
function readSegment(segment) {
  const tfhd = find(segment, 'moof', 'traf', 'tfhd');
  const trun = find(segment, 'moof', 'traf', 'trun');
  const defaults = {};
  let at = 8;
  for (const [flag, name, size] of [[0x1, 'offset', 8], [0x2, 'description', 4], [0x8, 'duration', 4], [0x10, 'size', 4], [0x20, 'flags', 4]]) {
    if (!(tfhd.readUInt32BE(0) & flag)) continue;
    defaults[name] = tfhd.readUInt32BE(at);
    at += size;
  }
  const flags = trun.readUInt32BE(0);
  at = 8 + (flags & 0x1 ? 4 : 0) + (flags & 0x4 ? 4 : 0);
  const frames = Array.from({ length: trun.readUInt32BE(4) }, () => {
    const frame = { duration: defaults.duration, size: defaults.size };
    for (const [flag, name] of [[0x100, 'duration'], [0x200, 'size'], [0x400, 'flags'], [0x800, 'shift']]) {
      if (!(flags & flag)) continue;
      frame[name] = trun.readUInt32BE(at);
      at += 4;
    }
    return frame;
  });
  return { frames, bytes: find(segment, 'mdat') };
}

/** An MP4 with its index at the start and a second of video in every `SPACING` bytes. */
function buildFile() {
  const chunks = Array.from({ length: LOOPS }, () => recording.segments.map(readSegment)).flat();
  const frames = chunks.flatMap(chunk => chunk.frames);
  const duration = frames.reduce((sum, frame) => sum + frame.duration, 0);
  const withDuration = (body, at, value) => {
    const copy = Buffer.from(body);
    // Version 1 has two times of 8 bytes before the duration, and a duration of 8 bytes.
    if (body[0]) copy.writeBigUInt64BE(BigInt(value), at + 8);
    else copy.writeUInt32BE(value, at);
    return copy;
  };
  const moov = find(recording.init, 'moov');
  const mvhd = find(moov, 'mvhd');
  const seconds = duration / recording.timescale;
  const movieDuration = Math.round(seconds * mvhd.readUInt32BE(mvhd[0] ? 20 : 12));
  const firstFrames = chunks.map((_, i) => 1 + chunks.slice(0, i).reduce((sum, chunk) => sum + chunk.frames.length, 0));
  const build = start => {
    const stbl = box('stbl',
      box('stsd', find(moov, 'trak', 'mdia', 'minf', 'stbl', 'stsd')),
      box('stts', u32(0, frames.length, ...frames.flatMap(frame => [1, frame.duration]))),
      box('stss', u32(0, chunks.length, ...firstFrames)),
      box('stsc', u32(0, chunks.length, ...chunks.flatMap((chunk, i) => [i + 1, chunk.frames.length, 1]))),
      box('stsz', u32(0, 0, frames.length, ...frames.map(frame => frame.size))),
      box('stco', u32(0, chunks.length, ...chunks.map((_, i) => start + i * SPACING))));
    const replace = (bytes, changes) => boxesIn(bytes).filter(({ type }) => type !== 'mvex' && type !== 'edts')
      .map(({ type, body }) => changes[type]?.(body) ?? box(type, body));
    return box('moov', ...replace(moov, {
      mvhd: body => box('mvhd', withDuration(body, 16, movieDuration)),
      trak: trak => box('trak', ...replace(trak, {
        tkhd: body => box('tkhd', withDuration(body, 20, movieDuration)),
        mdia: mdia => box('mdia', ...replace(mdia, {
          mdhd: body => box('mdhd', withDuration(body, 16, duration)),
          minf: minf => box('minf', ...replace(minf, { stbl: () => stbl })),
        })),
      })),
    }));
  };
  const ftyp = box('ftyp', find(recording.init, 'ftyp'));
  const start = ftyp.length + build(0).length + 8;
  const body = Buffer.alloc(chunks.length * SPACING);
  chunks.forEach(({ bytes }, i) => bytes.copy(body, i * SPACING));
  return Buffer.concat([ftyp, build(start), u32(body.length + 8), Buffer.from('mdat'), body]);
}

function buildStream() {
  // hls.js loads half a minute ahead at this bitrate. At the real one it would load everything at once.
  const main = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=16000000,CODECS="vp09.00.10.08"\nvideo/list.m3u8';
  const lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:2', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-MAP:URI="init.mp4"'];
  for (let loop = 0; loop < LOOPS; loop++) {
    if (loop) lines.push('#EXT-X-DISCONTINUITY');
    recording.durations.forEach((seconds, i) => lines.push(`#EXTINF:${seconds.toFixed(3)},`, `${i}.m4s`));
  }
  return {
    'main.m3u8': { type: 'application/vnd.apple.mpegurl', body: Buffer.from(main) },
    'video/list.m3u8': { type: 'application/vnd.apple.mpegurl', body: Buffer.from([...lines, '#EXT-X-ENDLIST'].join('\n')) },
    'video/init.mp4': { type: 'video/mp4', body: recording.init },
    ...Object.fromEntries(recording.segments.map((body, i) => [`video/${i}.m4s`, { type: 'video/mp4', body }])),
  };
}

/** What is in the bucket. Every account has a folder of its own. */
export function buildBucket() {
  const film = { type: 'video/mp4', body: buildFile() };
  return new Map([
    ['accounts/ana/harbour/film.mp4', film],
    ['accounts/ben/garden/film.mp4', film],
    ...Object.entries(buildStream()).map(([name, file]) => [`accounts/ana/lecture/${name}`, file]),
  ]);
}

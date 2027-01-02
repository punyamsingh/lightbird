'use strict';

/**
 * Smooth Streaming made from the recordings in `fixtures`: 12 seconds of H.264 and AAC in the
 * fragments that FFmpeg's `ismv` muxer writes, two seconds each. `smoothFile` answers the
 * requests below `/<stream>.ism/`.
 */

const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const SECOND = 10_000_000;
const TFXD = Buffer.from('6d1d9b0542d544e680e2141daff757b2', 'hex');
const TFRF = Buffer.from('d4807ef2ca3946958e5426cb9e46a79f', 'hex');
/** How many fragments a live fragment announces. It is only served once those exist. */
const LOOK_AHEAD = 2;
const WINDOW_SECONDS = 20;
const began = Date.now() - 60_000;

const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
};
const u32 = value => { const bytes = Buffer.alloc(4); bytes.writeUInt32BE(value); return bytes; };
const u64 = value => { const bytes = Buffer.alloc(8); bytes.writeBigUInt64BE(BigInt(value)); return bytes; };

function readRecording(name) {
  const file = readFileSync(join(__dirname, 'fixtures', `${name}.ismv`));
  const boxes = [];
  for (let at = 0; at < file.length; at += file.readUInt32BE(at)) {
    boxes.push({ type: file.toString('latin1', at + 4, at + 8), bytes: file.subarray(at, at + file.readUInt32BE(at)) });
  }
  const moov = boxes.find(({ type }) => type === 'moov').bytes;
  const fragments = boxes.flatMap(({ type, bytes }, i) => {
    if (type !== 'moof') return [];
    const times = bytes.indexOf(TFXD) + 20;
    return [{ moof: Buffer.from(bytes), mdat: boxes[i + 1].bytes, start: Number(bytes.readBigInt64BE(times)), duration: Number(bytes.readBigUInt64BE(times + 8)) }];
  });
  // The first AAC frame lies before zero, which an address cannot say.
  const shift = fragments[0].start;
  fragments.forEach(own => {
    own.start -= shift;
    u64(own.start).copy(own.moof, own.moof.indexOf(TFXD) + 20);
  });
  return { fragments, loop: fragments.at(-1).start + fragments.at(-1).duration, codec: codecData(moov) };
}

/** The start of the decoder settings as a manifest writes them. */
function codecData(moov) {
  const avcC = moov.indexOf('avcC') + 4;
  if (avcC > 3) {
    const sps = moov.subarray(avcC + 8, avcC + 8 + moov.readUInt16BE(avcC + 6));
    const at = avcC + 8 + sps.length + 1;
    const pps = moov.subarray(at + 2, at + 2 + moov.readUInt16BE(at));
    return `00000001${sps.toString('hex')}00000001${pps.toString('hex')}`.toUpperCase();
  }
  // The decoder settings follow their tag, whose length can take four bytes.
  let at = moov.indexOf(Buffer.from([0x40, 0x15]), moov.indexOf('esds')) + 13;
  while (moov[at] !== 5) at++;
  while (moov[++at] & 0x80);
  return moov.subarray(at + 1, at + 1 + moov[at]).toString('hex').toUpperCase();
}

const recordings = { 200000: readRecording('video'), 100000: readRecording('video-small'), 32000: readRecording('audio') };
const { 200000: video, 100000: small, 32000: audio } = recordings;

const chunks = list => list.map(({ start, duration }) => `<c t="${start}" d="${duration}"/>`).join('');
const index = (type, attributes, levels, list) => `<StreamIndex Type="${type}" ${attributes} Chunks="${list.length}" `
  + `QualityLevels="${levels.length}" TimeScale="${SECOND}">${levels.join('')}${chunks(list)}</StreamIndex>`;
const videoIndex = (list, { fourCC = 'H264', codec = true } = {}) => index('video',
  'Name="video" MaxWidth="320" MaxHeight="180" Url="QualityLevels({bitrate})/Fragments(video={start time})"',
  [[200000, 320, 180, video], [100000, 160, 90, small]].map(([bitrate, width, height, recording], i) =>
    `<QualityLevel Index="${i}" Bitrate="${bitrate}" FourCC="${fourCC}" MaxWidth="${width}" MaxHeight="${height}" ${
      codec ? `CodecPrivateData="${recording.codec}"` : ''}/>`), list);
const audioIndex = (language, list, { fourCC = 'AACL', codec = true } = {}) => index('audio',
  `Name="audio_${language}" Language="${language}" Url="QualityLevels({bitrate})/Fragments(audio_${language}={start time})"`,
  [`<QualityLevel Index="0" Bitrate="32000" FourCC="${fourCC}" SamplingRate="48000" Channels="2" BitsPerSample="16" PacketSize="4" AudioTag="255" ${
    codec ? `CodecPrivateData="${audio.codec}"` : ''}/>`], list);
const textIndex = index('text', 'Name="text_en" Subtype="SUBT" Language="eng" Url="QualityLevels({bitrate})/Fragments(text_en={start time})"',
  ['<QualityLevel Index="0" Bitrate="1000" FourCC="TTML"/>'], video.fragments);
const manifest = (attributes, ...content) => `<?xml version="1.0" encoding="utf-8"?>\n<SmoothStreamingMedia MajorVersion="2" MinorVersion="2" TimeScale="${SECOND}" ${
  attributes}>${content.join('')}</SmoothStreamingMedia>`;

const onDemand = 'Duration="120000000"';
const vod = (videoOptions, audioOptions, more = '') => manifest(onDemand, more, videoIndex(video.fragments, videoOptions),
  audioIndex('en', audio.fragments, audioOptions), audioIndex('de', audio.fragments, audioOptions), textIndex);

const liveFragment = (recording, number) => {
  const { fragments, loop } = recording;
  const own = fragments[number % fragments.length];
  return { ...own, start: Math.floor(number / fragments.length) * loop + own.start };
};
/** The newest fragment that can be loaded. */
function newest(recording) {
  const now = (Date.now() - began) / 1000 * SECOND;
  let number = Math.floor(now / recording.loop) * recording.fragments.length;
  const end = at => { const { start, duration } = liveFragment(recording, at); return start + duration; };
  while (end(number + LOOK_AHEAD) <= now) number++;
  return Math.max(0, number - 1);
}
const liveList = (recording, origin) => {
  const last = newest(recording);
  const first = Math.max(0, last - WINDOW_SECONDS / 2);
  return Array.from({ length: last - first + 1 }, (_, i) => liveFragment(recording, first + i)).map(own => ({ ...own, start: own.start + origin }));
};
const live = (origin, dvr = WINDOW_SECONDS) => manifest(
  `Duration="0" IsLive="TRUE" LookAheadFragmentCount="${LOOK_AHEAD}" DVRWindowLength="${dvr * SECOND}" CanSeek="TRUE" CanPause="TRUE"`,
  videoIndex(liveList(video, origin)), audioIndex('en', liveList(audio, origin)));

/** Some encoders count from 1970, which is too large for a number in JavaScript to hold exactly. */
const EPOCH = Math.floor(began / 1000) * SECOND;
const moved = (list, by) => list.map(own => ({ ...own, start: own.start + by }));
const LATER = 100 * SECOND;

const streams = {
  /** Two qualities, two languages and subtitles. */
  vod: () => vod(),
  /** The same as other packagers write it. */
  avc1: () => vod({ fourCC: 'AVC1' }),
  lowercase: () => vod({ fourCC: 'avc1' }, { fourCC: 'aacl' }),
  'no-codec-data': () => vod({ codec: false }, { codec: false }),
  /** A recorded part of a live stream, which does not start at zero. */
  later: () => manifest(onDemand, videoIndex(moved(video.fragments, LATER)), audioIndex('en', moved(audio.fragments, LATER))),
  live: () => live(0),
  'live-epoch': () => live(EPOCH),
  'live-no-dvr': () => live(0, 0),
  hevc: () => vod({ fourCC: 'HVC1' }),
  'vc-1': () => vod({ fourCC: 'WVC1' }, { fourCC: 'WMAP' }),
  protected: () => vod({}, {}, '<Protection><ProtectionHeader SystemID="9a04f079-9840-4286-ab92-e65be0885f95">AAAA</ProtectionHeader></Protection>'),
  broken: () => '<SmoothStreamingMedia MajorVersion="2"',
};
const origins = { later: LATER, 'live-epoch': EPOCH };

function subtitle({ start, duration }) {
  const at = ticks => new Date(ticks / 10_000).toISOString().slice(11, 23);
  const text = Buffer.from('<?xml version="1.0" encoding="utf-8"?><tt xmlns="http://www.w3.org/ns/ttml" xml:lang="en"><body><div>'
    + `<p begin="${at(start)}" end="${at(start + duration)}">English ${start / SECOND}</p></div></body></tt>`);
  return Buffer.concat([box('moof', box('mfhd', u32(0), u32(1)), box('traf',
    box('tfhd', u32(0), u32(3)),
    box('trun', u32(0x301), u32(1), u32(0), u32(duration), u32(text.length)),
    box('uuid', TFXD, u32(0x01000000), u64(start), u64(duration)))), box('mdat', text)]);
}

/** A live fragment is one of the recording with its place in the stream, and the ones after it. */
function liveBytes(recording, number, origin, infoOnly) {
  const { moof, mdat, start, duration } = liveFragment(recording, number);
  const next = Array.from({ length: LOOK_AHEAD }, (_, i) => liveFragment(recording, number + 1 + i));
  const added = box('uuid', TFRF, u32(0x01000000), Buffer.from([LOOK_AHEAD]), ...next.flatMap(own => [u64(own.start + origin), u64(own.duration)]));
  const bytes = Buffer.concat([moof, added]);
  const times = bytes.indexOf(TFXD) + 20;
  u64(start + origin).copy(bytes, times);
  u64(duration).copy(bytes, times + 8);
  bytes.writeUInt32BE(bytes.length);
  const traf = bytes.indexOf('traf') - 4;
  bytes.writeUInt32BE(bytes.readUInt32BE(traf) + added.length, traf);
  const offset = bytes.indexOf('trun') + 12;
  if (bytes[bytes.indexOf('trun') + 7] & 1) bytes.writeInt32BE(bytes.length + 8, offset);
  return infoOnly ? bytes : Buffer.concat([bytes, mdat]);
}

/** The content of `path` in a stream, or nothing when there is none (yet). */
function smoothFile(stream, path) {
  if (!Object.hasOwn(streams, stream)) return undefined;
  if (/^manifest$/i.test(path)) return Buffer.from(streams[stream]());
  const [, bitrate, kind, name, time] = /^QualityLevels\((\d+)\)\/(Fragments|FragmentInfo)\((\w+)=(\d+)\)$/.exec(path) ?? [];
  if (!kind) return undefined;
  const origin = origins[stream] ?? 0;
  const start = Number(time) - origin;
  if (name.startsWith('text')) return subtitle(video.fragments.find(own => own.start === start));
  const recording = recordings[bitrate];
  if (!recording) return undefined;
  if (!stream.startsWith('live')) {
    const own = recording.fragments.find(fragment => fragment.start === start);
    return own && Buffer.concat([own.moof, own.mdat]);
  }
  // Rounded numbers must still find their fragment.
  let number = Math.floor(start / recording.loop) * recording.fragments.length;
  while (liveFragment(recording, number).start < start - 2000) number++;
  return Math.abs(liveFragment(recording, number).start - start) <= 2000 && number <= newest(recording)
    ? liveBytes(recording, number, origin, kind === 'FragmentInfo') : undefined;
}

/** What plays at the live edge right now, in seconds of the stream. */
const liveNow = stream => (Date.now() - began) / 1000 + (origins[stream] ?? 0) / SECOND;

module.exports = { liveNow, smoothFile, streams: Object.keys(streams) };

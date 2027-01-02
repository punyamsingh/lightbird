'use strict';

/**
 * MPEG-DASH streams made from the recordings in `fixtures`:
 *
 * - `vod.mpd`: two sizes of video, two languages of audio, and subtitles, in segments.
 * - `file.mpd`: video and audio as whole files with an index, as in the on-demand profile.
 * - `live.mpd`: a live stream that never ends, with a window of ten seconds, of which the last two are kept back.
 * - `short.mpd`: the same with too small a window to seek in.
 * - `protected.mpd`: a stream that needs a key. `licensed.mpd`: it also says where the key is, at `LICENSE_URL`. `broken.mpd`: not a manifest.
 * - `stream` and `unnamed`: `vod.mpd` without an extension. Only `stream` has the type of a manifest.
 * - `smooth`: a manifest of Smooth Streaming, which LightBird recognizes and does not play.
 */

const { readRecording } = require('./stream-server.cjs');

const video = readRecording('renewal-video.mp4');
const small = readRecording('renewal-video-small.mp4');
const audio = readRecording('renewal-audio.mp4');
const recordings = { video, small, audio };
/** A key that every browser can use (Clear Key). The address is not a real one. */
const LICENSE_URL = 'https://license.example.com/key';
const KEY_ID = Buffer.from('10000000100010001000100000000001', 'hex');
/** The box that names the key, in the form that all key systems share. */
const keyBox = Buffer.concat([Buffer.from('0000003470737368010000001077efecc0b24d02ace33c1e52e2fb4b00000001', 'hex'), KEY_ID, Buffer.alloc(4)]);
const liveBegan = Date.now() - 120_000;

const mpd = (attributes, content) => '<?xml version="1.0" encoding="UTF-8"?>\n'
  + `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" minBufferTime="PT1S" ${attributes}>${content}</MPD>`;
const timeline = ticks => `<SegmentTimeline>${ticks.slice(0, -1).map((tick, i) =>
  `<S t="${tick}" d="${ticks[i + 1] - tick}"/>`).join('')}</SegmentTimeline>`;
const inSegments = (name, { timescale, ticks }, first = 0, prefix = '') =>
  `<SegmentTemplate timescale="${timescale}" startNumber="${first}" initialization="${name}-init.mp4" `
  + `media="${prefix}${name}-$Number$.m4s">${timeline(ticks)}</SegmentTemplate>`;
const videoRepresentations = (content, names = ['small', 'video']) => names.map(name =>
  `<Representation id="${name}" ${name === 'small' ? 'bandwidth="100000" width="160" height="90"' : 'bandwidth="200000" width="320" height="180"'}>`
  + `${content(name)}</Representation>`).join('');
const videoSet = (content, names) => `<AdaptationSet contentType="video" mimeType="video/mp4" codecs="vp09.00.10.08">${
  videoRepresentations(content, names)}</AdaptationSet>`;
const audioSet = (language, content) => `<AdaptationSet contentType="audio" mimeType="audio/mp4" codecs="opus" lang="${language}">`
  + `<Representation id="audio-${language}" bandwidth="96000" audioSamplingRate="48000">${content}</Representation></AdaptationSet>`;
const textSet = (language, role = 'subtitle') => `<AdaptationSet contentType="text" mimeType="text/vtt" lang="${language}">`
  + `<Role schemeIdUri="urn:mpeg:dash:role:2011" value="${role}"/>`
  + `<Representation id="${role}-${language}" bandwidth="256"><BaseURL>${role}-${language}.vtt</BaseURL></Representation></AdaptationSet>`;

/** The whole recording with the index that the on-demand profile needs. */
function indexed({ init, segments, ticks, timescale }) {
  const index = Buffer.alloc(32 + 12 * segments.length);
  index.writeUInt32BE(index.length);
  index.write('sidx', 4, 'latin1');
  index.writeUInt32BE(1, 12);
  index.writeUInt32BE(timescale, 16);
  index.writeUInt16BE(segments.length, 30);
  segments.forEach((bytes, i) => {
    index.writeUInt32BE(bytes.length, 32 + 12 * i);
    index.writeUInt32BE(ticks[i + 1] - ticks[i], 36 + 12 * i);
    index.writeUInt32BE(0x90000000, 40 + 12 * i);
  });
  return { range: `${init.length}-${init.length + index.length - 1}`, init: `0-${init.length - 1}`, file: Buffer.concat([init, index, ...segments]) };
}
const whole = Object.fromEntries(Object.entries(recordings).map(([name, recording]) => [name, indexed(recording)]));
const inFile = name => `<BaseURL>${name}-file.mp4</BaseURL><SegmentBase indexRange="${whole[name].range}">`
  + `<Initialization range="${whole[name].init}"/></SegmentBase>`;

const loopTicks = ({ ticks }) => ticks.at(-1) - ticks[0];
const startOf = (recording, number) => Math.floor(number / recording.segments.length) * loopTicks(recording)
  + recording.ticks[number % recording.segments.length] - recording.ticks[0];

/** A live stream that repeats the recording. Every address has the same segments at the same time. */
function live(name, seconds) {
  const recording = recordings[name];
  const now = (Date.now() - liveBegan) / 1000 * recording.timescale;
  let next = Math.floor(now / loopTicks(recording)) * recording.segments.length;
  while (startOf(recording, next + 1) <= now) next++;
  let first = next - 1;
  while (now - startOf(recording, first) < (seconds + 2) * recording.timescale) first--;
  const ticks = Array.from({ length: next - first + 1 }, (_, i) => startOf(recording, first + i));
  return inSegments(name, { timescale: recording.timescale, ticks }, first, 'live-');
}
const liveManifest = seconds => mpd('profiles="urn:mpeg:dash:profile:isoff-live:2011" type="dynamic" '
  + `availabilityStartTime="${new Date(liveBegan).toISOString()}" publishTime="${new Date().toISOString()}" `
  + `minimumUpdatePeriod="PT1S" timeShiftBufferDepth="PT${seconds}S" suggestedPresentationDelay="PT2S"`,
`<Period id="1" start="PT0S">${videoSet(name => live(name, seconds))}</Period>`);

/** A live segment is a segment of the recording with the time of its place in the stream. */
function liveSegment(name, number) {
  const recording = recordings[name];
  const bytes = Buffer.from(recording.segments[number % recording.segments.length]);
  const box = bytes.indexOf('tfdt') + 4;
  const start = startOf(recording, number);
  if (bytes[box]) bytes.writeBigUInt64BE(BigInt(start), box + 4);
  else bytes.writeUInt32BE(start, box + 4);
  return bytes;
}

const onDemand = 'type="static" mediaPresentationDuration="PT8S"';
const cues = text => `WEBVTT\n\n00:00.000 --> 00:04.000\n${text} one\n\n00:04.000 --> 00:08.000\n<i>${text}</i> two`;
const manifests = {
  'vod.mpd': () => mpd(`profiles="urn:mpeg:dash:profile:isoff-live:2011" ${onDemand}`,
    `<Period>${videoSet(name => inSegments(name, recordings[name]))}${['en', 'de'].map(language => audioSet(language, inSegments('audio', audio))).join('')}${
      textSet('en')}${textSet('de')}${textSet('de', 'forced-subtitle')}</Period>`),
  'file.mpd': () => mpd(`profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" ${onDemand}`,
    `<Period>${videoSet(inFile)}${audioSet('en', inFile('audio'))}</Period>`),
  'live.mpd': () => liveManifest(10),
  'short.mpd': () => liveManifest(3),
  'protected.mpd': () => manifests['vod.mpd']().replace('codecs="vp09.00.10.08">', '$&<ContentProtection '
    + 'schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" cenc:default_KID="10000000-1000-1000-1000-100000000001" '
    + 'xmlns:cenc="urn:mpeg:cenc:2013"/><ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/>'),
  'licensed.mpd': () => manifests['protected.mpd']().replace('<ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/>',
    '<ContentProtection schemeIdUri="urn:uuid:e2719d58-a985-b3c9-781a-b030af78d30e" xmlns:dashif="https://dashif.org/CPS" '
    + `xmlns:cenc="urn:mpeg:cenc:2013"><cenc:pssh>${keyBox.toString('base64')}</cenc:pssh><dashif:Laurl>${LICENSE_URL}</dashif:Laurl></ContentProtection>`),
  'broken.mpd': () => 'not a manifest',
  stream: () => manifests['vod.mpd'](),
  unnamed: () => manifests['vod.mpd'](),
  smooth: () => Buffer.from('\uFEFF<?xml version="1.0" encoding="utf-16"?>\n<SmoothStreamingMedia MajorVersion="2" MinorVersion="2"/>', 'utf16le'),
};

/** The content of a file of these streams. */
function dashFile(name) {
  if (manifests[name]) return manifests[name]();
  const [, text, language] = /^(subtitle|forced-subtitle)-(en|de)\.vtt$/.exec(name) ?? [];
  if (text) return cues({ en: 'English', de: 'Deutsch' }[language] + (text === 'subtitle' ? '' : ' sign'));
  const [, isLive, recording, part] = /^(live-)?(video|small|audio)-(init\.mp4|file\.mp4|\d+\.m4s)$/.exec(name) ?? [];
  if (!recording) return undefined;
  if (part === 'init.mp4') return recordings[recording].init;
  if (part === 'file.mp4') return whole[recording].file;
  return isLive ? liveSegment(recording, parseInt(part, 10)) : recordings[recording].segments[parseInt(part, 10)];
}

module.exports = { dashFile, indexed, LICENSE_URL };

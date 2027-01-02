'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { copyFileSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { bitmapCaption } = require('./bitmap-caption.cjs');
const { addClosedCaptions } = require('./closed-captions.cjs');

const renditions = {
  low: { width: 160, height: 90, bandwidth: 350000, bitrate: '140k' },
  high: { width: 320, height: 180, bandwidth: 750000, bitrate: '400k' },
};
const hlsDuration = 8;
const subtitles = [
  { id: 'en', name: 'English', lang: 'en', cue: 'Fixture English' },
  { id: 'es', name: 'Spanish', lang: 'es', cue: 'Fixture Spanish' },
  { id: 'signs', name: 'Signs', lang: 'en', forced: true, cue: 'Fixture signs' },
  { id: 'carteles', name: 'Carteles', lang: 'es', forced: true, cue: 'Fixture carteles' },
];

function subtitleTag(id, group, isDefault = false) {
  const { name, lang, forced } = subtitles.find(track => track.id === id);
  return `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="${group}",NAME="${name}",LANGUAGE="${lang}"`
    + `,DEFAULT=${isDefault ? 'YES' : 'NO'},AUTOSELECT=${isDefault || forced ? 'YES' : 'NO'}`
    + `,FORCED=${forced ? 'YES' : 'NO'},URI="${id}.m3u8"`;
}

/** One cue for the length of a media segment, which starts `second` seconds into the clip. */
function subtitleSegment(second, text) {
  const time = value => `00:00:${String(value).padStart(2, '0')}.000`;
  // MPEG-TS starts at 1.4s in the FFmpeg HLS fixture.
  return 'WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:126000\n\n'
    + `${time(second)} --> ${time(second + 1)}\n${text}\n`;
}

const video = (size = '320x180') => ['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=24`];
const silence = ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono'];
const h264 = ['-c:v', 'libx264', '-profile:v', 'main', '-level:v', '3.0', '-pix_fmt', 'yuv420p',
  '-threads:v', '1', '-sc_threshold', '0', '-bf', '0'];
const mpeg4 = ['-c:v', 'mpeg4', '-q:v', '5', '-threads:v', '1', '-g', '48', '-bf', '0'];
const aac = ['-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', '64k'];

const styledCaption = `[Script Info]
ScriptType: v4.00+
PlayResX: 320
PlayResY: 180

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Fixture,sans-serif,20,&H0000FFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,1,0,2,10,10,12,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:03.00,Fixture,,0,0,0,,{\\i1}Synthetic caption{\\i0}
`;

/** A sign in the corner and a line of dialogue, in colours that the picture can be searched for. */
const signCaption = styledCaption.replace(/Dialogue:[^]*$/, [
  'Dialogue: 0,0:00:01.00,0:00:03.00,Fixture,,0,0,0,,Fixture line',
  'Dialogue: 1,0:00:01.00,0:00:03.00,Fixture,,0,0,0,,{\\an7\\pos(16,9)\\c&HFF00FF&}Fixture sign',
].join('\n') + '\n');
const plainCaption = '1\n00:00:01,000 --> 00:00:03,000\nFixture plain\n';

/**
 * Makes the header of the H.264 video in an MKV say that its colours are unknown, so that only the container names
 * them. Both have to name BT.601. FFmpeg has a filter for this, but newer versions then drop the colours of the container.
 */
function unnameColours(path) {
  const data = readFileSync(path);
  assert(data.includes(Buffer.from('55b18106', 'hex')), 'the MKV should name its colours');
  const header = data.indexOf(0x67, data.indexOf(Buffer.from('63a2', 'hex')) + 2);
  const size = data.readUInt16BE(header - 2);
  const digits = [...data.subarray(header, header + size)].map(byte => byte.toString(2).padStart(8, '0')).join('');
  const code = value => value.toString(2).padStart(8, '0').repeat(3);
  assert.equal(digits.split(code(6)).length, 2, 'the video should name its colours once');
  data.set(digits.replace(code(6), code(2)).match(/.{8}/g).map(byte => parseInt(byte, 2)), header);
  writeFileSync(path, data);
}

function generateFixtures(directory, { benchmark = false, remote = false } = {}) {
  mkdirSync(directory, { recursive: true });
  const ffmpeg = process.env.FFMPEG || 'ffmpeg';
  function encode(inputs, options, output, cwd = directory) {
    execFileSync(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
      ...inputs, '-map_metadata', '-1', '-fflags', '+bitexact', ...options, output],
    { cwd, stdio: ['ignore', 'ignore', 'inherit'] });
  }

  encode([...video(), ...silence], ['-t', '4', ...h264, '-g', '48', ...aac, '-movflags', '+faststart'], 'native.mp4');
  encode([...video(), ...silence], ['-t', '4', '-c:v', 'libvpx-vp9', '-crf', '35', '-b:v', '0',
    '-threads:v', '1', '-g', '48', '-c:a', 'libopus', '-b:a', '32k'], 'native.webm');
  encode(silence, ['-t', '4', ...aac, '-movflags', '+faststart'], 'audio-only.m4a');
  encode(silence, ['-t', '4', ...aac], 'audio-only.mkv');
  encode([...video(), ...silence], ['-t', '4', ...mpeg4, ...aac], 'audio-with-unsupported-video.mkv');
  encode(video(), ['-t', '4', ...h264, '-g', '48'], 'video-only.mkv');
  encode([...video(), ...silence], ['-t', '4', '-c:v', 'libx265', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-x265-params',
    'log-level=error:keyint=48:min-keyint=48:scenecut=0:open-gop=0:bframes=0', ...aac], 'hevc.mkv');
  // Colours that only the container names, and that no browser would take for granted at this size.
  encode(video('1280x720'), ['-t', '4', '-vf', 'format=yuv420p,setparams=color_primaries=smpte170m:color_trc=smpte170m:colorspace=smpte170m',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-threads:v', '1', '-g', '48',
    '-color_primaries', 'smpte170m', '-color_trc', 'smpte170m', '-colorspace', 'smpte170m', '-write_crc32', '0'], 'colours.mkv');
  unnameColours(join(directory, 'colours.mkv'));
  encode(video(), ['-t', '4', ...mpeg4], 'legacy.avi');
  // As most DivX and Xvid files are: with frames that depend on later ones, and with MP3.
  encode([...video(), '-f', 'lavfi', '-i', 'sine=440:r=48000'], ['-t', '4', '-c:v', 'mpeg4', '-vtag', 'XVID', '-q:v', '3',
    '-threads:v', '1', '-g', '48', '-bf', '2', '-c:a', 'libmp3lame', '-b:a', '128k'], 'divx.avi');
  // H.264 in containers that browsers do not read, with frames that depend on later ones.
  const tone = (frequency = 440) => ['-f', 'lavfi', '-i', `sine=${frequency}:r=48000`];
  const reordered = ['-t', '4', ...h264, '-bf', '2', '-g', '48'];
  encode([...video(), ...tone()], [...reordered, '-c:a', 'libmp3lame', '-b:a', '128k'], 'h264.avi');
  encode([...video(), ...tone()], [...reordered, ...aac], 'broadcast.ts');
  encode([...video(), ...tone()], [...reordered, '-c:a', 'ac3', '-mpegts_m2ts_mode', '1'], 'camera.m2ts');
  encode([...video(), ...tone()], [...reordered, ...aac, '-ar', '44100'], 'web.flv');
  // MPEG-2 in a container of its own, which does not list its key frames.
  encode([...video(), ...tone()], ['-t', '4', '-c:v', 'mpeg2video', '-q:v', '4', '-g', '48', '-sc_threshold', '1000000000',
    '-threads:v', '1', '-c:a', 'mp2'], 'disc.mpg');
  // The sound begins later, or FFmpeg would delay the picture by the silence that its encoder puts first.
  encode([...video(), '-itsoffset', '0.1', ...tone()], ['-t', '4', '-c:v', 'wmv2', '-q:v', '4', '-g', '48', '-sc_threshold', '1000000000',
    '-threads:v', '1', '-c:a', 'wmav2'], 'media.wmv');
  // The same picture and sound from the encoder of Windows, see encode.ps1 there.
  for (const name of ['vc1.wmv', 'wmv9.wmv']) copyFileSync(join(__dirname, 'windows', name), join(directory, name));
  // Nothing decodes this. The player has to say so.
  encode([...video(), ...tone()], ['-t', '4', '-c:v', 'flv', '-q:v', '4', '-g', '48', '-sc_threshold', '1000000000',
    '-threads:v', '1', '-c:a', 'libmp3lame', '-ar', '44100'], 'sorenson.flv');
  // As on a DVD, in other containers.
  for (const name of ['mpeg2.mkv', 'mpeg2.avi']) encode([...video(), '-f', 'lavfi', '-i', 'sine=440:r=48000'], ['-t', '4', '-c:v', 'mpeg2video', '-q:v', '3',
    '-threads:v', '1', '-g', '12', '-bf', '2', '-c:a', 'ac3', '-b:a', '192k'], name);

  writeFileSync(join(directory, 'styled.ass'), styledCaption);
  writeFileSync(join(directory, 'bitmap.sup'), bitmapCaption());
  writeFileSync(join(directory, 'chapters.ffmeta'), `;FFMETADATA1
[CHAPTER]
TIMEBASE=1/1000
START=0
END=2000
[CHAPTER]
TIMEBASE=1/1000
START=2000
END=4000
`);
  encode([...video(), ...silence, ...silence, '-i', 'styled.ass', '-i', 'bitmap.sup', '-i', 'chapters.ffmeta'], [
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:s', '-map', '4:s',
    '-map_chapters', '5', '-metadata:c:0', 'title=Intro', '-metadata:c:1', 'title=End',
    '-t', '4', ...h264, '-g', '48', ...aac, '-c:s', 'copy',
    '-metadata:s:a:0', 'title=Main', '-metadata:s:a:0', 'language=eng',
    '-metadata:s:a:1', 'title=Alternate', '-metadata:s:a:1', 'language=spa',
    '-metadata:s:s:0', 'title=Styled text', '-metadata:s:s:1', 'title=Bitmap',
    '-disposition:s:1', 'forced',
  ], 'tracks.mkv');

  // A tone for each track, so that a check can hear which one plays, and one key frame in ten seconds.
  encode([...video(), ...tone(440), ...tone(880), ...tone(1320)], [
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:a', '-t', '12', ...h264, '-g', '240',
    '-c:a', 'aac', '-b:a', '64k', '-c:a:2', 'libopus',
    ...[['Main', 'eng'], ['Alternate', 'spa'], ['Third', 'fre']].flatMap(([title, language], i) =>
      [`-metadata:s:a:${i}`, `title=${title}`, `-metadata:s:a:${i}`, `language=${language}`]),
  ], 'languages.mkv');

  if (remote) {
    // A minute at 4 Mbit/s. The noise keeps the size near that, so a player that reads too much shows.
    encode(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24,noise=alls=40:allf=t', ...silence], [
      '-t', '60', ...h264, '-preset', 'ultrafast', '-g', '48', '-b:v', '4M', '-minrate', '4M', '-maxrate', '4M', '-bufsize', '4M', ...aac,
    ], 'remote.mkv');
  }

  writeFileSync(join(directory, 'sign.ass'), signCaption);
  writeFileSync(join(directory, 'plain.srt'), plainCaption);
  // A black picture, so that only the subtitles have a colour.
  const black = ['-f', 'lavfi', '-i', 'color=black:size=320x180:rate=24'];
  encode([...black, ...silence, '-i', 'plain.srt', '-i', 'sign.ass', '-itsoffset', '1', '-i', 'bitmap.sup'], [
    '-map', '0:v', '-map', '1:a', '-map', '2:s', '-map', '3:s', '-map', '4:s', '-t', '4', ...h264, '-g', '48', ...aac,
    '-c:s:0', 'srt', '-c:s:1', 'copy', '-c:s:2', 'copy',
    '-metadata:s:s:0', 'title=Plain', '-metadata:s:s:0', 'language=eng',
    '-metadata:s:s:1', 'title=Styled', '-metadata:s:s:1', 'language=jpn', '-metadata:s:s:2', 'title=Bitmap',
  ], 'subtitles.mkv');
  // As on television. The pictures are drawn by the encoder, in other parts than those of the MKV.
  encode([...black, ...silence, '-fix_sub_duration', '-itsoffset', '1', '-i', 'bitmap.sup'], [
    '-map', '0:v', '-map', '1:a', '-map', '2:s', '-t', '4', ...h264, '-g', '48', ...aac,
    '-c:s', 'dvbsub', '-metadata:s:s:0', 'language=eng',
  ], 'subtitles.ts');
  encode([...black, ...silence, '-i', 'plain.srt'], [
    '-map', '0:v', '-map', '1:a', '-map', '2:s', '-t', '4', ...h264, '-g', '48', ...aac,
    '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng', '-movflags', '+faststart',
  ], 'subtitles.mp4');

  const master = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-INDEPENDENT-SEGMENTS'];
  for (const [name, { width, height, bandwidth, bitrate }] of Object.entries(renditions)) {
    const variant = join(directory, 'hls', name);
    mkdirSync(variant, { recursive: true });
    encode([...video(`${width}x${height}`), ...silence], [
      '-t', String(hlsDuration), ...h264, '-g', '24', '-b:v', bitrate, ...aac, '-f', 'hls',
      '-hls_time', '1', '-hls_playlist_type', 'vod', '-hls_flags', 'independent_segments',
      '-hls_segment_filename', '%d.ts',
    ], 'index.m3u8', variant);
    master.push(`#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${width}x${height},CODECS="avc1.4d401e,mp4a.40.2"`,
      `${name}/index.m3u8`);
  }
  writeFileSync(join(directory, 'hls', 'master.m3u8'), master.join('\n') + '\n');

  for (const track of subtitles) {
    const playlist = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:1', '#EXT-X-PLAYLIST-TYPE:VOD'];
    for (let i = 0; i < hlsDuration; i++) {
      const segment = track.id + '-' + i + '.vtt';
      playlist.push('#EXTINF:1.000000,', segment);
      writeFileSync(join(directory, 'hls', segment), subtitleSegment(i, track.cue));
    }
    playlist.push('#EXT-X-ENDLIST');
    writeFileSync(join(directory, 'hls', track.id + '.m3u8'), playlist.join('\n') + '\n');
  }
  const header = master.slice(0, 3);
  const variants = master.slice(3);
  const writeMaster = (name, media, attributes) => writeFileSync(join(directory, 'hls', name), [...header, ...media,
    ...variants.map((line, index) => line.startsWith('#') ? line + attributes(variants[index + 1].split('/')[0]) : line),
  ].join('\n') + '\n');

  writeMaster('subtitles.m3u8', ['en', 'es', 'signs'].map(id => subtitleTag(id, 'subs', id === 'en')),
    () => ',SUBTITLES="subs"');

  // Two languages, no default subtitle, and a subtitle group per rendition with its own order.
  const audio = join(directory, 'hls', 'audio');
  mkdirSync(audio);
  encode(silence, ['-t', String(hlsDuration), ...aac, '-f', 'hls', '-hls_time', '1', '-hls_playlist_type', 'vod',
    '-hls_segment_filename', '%d.ts'], 'index.m3u8', audio);
  writeMaster('dubbed.m3u8', [
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="audio/index.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Spanish",LANGUAGE="es",DEFAULT=NO,AUTOSELECT=YES,URI="audio/index.m3u8?es"',
    ...['en', 'signs', 'carteles'].map(id => subtitleTag(id, 'subs-low')),
    ...['carteles', 'signs', 'en'].map(id => subtitleTag(id, 'subs-high')),
  ], name => `,AUDIO="audio",SUBTITLES="subs-${name}"`);

  const captions = join(directory, 'hls', 'cc');
  mkdirSync(captions);
  encode(video('160x90'), ['-t', String(hlsDuration), ...h264, '-g', '24', '-slices', '1'], 'plain.h264', captions);
  writeFileSync(join(captions, 'captioned.h264'), addClosedCaptions(readFileSync(join(captions, 'plain.h264')), [
    // Each caption fits in one segment: hls.js drops one that is cut off by a seek.
    { start: 1.5, end: 1.875, text: 'Fixture CC one' }, { start: 5.5, end: 5.875, text: 'Fixture CC two' },
  ], 24));
  encode(['-framerate', '24', '-i', 'captioned.h264', ...silence], [
    '-map', '0:v', '-map', '1:a', '-t', String(hlsDuration), '-c:v', 'copy', ...aac, '-f', 'hls',
    '-hls_time', '1', '-hls_playlist_type', 'vod', '-hls_segment_filename', '%d.ts',
  ], 'index.m3u8', captions);
  writeFileSync(join(directory, 'hls', 'captions.m3u8'), [...header,
    '#EXT-X-MEDIA:TYPE=CLOSED-CAPTIONS,GROUP-ID="cc",NAME="Fixture CC",LANGUAGE="en",INSTREAM-ID="CC1"',
    variants[0] + ',CLOSED-CAPTIONS="cc"', 'cc/index.m3u8',
  ].join('\n') + '\n');

  if (benchmark) {
    encode([...video(), ...silence, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'], [
      '-map', '0:v', '-map', '1:a', '-map', '2:a', '-t', '12', ...h264, '-g', '48', ...aac,
      '-metadata:s:a:0', 'title=Main', '-metadata:s:a:0', 'language=eng', '-disposition:a:0', 'default',
      '-metadata:s:a:1', 'title=Alternate', '-metadata:s:a:1', 'language=spa', '-disposition:a:1', '0',
    ], 'benchmark-tracks.mkv');
    // Chromium leaves this sound out, so LightBird decodes it.
    encode(['-i', 'benchmark-tracks.mkv'], ['-map', '0:v', '-map', '0:a:0', '-c:v', 'copy', '-c:a', 'ac3'],
      'benchmark-dolby.mkv');
    encode([...video(), ...silence], ['-t', '15', ...h264, '-g', '144', ...aac, '-movflags', '+faststart'], 'long-gop.mp4');
    const uhd = [...video('3840x2160'), ...silence];
    encode(uhd, ['-t', '4', '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high',
      '-pix_fmt', 'yuv420p', '-threads:v', '2', '-g', '48', '-sc_threshold', '0',
      ...aac, '-movflags', '+faststart'], 'uhd-h264.mp4');
    encode(uhd, ['-t', '4', '-c:v', 'libx265', '-preset', 'ultrafast', '-profile:v', 'main10',
      '-pix_fmt', 'yuv420p10le', '-x265-params', 'pools=2:frame-threads=1:keyint=48:scenecut=0:log-level=error',
      '-tag:v', 'hvc1', ...aac, '-movflags', '+faststart'], 'uhd-hevc.mp4');
  }
}

module.exports = { generateFixtures, unnameColours, hlsDuration, subtitles, subtitleSegment };

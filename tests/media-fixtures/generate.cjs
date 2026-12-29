'use strict';

const { execFileSync } = require('node:child_process');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { bitmapCaption } = require('./bitmap-caption.cjs');

const renditions = {
  low: { width: 160, height: 90, bandwidth: 350000, bitrate: '140k' },
  high: { width: 320, height: 180, bandwidth: 750000, bitrate: '400k' },
};
const hlsDuration = 8;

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

function generateFixtures(directory, { benchmark = false } = {}) {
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
  encode(video(), ['-t', '4', ...mpeg4], 'legacy.avi');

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

  const subtitles = [
    { id: 'en', name: 'English', lang: 'en', default: true, forced: false, cue: 'Fixture English' },
    { id: 'es', name: 'Spanish', lang: 'es', default: false, forced: false, cue: 'Fixture Spanish' },
    { id: 'signs', name: 'Signs', lang: 'en', default: false, forced: true, cue: 'Fixture signs' },
  ];
  const subtitleMaster = [...master.slice(0, 3)];
  for (const track of subtitles) {
    const playlist = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:1', '#EXT-X-PLAYLIST-TYPE:VOD'];
    for (let i = 0; i < hlsDuration; i++) {
      const start = String(i).padStart(2, '0');
      const end = String(i + 1).padStart(2, '0');
      const segment = track.id + '-' + i + '.vtt';
      playlist.push('#EXTINF:1.000000,', segment);
      // MPEG-TS starts at 1.4s in the FFmpeg HLS fixture.
      writeFileSync(join(directory, 'hls', segment),
        'WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:126000\n\n'
        + '00:00:' + start + '.000 --> 00:00:' + end + '.000\n' + track.cue + '\n');
    }
    playlist.push('#EXT-X-ENDLIST');
    writeFileSync(join(directory, 'hls', track.id + '.m3u8'), playlist.join('\n') + '\n');
    subtitleMaster.push('#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="' + track.name
      + '",LANGUAGE="' + track.lang + '",DEFAULT=' + (track.default ? 'YES' : 'NO')
      + ',AUTOSELECT=' + (track.default || track.forced ? 'YES' : 'NO')
      + ',FORCED=' + (track.forced ? 'YES' : 'NO') + ',URI="' + track.id + '.m3u8"');
  }
  subtitleMaster.push(...master.slice(3).map(line => line.startsWith('#EXT-X-STREAM-INF')
    ? line + ',SUBTITLES="subs"' : line));
  writeFileSync(join(directory, 'hls', 'subtitles.m3u8'), subtitleMaster.join('\n') + '\n');

  if (benchmark) {
    encode([...video(), ...silence, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'], [
      '-map', '0:v', '-map', '1:a', '-map', '2:a', '-t', '12', ...h264, '-g', '48', ...aac,
      '-metadata:s:a:0', 'title=Main', '-metadata:s:a:0', 'language=eng', '-disposition:a:0', 'default',
      '-metadata:s:a:1', 'title=Alternate', '-metadata:s:a:1', 'language=spa', '-disposition:a:1', '0',
    ], 'benchmark-tracks.mkv');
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

module.exports = { generateFixtures, hlsDuration };

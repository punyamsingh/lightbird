# Playback fixtures

Install FFmpeg and FFprobe from the same build. The generator uses `libx264`, `libvpx-vp9`, `libopus` and FFmpeg's built-in AAC and MPEG-4 encoders. Put the tools on your PATH or set `FFMPEG` and `FFPROBE` to their executable paths.

```sh
pnpm media:fixtures
```

That command generates the full corpus with [generate.cjs](generate.cjs) and starts the server on `127.0.0.1:9003`. Set `MEDIA_FIXTURE_PORT` to change the port. The server prints the temporary directory for local-file workloads and removes it when stopped with Ctrl+C. Benchmarks can use the URLs below or import `withFixtures(async (url, directory) => { ... })` from [server.cjs](server.cjs) for an isolated server and automatic cleanup.

## Corpus

All pictures are moving FFmpeg test patterns, all audio is synthetic 48 kHz mono silence, and both caption cues were written for the suite. The generated files can be redistributed. Record the FFmpeg build for byte-for-byte comparisons because encoder versions and builds may produce different bytes. The entire on-disk set is about 1.7 MB with FFmpeg 7.1.1.

Run `pnpm media:fixtures` to generate every file in this table. The generation column identifies the encoder options or input used by that command. Progressive clips are four seconds long, with 320×180 video at 24 fps where present. Progressive keyframes are at 0 and 2 seconds relative to the first video timestamp.

| Relative URL | Expected tracks and profiles | Generation |
| --- | --- | --- |
| `native.mp4` | H.264 Main level 3.0, AAC LC | `libx264 -g 48`, `aac`, `+faststart` |
| `native.webm` | VP9 Profile 0, Opus | `libvpx-vp9 -g 48`, `libopus` |
| `audio-only.m4a` | AAC LC only, no video or keyframes | `anullsrc`, `aac`, `+faststart` |
| `audio-only.mkv` | AAC LC only, no video or keyframes | `anullsrc`, `aac`, Matroska muxer |
| `audio-with-unsupported-video.mkv` | MPEG-4 Part 2 Simple Profile, AAC LC | `mpeg4 -g 48`, `aac` |
| `video-only.mkv` | H.264 Main level 3.0 only | `libx264 -g 48` |
| `legacy.avi` | MPEG-4 Part 2 Simple Profile only | `mpeg4 -g 48` |
| `divx.avi` | MPEG-4 Part 2 Advanced Simple Profile with B-frames, MP3 | `mpeg4 -vtag XVID -g 48 -bf 2`, `libmp3lame` |
| `h264.avi` | H.264 Main with B-frames, MP3 | `libx264 -bf 2 -g 48`, `libmp3lame` |
| `broadcast.ts` | H.264 Main with B-frames, AAC LC, MPEG transport stream | `libx264 -bf 2 -g 48`, `aac` |
| `camera.m2ts` | H.264 Main with B-frames, AC-3, transport stream with 192-byte packets | `libx264 -bf 2 -g 48`, `ac3`, `-mpegts_m2ts_mode 1` |
| `web.flv` | H.264 Main with B-frames, AAC LC at 44.1 kHz | `libx264 -bf 2 -g 48`, `aac` |
| `disc.mpg` | MPEG-2 Main, MP2, in a program stream as on a DVD | `mpeg2video -g 48`, `mp2` |
| `media.wmv` | Windows Media Video 8 and Audio 2 | `wmv2 -g 48`, `wmav2` |
| `vc1.wmv`, `wmv9.wmv` | VC-1 Advanced Profile with Windows Media Audio 2, and Windows Media Video 9 with Audio Pro | copied from [windows](windows), where [encode.ps1](windows/encode.ps1) makes them with the encoder of Windows |
| `sorenson.flv` | Sorenson Spark, MP3. Not playable: the player names the codec | `flv -g 48`, `libmp3lame` |
| `mpeg2.mkv`, `mpeg2.avi` | MPEG-2 Main Profile with B-frames, AC-3 | `mpeg2video -g 12 -bf 2`, `ac3` |
| `tracks.mkv` | H.264 Main level 3.0, AAC LC Main (English) and Alternate (Spanish), styled ASS, forced PGS bitmap, two chapters | `libx264 -g 48`, two `anullsrc` inputs, `aac`, generated chapter metadata, and `-c:s copy` from the generated subtitle files |
| `languages.mkv` | H.264 Main level 3.0, AAC LC Main (English, 440 Hz) and Alternate (Spanish, 880 Hz), Opus Third (French, 1320 Hz), 12 seconds with key frames at 0 and 10 | `libx264 -g 240`, three `sine` inputs, `aac`, `libopus` |
| `subtitles.mkv` | H.264 black picture, AAC LC, plain SRT (English), ASS with a positioned sign and its own resolution (Japanese), PGS bitmap | `libx264`, `aac`, and `-c:s copy` from the generated subtitle files |
| `subtitles.ts` | H.264 black picture, AAC LC, DVB bitmap (English) in a transport stream as on television | `libx264`, `aac`, `dvbsub` from the same PGS file |
| `subtitles.mp4` | H.264 black picture, AAC LC, mov_text (English) | `libx264`, `aac`, `mov_text` from the same SRT |
| `styled.ass`, `bitmap.sup` | Styled text and bitmap source cues from 1 to 3 seconds, no video keyframes | Inline ASS style and authored PGS display sets from [bitmap-caption.cjs](bitmap-caption.cjs) |
| `hls/master.m3u8` | 160×90 and 320×180 H.264 Main level 3.0 / AAC LC VOD renditions, eight independent one-second MPEG-TS segments per rendition | `libx264 -g 24`, `aac`, `-hls_time 1 -hls_playlist_type vod` |
| `live/master.m3u8` | Same two renditions and codecs, four-segment sliding window, one new sequence per second | Same encoded segments as VOD. The server signals a discontinuity when timestamps reset on each loop |
| `hls/subtitles.m3u8`, `live/subtitles.m3u8` | The renditions above with WebVTT subtitles: English (default), Spanish, and a forced English track. Live cues name their segment | Written by the generator and the server, one cue per segment |
| `hls/dubbed.m3u8` | The renditions above with English and Spanish audio, forced subtitles in both languages, no default subtitle, and a differently ordered subtitle group for each rendition | `hls/audio/` from `anullsrc`, `aac` |
| `hls/captions.m3u8` | One rendition with CEA-608 captions inside the video | Captions added to the H.264 stream by [closed-captions.cjs](closed-captions.cjs) |
| `large.mp4` | Same tracks and keyframes as `native.mp4`, 4 GiB HTTP entity | The server streams a trailing ISO BMFF `free` box on demand without generating a multi-GB file |

## HTTP delivery

Prefix any relative URL with one of these paths, for example `http://127.0.0.1:9003/slow/native.mp4`. HLS playlists and segments stay in the same mode. The server exposes range headers to browser JavaScript and uses `Cache-Control: no-store`.

| Path | Behavior |
| --- | --- |
| `/range/` | 200 for ordinary requests, 206 for a single satisfiable byte range, and 416 for unsupported or unsatisfiable ranges. Supports bounded, open-ended and suffix ranges. |
| `/ignore-range/` | 200 with the complete entity even when Range is present. |
| `/slow/` | Range handling with a 60 ms pause before each block of up to 4 KiB. |
| `/fail/` | Deliberate HTTP 503. |

Use a bounded Range or HEAD request first when inspecting `large.mp4`. A full read delivers the advertised 4 GiB. The virtual padding exercises large offsets and transfers with a four-second timeline and metadata at the front.

## Browser and fixture checks

With the Lightbird web app running on port 9002, run `pnpm test:media`. Use `LIGHTBIRD_TEST_URL` to target another Lightbird web app instance. The command verifies stream metadata, keyframes, delivery modes and live playlist rollover, then observes frames from MP4, WebM, video-only MKV and both HLS masters. It checks decoded audio and advancing playback for the audio-only controls and verifies that the mixed-codec MKV shows an actionable error with no presented frame.

It also checks HLS subtitles: selection, forced subtitles while subtitles are off, quality and audio changes, live playlists, captions inside the video, and moving between sources.

[safari.cjs](safari.cjs) checks HLS subtitles in Safari through `safaridriver`, once with hls.js and once with Safari's own HLS player. It runs in the `screen-readers.yml` workflow on macOS. To run it on a Mac, enable `safaridriver`, generate the fixtures into a directory, start the web app and pass that directory:

```sh
node tests/media-fixtures/safari.cjs path/to/fixtures
```

To reproduce the roadmap readiness defect, point the browser check at the web app from the recorded release commit. [Baseline eeb8bf8](https://github.com/punyamsingh/lightbird/commit/eeb8bf8d3125abe120a1e9d5c4f9d54c73994bb1).

```sh
node tests/media-fixtures/browser.cjs --baseline
```

The baseline check uploads `audio-with-unsupported-video.mkv` through the React player. It waits for `canplay`, `playing`, decoded audio and a clock beyond 0.75 seconds, then checks that the video still has zero width and has delivered no frame callback. Keep this diagnostic pointed at a recorded baseline once the readiness bug is fixed.

On the recorded baseline, headless Chromium 151.0.7922.34 on Windows fired both events and decoded 605 audio bytes by 0.798 seconds. Video width stayed at zero and no frame was presented. The same run presented frames from both native controls and both HLS masters.

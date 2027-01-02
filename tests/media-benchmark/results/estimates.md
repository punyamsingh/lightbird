# Estimates against playback

Recorded on 2 January 2027 with two samples per workload, for issue #150, on win32 10.0.26300 with AMD Ryzen 7 4800H with Radeon Graphics, an AMD Radeon iGPU and a GeForce GTX 1650. Both browsers ran headless. Each cell has the browser's answer before playback, then what the cold trials saw.

## What it shows

- Every answer about picture, smoothness and sound that could be checked came true. Chromium says that it cannot decode AC-3, and LightBird's media engine played that sound. Edge says that it can, and did.
- An unknown stays unknown: FFmpeg's `mpeg4` has no codec string to ask about. That picture did not play.
- **"Smooth" is not evidence here.** Both browsers also say it about 8K at 960 frames a second. They answer from what the profile has played before, and a new profile has played nothing. Edge does the same with "power efficient". LightBird's warnings use neither answer, only what happens during playback.
- Edge decoded 4K and HLS in hardware, and the small clips in software. Chromium had no hardware decoder in this run, and said so.

## What is missing

- **Power** was not measured. A decoder in hardware only stands in for it, so software does not refute "power efficient" and is listed as not confirmed.
- **4K HEVC**, phones, Firefox, Safari and other graphics cards were not tested. No encoder for the HEVC clip was at hand.
- One of two `paced-progressive` trials in Chromium was starved by the slow connection, so there is no verdict on its picture.
- The clips were made with FFmpeg 5.1.4 in WebAssembly. It cannot encode VP9, so `native-webm` has the picture of `scripts/fixtures/renewal-video.mp4`.

## Edge 159.0.4402.78

| Workload | Picture | Smooth | Power efficient / in hardware | Sound | Video decoder | Audio decoder |
| --- | --- | --- | --- | --- | --- | --- |
| native-mp4 | yes → yes, agrees | yes → yes, agrees | yes → no, not confirmed | yes → yes, agrees | FFmpegVideoDecoder | FFmpegAudioDecoder |
| native-webm | yes → yes, agrees | yes → yes, agrees | yes → no, not confirmed | yes → yes, agrees | VpxVideoDecoder | OpusAudioDecoder |
| local-mkv-tracks | yes → yes, agrees | yes → yes, agrees | yes → no, not confirmed | yes → yes, agrees | FFmpegVideoDecoder | FFmpegAudioDecoder |
| local-mkv-dolby | yes → yes, agrees | yes → yes, agrees | yes → no, not confirmed | yes → yes, agrees | FFmpegVideoDecoder | MediaFoundationAudioDecoder |
| remote-mkv | yes → yes, agrees | yes → yes, agrees | yes → no, not confirmed | yes → yes, agrees | FFmpegVideoDecoder | FFmpegAudioDecoder |
| local-mkv-legacy | — → no, no estimate | — → —, no estimate | — → —, no estimate | yes → yes, agrees | — | FFmpegAudioDecoder |
| long-gop-seek | yes → yes, agrees | yes → yes, agrees | yes → no, not confirmed | yes → yes, agrees | FFmpegVideoDecoder | FFmpegAudioDecoder |
| paced-progressive | yes → yes, agrees | yes → yes, agrees | yes → no, not confirmed | yes → yes, agrees | FFmpegVideoDecoder | FFmpegAudioDecoder |
| live-hls | yes → yes, agrees | yes → yes, agrees | yes → yes, agrees | yes → yes, agrees | D3D11VideoDecoder | FFmpegAudioDecoder |
| 4k-h264-high | yes → yes, agrees | yes → yes, agrees | yes → yes, agrees | yes → yes, agrees | D3D11VideoDecoder | FFmpegAudioDecoder |

## Chromium 151.0.7922.34

| Workload | Picture | Smooth | Power efficient / in hardware | Sound | Video decoder | Audio decoder |
| --- | --- | --- | --- | --- | --- | --- |
| native-mp4 | yes → yes, agrees | yes → yes, agrees | no → no, agrees | yes → yes, agrees | FFmpegVideoDecoder | FFmpegAudioDecoder |
| native-webm | yes → yes, agrees | yes → yes, agrees | no → no, agrees | yes → yes, agrees | VpxVideoDecoder | FFmpegAudioDecoder |
| local-mkv-tracks | yes → yes, agrees | yes → yes, agrees | no → no, agrees | yes → yes, agrees | FFmpegVideoDecoder | FFmpegAudioDecoder |
| local-mkv-dolby | yes → yes, agrees | yes → yes, agrees | no → no, agrees | no → no, agrees | FFmpegVideoDecoder | — |
| remote-mkv | yes → yes, agrees | yes → yes, agrees | no → no, agrees | yes → yes, agrees | FFmpegVideoDecoder | FFmpegAudioDecoder |
| local-mkv-legacy | — → no, no estimate | — → —, no estimate | — → —, no estimate | yes → yes, agrees | — | FFmpegAudioDecoder |
| long-gop-seek | yes → yes, agrees | yes → yes, agrees | no → no, agrees | yes → yes, agrees | FFmpegVideoDecoder | FFmpegAudioDecoder |
| paced-progressive | yes → —, mixed trials | yes → yes, agrees | no → no, agrees | yes → yes, agrees | FFmpegVideoDecoder | FFmpegAudioDecoder |
| live-hls | yes → yes, agrees | yes → yes, agrees | no → no, agrees | yes → yes, agrees | FFmpegVideoDecoder | FFmpegAudioDecoder |
| 4k-h264-high | yes → yes, agrees | yes → yes, agrees | no → no, agrees | yes → yes, agrees | FFmpegVideoDecoder | FFmpegAudioDecoder |

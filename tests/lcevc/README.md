# LCEVC evaluation

Should LightBird offer the LCEVC enhancement (MPEG-5 Part 2) for adaptive streams
([issue 141](https://github.com/punyamsingh/lightbird/issues/141))? Measured on 2027-01-02. **The answer is no.**
LightBird plays the base layer of these streams, as before, and loads nothing for the enhancement.

LCEVC adds a small layer to a video of low resolution. A decoder in JavaScript, WebAssembly and WebGL draws the result
on a canvas over the video. Here the base layer has 960 x 540 and the result 1920 x 1080.

## Why not

- **It costs more than real 1080p.** Plain H.264 in 1080p took a fifth of the CPU time in Edge and half in Firefox, and
  lost no frames.
- **It is often off.** After a seek in Edge, the sharper picture was missing for 1.6 to 8 seconds. In Firefox the
  decoder fell behind and turned the enhancement off for most of the time.
- **It is sharper, but not closer to the film.** See the picture quality below.
- **A missing file stops the video.** Without the WASM file of the decoder, `load()` of Shaka Player fails and not even
  the base layer plays. LightBird would have to check for that itself.
- **It cannot be hosted in one place.** The worker of the decoder loads `mp4box` 0.5.2 from `cdn.jsdelivr.net`. There is
  an option for the version, but none for the address.
- **It does not fit the player.** The decoder takes only a real video element. `DashSession` gives Shaka Player a
  stand-in, so that a closed stream cannot empty the element. The decoder also sets `loop` and the `display` style of
  the video. Filters, zoom and screenshots of LightBird use the video element, so they would miss the canvas.
- **Licenses.** The decoder comes under the BSD-3-Clause-Clear license, which grants no patent rights. V-Nova says that
  a service that distributes LCEVC video most likely [needs a license](https://v-nova.com/licensing-lcevc-vdlp), with a
  waiver for small ones. The page does not mention players in a browser. This is not legal advice.
- **No known need.** Nobody has asked LightBird for it, and no stream is known apart from the samples of V-Nova.

Look at it again when somebody has LCEVC streams, and the decoder can be hosted as a whole and costs less.

## Versions

| | |
| --- | --- |
| Shaka Player | 5.4.0. The DASH build that LightBird ships has the connection to the decoder, which is off. |
| Decoder | [`lcevc_dec.js`](https://www.npmjs.com/package/lcevc_dec.js) 1.3.0 of August 2025, the latest |
| Extra download, gzip | 192 KB: 64 KB script, 98 KB WASM, and 31 KB `mp4box` from the CDN |
| Needs | Media Source Extensions, WebAssembly, WebGL and a worker. A page with a content security policy has to allow the CDN. |
| Browsers | Edge 159 and Firefox 153 on Windows 11, without a window. Safari and phones were not tested. |
| Device | Laptop with an AMD Ryzen 7 4800H. Its Radeon graphics drew the pictures. |

## Cost of playing

The middle one of three runs of 6 seconds, each alone, from a local server. CPU is in percent of one core.

| | Base layer | Enhanced | Plain 1080p |
| --- | --- | --- | --- |
| Edge: CPU | 21% | 117% | 23% |
| - Graphics (3D) | 5% | 42% | 2% |
| - Lost frames of 180 | 0 | 6 (2 to 20) | 0 |
| - First picture | 0.25 s | 0.68 s, enhanced after 2.9 s | 0.24 s |
| Firefox: CPU | 95% | 308% | 151% |
| - Graphics (3D) | 0% | 19% | 0% |
| - Frames that the decoder left out, of 180 | 0 | 77 (67 to 83) | 0 |
| - First picture | 0.35 s | 2.0 s, enhanced after 5.2 s | 0.60 s |

Single runs differ by up to a factor of two, but each enhanced run took more than each plain one. Windows reported no time for
video decoding, so the browsers may have decoded in software here. With hardware decoding plain 1080p would gain more.
Power was not measured. CPU and graphics time stand in for it.

## After a seek

Seconds without the enhancement, of the 8 seconds after a seek:

| | To a loaded part | To a part that is not loaded |
| --- | --- | --- |
| Edge, own track | 0, 0.9 | 3.9, 5.8, 7.9, 8 |
| Edge, inside the video track | 0, 0 | 3.4, 2, 1.6, 1.6 |
| Firefox, own track | 7.1, 6.9 | 8, 8, 6, 7.9 |

## Picture quality

Screenshots in Edge at 1920 x 1080 against the 4K version of the film. The averages are of the five pictures, out of
eight, in which the enhancement was on. The other three were 6 seconds after the start and still without it.

| | Bit rate in the manifest | PSNR | SSIM | Fine detail (4K is 1) |
| --- | --- | --- | --- | --- |
| Base layer | 2.5 Mbit/s | 34.7 dB | 0.963 | 0.58 |
| Enhanced | 4.4 Mbit/s | 34.4 dB | 0.948 | 2.19 |
| Plain 576p | 3.1 Mbit/s | 39.9 dB | 0.973 | 0.50 |
| Plain 720p | 5.0 Mbit/s | 42.1 dB | 0.983 | 0.58 |
| Plain 1080p | 9.9 Mbit/s | 47.4 dB | 0.993 | 0.95 |

Side by side, the enhanced picture is clearly sharper than the base layer. It has twice the fine detail of the original,
so a part of it is added sharpness or noise. That can look better, but these measures do not count it.

Compare the first two rows with each other, and the last three with each other. The plain versions come from the same
encoding as the 4K version, and V-Nova made its own copy of the film, so the two groups are not on the same scale.
Nobody rated the pictures, and VMAF was not available.

## When something is missing

| | Edge | Firefox |
| --- | --- | --- |
| Script of the decoder | Base layer plays | Base layer plays |
| WASM file | **Nothing plays** | **Nothing plays** |
| WebGL | Base layer plays | Base layer plays |
| `mp4box` from the CDN | Plays without the enhancement | Not tested. Playwright cannot block it. |

LightBird itself played both kinds of stream from the base layer in both browsers. It asked for no file of the decoder
and for no part of the enhancement track.

HEVC with LCEVC plays enhanced in Edge. Firefox does not play that sample.

## Test patterns in the samples

V-Nova's sample with the enhancement inside the video track shows moving squares with stripes and checks. They look like
a broken picture, but are part of the clip: every version of the decoder draws them in the same place, and V-Nova's
debug version of the other clip has them too. The cost and the quality were measured with the clip without them.

## Run it again

```sh
npm pack lcevc_dec.js@1.3.0 && tar -xzf lcevc_dec.js-1.3.0.tgz   # in a folder outside the repository
pnpm turbo build --filter=@lightbird/player...
node tests/lcevc/evaluate.cjs --decoder /path/to/package --cache /path/to/cache --only playback --out results.json
```

- `--only` takes `playback`, `quality`, `seeking`, `failures`, `lightbird` and `patterns`. Each needs one to two minutes,
  and more the first time, while the parts of the streams load into the cache. Run `playback`, `quality` and `seeking`
  with nothing else on the computer.
- `--browser firefox` changes the browser, and `--stream` the sample: `dual`, `embedded`, `dualPatterns` or `hevc`.
- `playback` reads the CPU and graphics time of Windows, so it runs only there.

The samples are those of the [Shaka Player demo](https://github.com/shaka-project/shaka-player/blob/v5.4.0/demo/common/assets.js),
and the plain versions are Akamai's test stream. All of them show Big Buck Bunny, except for the HEVC sample. They stay
on their servers, because V-Nova states no license to pass its samples on. The [raw results](results/2027-01-02.json)
have every number.

This is not part of CI, because nothing that LightBird ships depends on it.

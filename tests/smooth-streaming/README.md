# Smooth Streaming evaluation

Should LightBird play Microsoft Smooth Streaming ([issue 140](https://github.com/punyamsingh/lightbird/issues/140))?
Measured on 2027-01-02. **The answer is no.** LightBird recognizes these streams and asks for the HLS or DASH address.

## Why not

- **Cost.** It needs a second streaming engine. dash.js with its MSS plugin is 277 KB gzip (256 KB without DRM and
  reporting). That is more than the 201 KB of Shaka Player for all of DASH, and Shaka stays. The package has 132 MB,
  which every project that installs `@lightbird/core` would download.
- **Request policies.** dash.js sends added headers on to wherever a server redirects. LightBird promises not to.
- **Silent failures.** VC-1, HEVC and codec names in lower case do not play, and dash.js reports no error for them.
- **No known need.** Nobody has asked LightBird for it, and no target stream is known. Silverlight, the original
  player, [ended in October 2021](https://learn.microsoft.com/lifecycle/products/silverlight-5). Azure Media Services
  [closed in June 2024](https://learn.microsoft.com/en-us/previous-versions/azure/media-services/latest/azure-media-services-retirement).
  Shaka Player removed its parser in 5.0 because it was
  [no longer used](https://github.com/shaka-project/shaka-player/issues/9321).
- **HLS and DASH do more here.** They already have LightBird's live window, recovery, request policies and renewed
  addresses. Servers for Smooth Streaming usually offer the same video in those formats. The
  [core README](../../packages/lightbird/README.md#smooth-streaming) lists the addresses.

Look at it again when somebody has streams that exist as Smooth Streaming only.

## Engines

| Engine | Smooth Streaming |
| --- | --- |
| dash.js 5.3.0 with `dashjs/mss` | Yes. Tested here. |
| Shaka Player 5.4.0, used for DASH | No. Versions 4.x have it, for recordings only. |
| hls.js, browsers | No. |

## Results

dash.js 5.3.0 on Windows 11, in Edge 159 and Firefox 153. Safari and phones were not tested. The
[raw results](results/2027-01-02.json) have every number.

| Stream | Edge | Firefox |
| --- | --- | --- |
| Recording, H.264 and AAC (`H264` or `AVC1`) | Plays | Plays |
| - Seeking in it | Within 0.02 s of the target | On the target |
| - Two qualities, two audio languages, TTML subtitles | All switch | All switch |
| Recorded part of a live stream that starts at 100 s | Plays | Plays |
| Live, with a window of 20 s | Plays 12 to 14 s behind the server | Plays 10 to 14 s behind |
| - Seeking back, then to the live edge | Works, and ends about 4 s further behind | The same |
| Live, times counted from 1970 | Plays | Plays |
| Live, without a window | Plays. The window that dash.js reports grows. | The same |
| Live, server away for 8 s | Stops for good | Stops for good |
| - The same with 20 retries | Goes on (5 of 5 runs) | Goes on in 3 of 5 runs |
| Codec names in lower case | Nothing plays, no error | The same |
| No `CodecPrivateData` | "Parsing failed" | The same |
| HEVC (`HVC1`) | Sound without picture, no error | The same |
| VC-1 and WMA (`WVC1`, `WMAP`) | Nothing plays, no error | The same |
| A `Protection` header | DRM error. Real protected content was not tested. | Decoder error |
| Added header and a redirect to another origin | The header goes along | The same |

The time behind the live edge includes up to 6 seconds of the test server: its fragments have two seconds, and it
serves one only when the next two exist.

The HEVC and VC-1 streams have only the names of those codecs. They show what dash.js makes of such a manifest.

## Run it again

```sh
npm pack dashjs@5.3.0 && tar -xzf dashjs-5.3.0.tgz   # in a folder outside the repository
node tests/smooth-streaming/evaluate.cjs --dashjs /path/to/package --out results.json
```

It takes about a minute and needs Edge and Playwright's Firefox (`pnpm exec playwright install firefox`). `--browsers`
and `--only` choose other browsers and single cases. Playwright's own Chromium has no H.264.

`streams.cjs` serves the streams. Its recordings in `fixtures` are test pictures and a tone that
`make-fixtures.cjs` makes with FFmpeg, without anybody's material, so they can be redistributed under the license of
this repository. Their fragments come from FFmpeg's muxer for Smooth Streaming. The manifests, the subtitles and the
live streams are made in `streams.cjs`.

This is not part of CI, because nothing that LightBird ships depends on it. The recognition and its error are covered
by unit tests and by `pnpm test:dash`.

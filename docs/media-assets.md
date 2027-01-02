# Media engine files

LightBird plays MP4 and WebM with the browser alone. Other files can need the media engine, or FFmpeg.wasm, and both are downloaded from the app's own asset folder at that moment. This page records what they weigh, what each covers, how to serve them and under which licenses.

Every release of `@lightbird/core` has the exact numbers for itself in `dist/assets.json`: raw, gzip and Brotli sizes of the core entry and both workers, and the whole manifest of the engine with its formats, compiler, FFmpeg commit, checksums and licenses. The build writes it.

## Sizes

Bytes, measured on 2027-01-02.

| Files | Raw | gzip | Brotli | Downloaded for |
| --- | --- | --- | --- | --- |
| Core entry with its static imports | 65,969 | 21,231 | 19,016 | every page with a player |
| Media engine worker | 75,248 | 20,483 | 18,136 | tracks inside a file, sound the browser cannot decode, AVI, WMV, FLV, MPG and transport stream files, and MKV files it does not read |
| `engine.mjs`, `engine.wasm` | 3,465,323 | 1,445,536 | 1,136,654 | the same |
| `wmv.mjs`, `wmv.wasm` | 1,341,480 | 471,771 | 360,819 | Windows Media video and sound, and VC-1, in addition to the engine |
| FFmpeg worker | 9,301 | 3,043 | 2,656 | see [Coverage](#coverage) |
| `ffmpeg-core.js`, `ffmpeg-core.wasm` 0.12.10 | 32,344,478 | 10,287,500 | 7,306,749 | the same |

Before the media engine, every MKV needed the last row, even one that the browser plays. Such a file now needs the engine instead, which is 89% smaller raw and 85% smaller with Brotli. `scripts/check-consumer-playback.cjs` opens one MKV both ways, and both list the same tracks. Only the engine plays its Dolby sound.

[Budgets in CI](performance-gates.md#deferred-payload-budgets) hold these sizes for the site.

## Coverage

| | Media engine | FFmpeg.wasm |
| --- | --- | --- |
| Tracks, languages, chapters | yes, reading only the parts it needs | yes, when the engine is not served |
| Text and ASS subtitles | yes | as plain text |
| Picture subtitles of Blu-ray (PGS), DVD (VobSub) and television (DVB) | yes | listed, not shown |
| AC-3, E-AC-3, DTS and TrueHD sound in a file whose picture plays | yes | only after choosing a track, by converting the file |
| An MKV that the browser does not read, with a picture that it can decode: H.264, HEVC, AV1 or VP9 | yes, piece by piece while it plays | converts the whole file to MP4 first, without changing the video codec. Used when the piecewise route cannot start |
| Another audio track, when the browser plays the MKV itself and decodes at least one of them | yes, by playing the file piece by piece from then on | converts the file |
| Another audio track, when the MKV plays piece by piece | yes | not needed |
| H.264 video in AVI, FLV and MPEG transport streams (`.ts`, `.mts`, `.m2ts`) | yes, piece by piece while it plays | converts the whole file to MP4 first. Used when the piecewise route cannot start |
| DivX and Xvid video (MPEG-4 Part 2, and Microsoft MPEG-4 versions 1 to 3), MPEG-1 and MPEG-2 video, in MKV, AVI, `.mpg`, `.vob` and the files above | yes, decoded while it plays | no |
| Windows Media Video 7, 8 and 9 and VC-1 video, and Windows Media Audio, in WMV, ASF, MKV and M2TS | yes, decoded while it plays, with the two `wmv` files | no |
| HEVC video in transport streams | no | converts the whole file to MP4 first, where the browser says that it can decode HEVC |
| Other video codecs that the browser cannot decode: HEVC, AV1 or VP9 where it has no decoder, Sorenson Spark, Motion JPEG | no. Except for the first three, the error names the codec | no |

The formats of the engine are listed in [manifest.json](../wasm/dist/manifest.json). Other containers are the work in #163.

### What plays where

Measured on 2 January 2027 on Windows 11 with one short local file of each kind: the Play button was pressed, and the frames and the sound were counted. Chromium stands for a build without Dolby and HEVC decoders. Safari and phones were not tested.

| File | Chromium | Edge | Firefox |
| --- | --- | --- | --- |
| MP4 and MOV with H.264 and AAC, WebM with VP8 and Vorbis | browser | browser | browser |
| MKV with H.264 and AAC or AC-3 | plays | plays | plays |
| TS with H.264 and AAC or MP2 | in pieces | in pieces | in pieces |
| M2TS with H.264 and AC-3 | in pieces | in pieces | in pieces |
| FLV with H.264 and AAC | in pieces | in pieces | in pieces |
| AVI with H.264 and MP3 | in pieces | in pieces | in pieces |
| AVI with Xvid and MP3 | decoded here | decoded here | decoded here |
| MPG with MPEG-1 or MPEG-2 and MP2, MPEG-2 in VOB, TS, MKV and AVI | decoded here | decoded here | decoded here |
| MKV with HEVC and AAC | error | plays | error after converting |
| TS with HEVC and AAC | error | after converting | error after converting |
| WMV with Windows Media Video 7, 8 or 9 or VC-1, and Windows Media Audio | decoded here | decoded here | decoded here |
| MKV and M2TS with VC-1 | decoded here | decoded here | decoded here |
| MKV with H.264 and Windows Media Audio | in pieces | not tested | in pieces |
| FLV with Sorenson Spark, AVI with Motion JPEG | error names the codec | error names the codec | error names the codec |
| MOV with Motion JPEG | sound only | sound only | error |

"Browser" means that the browser plays the file itself. "In pieces" is the original video from the engine without a conversion, and "decoded here" is video that the engine decodes. MKV files play in one of the first two ways, depending on the browser.

### Picture subtitles

Blu-ray, DVD and television store subtitles as pictures. The engine reads them from MKV, M2TS, TS, VOB and MPG files, and the player draws them over the video at the size and place that the file gives.

- **Their timing can change, and their look cannot.** They have no text, so a screen reader cannot read them. Choose a text track where the file has one.
- **Black bars:** Blu-ray subtitles often lie on them. Where they were cut off the video, the subtitles go on the bars of the player, or else move inside the picture.
- **DVD subtitles in a `.vob` or `.mpg`** do not have their colours in the file, so those are a guess. In an MKV they are right.
- **After a seek**, a subtitle that began more than 10 seconds earlier shows again with the next one. This is the same for text.
- **Not shown** in picture-in-picture and in saved frames, and not while FFmpeg.wasm converts the file. Subtitle files of their own (`.sup`, or `.idx` with `.sub`) and pictures inside an MP4 are not read.

### An MKV that the browser does not read

LightBird asks the browser to play the file first. When it refuses, or shows no picture within a second after the engine has opened the file, the engine puts the original video and audio in small pieces of MP4, and Media Source Extensions play them. Nothing is encoded again. About 30 seconds are kept ahead and 10 behind, so memory does not grow with the length of the file, and the first frame does not wait for the rest of it. A seek outside that range reads on from the new position.

- **Sound** goes to the browser when it accepts the codec in MP4: AAC, MP3, FLAC or Opus, depending on the browser. The engine decodes the others. It also takes over when the sound starts late, has a gap of more than half a second or ends well before the picture, where the browser would stop.
- **The whole file is converted instead** when the browser has no Media Source Extensions, refuses the codec, or shows no picture, and when the engine is not served. That needs the FFmpeg.wasm files and memory for the whole file.
- **Colours stay the same piece by piece.** LightBird passes on the colours that the file states. For H.264 and HEVC that states none, it passes on what Chromium takes such a file for: BT.601 below 720 lines, and BT.709 from there on.
- **Nothing is converted or downloaded in full** when the browser says that it has no decoder for HEVC, AV1 or VP9 video. Converting does not change the video codec, so the error `video_codec` comes at once.
- **Files on a server** are read the same way. See below.
- **Not passed on:** HDR metadata of the container (#162).
- `getPlaybackPath().engine` is `incremental` for this route and `ffmpeg-remux` for a converted file.

### AVI, FLV and transport streams

No browser reads these files, so the engine takes them apart and gives the video element the original video in pieces, as above. Nothing is encoded again. Files on a server are read in parts in the same way.

- **Form:** transport streams and AVI files hold H.264 and AAC in another form than MP4. LightBird rewrites the packaging of each frame in the worker, and leaves the video data as it is.
- **Time:** a recording can begin at any time of day. LightBird counts from its start. AVI files only number their frames, so LightBird reads from the video itself in which order to show them.
- **Seeking in a transport stream or MPG file:** these files do not list their key frames. LightBird goes back 2, 10 and then 30 seconds until it finds one, and reads a megabyte or more for that on a server. FLV files without a list of key frames are read up to the chosen time at the first seek.
- **Limits:** a transport stream with several programmes plays the first. Where a recording jumps back in time, as after joining two of them, playback is not reliable. A live channel without an end is refused with `unsupported`: use its HLS or DASH address.
- **MPG and VOB** files take the same route, and their video is decoded as below. Encrypted ones do not play. This was tested with files that FFmpeg made, not with a real DVD.
- **WMV and ASF** files take the same route. See [Windows Media](#windows-media).

### DivX, Xvid, MPEG-1 and MPEG-2 video

Browsers have no decoder for this video, so the engine decodes it in its worker. It starts by itself, once the browser has refused the file. There is no option to set, and a file that the browser plays never gets there.

The decoded pictures go to the video element as H.264 that is not compressed, in the same small pieces as above. H.264 allows plain samples, and every browser with H.264 reads them. So the picture stays in the video element: timing, seeking, zoom, picture-in-picture, saving a frame and seek previews need nothing special, and the colours are not changed by a second encoder. The engine decodes the sound as well, and plays it in step with the picture.

- **Memory:** pictures that are not compressed are large, 1.4 MB each at 1280×720. Up to 64 MB are kept ahead of the current time, and one second behind it: about four seconds ahead at 720×576 and two at 1280×720. A browser that takes less gets less.
- **Seeking:** decoding starts at the key frame before the chosen time, which in these files can lie ten seconds back. At 1280×720 that took up to a second in Chromium and Edge on a laptop, and three to five in Firefox, which runs the engine more slowly.
- **Slow devices:** playback waits for pictures that are late, and the viewer gets the `decoder_slow` warning. For a file on a server it is `network_slow`, because the player cannot tell the two apart. No frames are left out to keep up.
- **Limits:** pictures with 8 bits and 4:2:0 colour, which is all that DivX and Xvid make. MPEG-2 for studios can have 4:2:2, which does not play. The size cannot change within a file. Interlaced video, which is common in MPEG-2, is shown as it is: moving edges look like combs.
- **Why it was used:** `getPlaybackPath().softwareVideo` has the codec and the reason, and is not set for other files. `engine` is `incremental`.
- **AVI files** take the same route as MKV, also from a server. They need Media Source Extensions.
- **License:** the decoders are part of the same FFmpeg build, under the same LGPL. Patent rules for video codecs differ between countries. Check them for where you distribute the files.

### Windows Media

Video in Windows Media Video 7, 8 and 9 and VC-1, and sound in Windows Media Audio 1, 2 and Pro, need decoders that are too large to give to everyone. They are an add-on of the engine: `wmv.mjs` and `wmv.wasm`. The player downloads these two files when a video needs them, and never for other files. All that is said above about DivX also holds here.

- **Serve both files** next to the engine. If they are missing, the error `worker_asset` names the file. If only the sound needs them, the picture plays and the message is on the console.
- **Older engine files** that an app still serves have no add-on. The player then names the codec in an error, as before.
- **Limits:** files with copy protection (DRM) do not play, and neither does sound in Windows Media Audio Lossless or Voice. Interlaced video is shown as it is.
- **Firefox** never starts an MKV that has Windows Media Audio in any track. The player gets around that, except when the file also has a track that Firefox plays itself, such as AAC.
- **Files without display times** can show a picture one frame late. This is rare, and was not tested in a browser.

### An MKV on a server

The first request asks for 512 KiB. When the server answers with that part of the file, LightBird reads the rest in parts of up to 4 MiB as playback needs them, always with the media engine, also in browsers that read MKV themselves. MP4, WebM and other formats stay with the video element.

- **What the server needs:** support for `Range` requests. On another origin also CORS, with `Access-Control-Expose-Headers: Content-Range`, because browsers hide that header otherwise. Older browsers also ask whether `Range` is allowed, with a preflight request. `HEAD` is not used.
- **The file is downloaded in full instead** when the server ignores `Range`, hides or omits `Content-Range`, or refuses the header, and when the file cannot play piece by piece. A file of up to 512 KiB has arrived in full with the first answer.
- **Reading:** parts that were read are kept, up to 64 MiB, so a seek back to them asks for nothing. One part is read ahead. A seek or another video stops requests that are not needed any more.
- **Problems:** a request that fails, or brings nothing for 15 seconds, is made again up to five times, with growing pauses. Playback ends with `unavailable` after that, and at once when the server has another file than at the start, by its size, `Last-Modified` or `ETag`.
- **Headers, cookies and expired addresses:** every request follows the request policy, and `renewSource` is asked for a new address while the video plays.

## Serving

Copy `node_modules/@lightbird/core/dist/engine` and the two files of `@ffmpeg/core` to one folder. The default is `/ffmpeg`. Set another one before a video is opened:

```ts
import { configureLightBird } from '@lightbird/core'

configureLightBird({ assetBase: '/player-files/3.18.0' })
```

Both workers use it, also through the React components. The custom element has `asset-base` for it, and its [standalone files](../packages/web-component/README.md#standalone-files) bring the engine along. It can be a URL of another origin that allows the page with CORS.

- **Caching.** Give the folder a new name with each update, such as the version of the package, and serve it with `Cache-Control: public, max-age=31536000, immutable`. The site names its folder after the content of both manifests (`apps/web/scripts/asset-version.js`). Without a version in the path, let browsers revalidate.
- **Isolation.** Both builds use a single thread. They need neither `SharedArrayBuffer` nor the COOP and COEP headers. CI plays an MKV on a page without them.
- **Errors.** A `worker_asset` error has `detail.asset` with the file and the problem: `missing`, also when the server answers with an HTML page, or `mismatched`. When only the engine is affected, playback goes on with FFmpeg.wasm and the message goes to the console.
- **What counts as mismatched.** `engine.mjs` and `engine.wasm` have to match the checksums in the `manifest.json` next to them, and its `interface` has to be the one this version of the package was written for. Checksums need HTTPS or localhost. FFmpeg core files are mismatched when they do not start together, or when the `umd` build is served where the `esm` build is needed.

## Licenses

| Part | License | Source |
| --- | --- | --- |
| FFmpeg in `engine.wasm` | LGPL-2.1-or-later | the commit in `wasm/versions.env`, built by `wasm/build.sh` |
| Emscripten runtime, musl, compiler-rt, zlib in the same file | MIT or NCSA, MIT, Apache-2.0 with LLVM exception, Zlib | the compiler image in `wasm/versions.env` |
| `@ffmpeg/core` 0.12.10 | GPL-2.0-or-later | [ffmpeg.wasm v0.12.10](https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v0.12.10), its `Dockerfile` |

The license texts for the first two rows are in `dist/engine`. Serve them with the files. The engine can be replaced by a modified build: serve it with its own `manifest.json`.

`@ffmpeg/core` is a separate program that LightBird does not contain: it is an optional dependency, and the app copies it. An app that serves it, as lightbird.app does, distributes it under the GPL. Its build has FFmpeg n5.1.4 with x264, x265 3.4, libvpx 1.13.1, LAME, Ogg 1.3.4, Theora 1.1.1, Opus 1.3.1, Vorbis 1.3.3, zlib 1.2.11, libwebp 1.3.2, FreeType 2.10.4, FriBidi 1.0.9, HarfBuzz 5.2.0, libass 0.15.0 and zimg 3.0.5. x264 and LAME are taken from branches there, not from a fixed version. An app that never needs the "converts" rows above can leave these files out.

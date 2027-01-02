# Plan 15 — Format Add-ons for the Media Engine

**Status:** planned on 2027-01-02, trial done. Step 1, picture subtitles, and step 2, the add-on `wmv`, are **done**. HEVC is not started.

Related: #124, #145, #146, #152, #153, #162, #163, #167.

## The idea

Today one file, `engine.wasm` (1,425 KB gzip), holds every reader and every decoder. Each new format makes it bigger for
everyone who needs the engine. So from now on:

- **The engine stays as it is.** It reads all files and keeps all decoders that it has.
- **A new large decoder becomes an add-on:** a file of its own, which is downloaded only when somebody opens a video
  that needs it.
- **Small additions still go into the engine.**

| Gap | Where it goes | Cost for everyone | Cost for those who need it |
| --- | --- | --- | --- |
| Picture subtitles (Blu-ray, DVD, TV) | engine | 13 KB | nothing more |
| WMV 7 to 9, VC-1 and WMA sound | add-on `wmv` | about nothing | 467 KB |
| HEVC where the browser has no decoder | add-on `hevc` | about nothing | 342 KB |

Sizes are gzip, and KB is 1,000 bytes. All are measured.

### The rule for later formats

Measure a new decoder inside the engine first.

- **Up to 30 KB:** into the engine.
- **More:** into an add-on. Put it in an existing one if the same files need it or it shares most of its code.
- **No small add-ons.** Each repeats about 250 KB of FFmpeg's shared code. Picture subtitles show it: 13 KB in the engine,
  but 261 KB as an add-on.

Sorenson Spark, Motion JPEG, VP6 and DV are the next candidates. They are not measured.

## What was measured

Branch `measure/engine-addons`, [run 1](https://github.com/punyamsingh/lightbird/actions/runs/53327052770) and
[run 2](https://github.com/punyamsingh/lightbird/actions/runs/53327661798), in Node on GitHub's machines. The reference is one
engine with all decoders in it. Test files: FFmpeg's public samples (WMV 9, VC-1, WMA Pro, PGS, DVD, DVB), and files made for it.

| Build | gzip KB | Brotli KB |
| --- | --- | --- |
| Engine, with the one new function that add-ons need | 1,425 | 1,121 |
| The same with picture subtitles and their two parsers | 1,438 | 1,129 |
| Everything in one file | 1,711 | 1,324 |
| Add-on `wmv` | 467 | 357 |
| `wmv` without its sound | 333 | 257 |
| Add-on `hevc` | 335 | 256 |
| Add-on `hevc` with FFmpeg's own WebAssembly code | 342 | 259 |

**The add-ons decode the same.** All 29 streams that open gave exactly the same pictures, samples or subtitle screens as the
reference. One more file, WMV 9 in an AVI, opens in neither.

**Times can differ where a file has none.** Without the decoder, the reader knows less about the order of pictures.

- It matters only for packets without a display time (`pts`). One of the four real WMV files has no such times at all, and 2 of its
  315 pictures got another time. Raw VC-1 streams that were packed into MKV for the test differ more.
- The decoder needs the decode time (`dts`) too. With `pts` alone, 158 of those 315 pictures got another time, and most of them one that goes back.

**HEVC is fast enough for Full HD, and not for 4K.** Pictures per second on one core of a server processor (EPYC 9V74), best of three:

| Video | Plain | With FFmpeg's WebAssembly code |
| --- | --- | --- |
| 1280×720, 8 bits | 112 | 157 |
| 1920×1080, 8 bits | 42 | 67 |
| 1920×1080, 10 bits | 39 | 47 |
| 3840×2160, 10 bits | 10 | 11 |

- `-O3` in place of `-Os` changed little, so stay with `-Os`.
- Memory of the add-on: 37 to 66 MB at 1080p, 243 MB at 4K.
- This is decoding alone. Showing the pictures in a browser, and a normal laptop, were **not** tested.

## How an add-on works

### Files

`dist/engine` gets `wmv.mjs`, `wmv.wasm`, `hevc.mjs` and `hevc.wasm` next to the engine. `manifest.json` gets:

```json
"addons": [
  { "name": "wmv", "files": ["wmv.mjs", "wmv.wasm"], "codecs": ["wmv1", "wmv2", "wmv3", "vc1", "wmav1", "wmav2", "wmapro"] }
]
```

The build writes the codec list from the finished add-on, so that nobody keeps it by hand. Checksums go into `files`, as for the engine.

### From the engine to the add-on

An add-on is a WebAssembly module with memory of its own. It has only decoders: no readers and no Asyncify, as it never waits for a file.

1. The engine reads the file and its packets, as today.
2. A new function, `lb_params(engine, stream)`, returns what the decoder has to know about the stream.
3. The add-on takes that in `lb_source(bytes)`. From there on it has the same `lb_video_*` and `lb_audio_*` functions as the engine.
4. Each packet is copied once into the add-on, with both of its times. Today it is copied once as well, inside the engine.

`lb_params` returns an FFmpeg struct as it is in memory. That is safe only between files of one build, which the checksums ensure.
Pages on plain HTTP cannot check them, so the block also starts with its size and FFmpeg's version, and the add-on refuses others.

### In the player

| Place | Change |
| --- | --- |
| `engine-module.ts` | read `addons` from the manifest. Load an add-on like the engine: checksums, one more try past the cache, script from a blob |
| `media-info.ts` | `decodable` and `decoded` are also set when an add-on has the codec |
| `demuxer.ts` | gives a stream its decoder: the engine itself, or the add-on with its source. It keeps the instance for the next seek |
| `read-pictures.ts`, `read-audio.ts` | use that module in place of `demuxer.module` |
| `engine-host.ts` | starts the download right after opening, when the picture can only be decoded by an add-on. Otherwise at the first read |
| `undecodable.ts` | keeps the names for the error message, for when there is no add-on |
| `playback-error.ts` | `PlaybackAsset.file` gets the new names |

The browser still goes first. Nothing changes for files that play today, and they never ask for an add-on.

### When something is missing

| Served files | Result |
| --- | --- |
| Old engine folder, new package | no `addons` in the manifest: the same error as today, which names the codec |
| New folder, old package | the package ignores the add-ons |
| Only the engine files were copied | `worker_asset` error that names the missing file |
| Add-on of another build | fetched once more, then `worker_asset`, `mismatched` |

A failed download is not remembered, so that a retry can work. `ENGINE_INTERFACE` stays 1, as no function changes. None of this
needs a major version.

### Build, tests and limits

- `build.sh` runs `configure` once for each output, as that fixes the list of decoders. They can run side by side in Actions.
- The same FFmpeg commit, still LGPL: no `--enable-gpl`, no nonfree. The license check runs for each output.
- `engine.test.mjs`: every add-on codec from a small real file, compared with known checksums of its pictures and samples.
- Jest: each row of the table above, a retry, `decodable` with and without an add-on.
- `check-deferred-payloads.cjs` gets a limit for each file. The one of the engine stays the strictest.
- `check-consumer-playback.cjs`: an MKV asks for no add-on, and a WMV for exactly one.
- Also name the files in `package-files.test.ts`, `check-release-files.cjs`, `docs/media-assets.md` and `wasm/README.md`.
- **Price:** the npm packages `@lightbird/core` and `@lightbird/player` each grow by 1.3 MB for `wmv` and 1.1 MB for `hevc`, unpacked.

## The gaps

### 1. Picture subtitles (#167) — DONE

Built on 2027-01-02 as planned here, for 13 KB gzip. See "Picture subtitles" in `memory-bank/project-overview.md`. Different from the plan:

- **After a seek** it goes back 10 seconds, as for text, and not in steps. Going back further would read hundreds of megabytes of a Blu-ray from a
  server. A screen that began earlier is missing until the next one.
- **A screen that stays** is sent in parts of about 5 seconds, so that it shows before its end is read.
- Pictures inside an MP4 stay out. They are rare.

In the engine, so it does not wait for the add-ons. It helps files that play already, and the tracks are in the menu today.

**Engine:** decoders `pgssub`, `dvdsub` and `dvbsub`, and the parsers `dvdsub` and `dvbsub`. Without the parsers, no DVB packet decoded.
New functions `lb_subtitle_*` return a screen: its time, the size that it was made for, and a few pictures with position and 256 colours.

**Player**

- `read-subtitles.ts` returns screens as well as cues. `SubtitleFeed` keeps its window of 60 seconds ahead, and drops old pictures. Set a limit in bytes.
- A new class next to `StyledSubtitles` draws on the same canvas. It uses `pictureIn`, so black bars, resizing and fullscreen are solved.
- The tracks become selectable in React and in the web component. `text: false` stays, and now means "has no text to read or style".

**What to watch for**

- **Blu-ray screens have no end.** Each lasts until the next one, which is often empty. So a screen is sent on once the next one is read.
- **After a seek**, the screen of that moment can begin long before it. Go back in steps, as for the sound.
- **DVD subtitles from a `.vob` have no size and no colours.** Use the size of the video. FFmpeg then guesses the colours, which can be wrong. In MKV both are there.
- **Nobody can read them out.** Say so in the accessibility notes, and prefer a text track when a file has both.
- Picture-in-picture does not show them, and neither does a saved frame. Styled subtitles have the same limit.
- Subtitle files next to the video (`.sup`, `.idx` with `.sub`) are not part of this.

**Done when** PGS in MKV and M2TS, DVD in MKV and VOB, and DVB in TS show the right picture at the right time, also after seeks and a change of track.

### 2. WMV — DONE

Built on 2027-01-02 as planned here: 472 KB gzip for the two files, and under 1 KB more in the engine. See "Windows Media" in `memory-bank/project-overview.md`.
Different from the plan, or found on the way:

- **WMA times run ahead.** A packet begins with the rest of a frame from the one before, so its time is 43 to 62 ms too early for that frame.
  `read-audio.ts` goes on counting samples and only trusts a time that is more than 0.1 s off.
- **WMA in an MKV** kept Firefox from starting the file at all. The player now gives the element the picture alone, in pieces.
- **Test files** of WMV 9, VC-1 and WMA Pro come from the encoder of Windows (`tests/media-fixtures/windows`), as FFmpeg cannot make them.
- **Not tested:** files without display times, such as `buggyDMOdecoding.wmv`, in a browser.

The first add-on, as it is the smaller risk: the decoder is fast, and the way to show the pictures exists.

- **One add-on for picture and sound.** Without the sound it is 135 KB smaller, but WMV files nearly always have WMA sound. WMA in the engine would cost
  everyone 38 KB, which is over the limit.
- **Files:** `.wmv` and `.asf`. The engine reads them today. VC-1 from Blu-ray in MKV and M2TS comes with it.
- **Pictures** go the way of DivX, as H.264 that is not compressed.
- **Times:** send `dts` as well, and sort out times that go back. Test with the file that has none (`buggyDMOdecoding.wmv`).
- **Limits:** no copy-protected files (DRM), no WMA Lossless or Voice. Interlaced video shows combs, as MPEG-2 does.

**Done when** WMV 7, 8 and 9 and VC-1 play and seek in Chromium, Edge and Firefox, from disk and from a server.

### 3. HEVC without a browser decoder

**Who needs it:** browsers are reported to play HEVC mostly through the decoder of the graphics chip. On our test PC it plays in Edge, but not in Firefox or
in a Chromium build without HEVC (`docs/media-assets.md`). Chrome itself was not tested. Computers without such a chip are often old and slow, and those are helped least.

**Two open questions, so a browser trial comes first.** It needs no release.

1. **Can the pictures be shown?** Uncompressed pictures at 1920×1080 take 3.1 MB each, 75 MB a second. Our limit of 64 MB is less than one second ahead.
   Try that first. If it stutters, let the browser compress them again with its own H.264 encoder (WebCodecs), where it has one.
2. **Is a normal laptop fast enough?** Play 1080p with 8 and 10 bits for some minutes, in Chromium and Firefox. Count dropped pictures.

**Go on if** 1080p at 24 to 30 pictures a second plays without stops on the laptop. If only 720p does, decide again whether it is worth it.

**If it is a yes**

- Build it with FFmpeg's own WebAssembly code (`--arch=wasm --enable-simd128`). At 1080p it is 1.2 to 1.6 times as fast, for 6 KB.
- The browser's decoder always goes first. So a stream needs both forms, `mp4` and `decoded`, and `EmbeddedMedia` picks the second only when the first is refused.
- 10 bits become 8. **HDR** then looks grey and needs its colours converted (#162). Decide in the trial whether the first version does that or refuses HDR.
- **4K is refused** with a clear message, because 11 pictures a second are not playback. Several threads could help, but only on pages that are
  cross-origin isolated, and that is not measured.
- **Patents:** LGPL covers the code, not HEVC patents. Several groups sell licenses for them. Decide before it goes to npm. It can also be left out of the
  package and offered as a separate download.

## Order of work

Each step is a pull request of its own and leaves the player working. All of them change `wasm/dist`, so merge one at a time.

| | Step | Title | Waits for |
| --- | --- | --- | --- |
| 1 | Picture subtitles | `feat: show blu-ray, dvd and tv subtitles` | nothing |
| 2 | Add-on loader and `wmv` | `feat: play wmv and vc-1 video` | nothing. After 1 because of `wasm/dist` |
| 3 | HEVC trial in browsers | not merged | 2, for the loader |
| 4 | Add-on `hevc` | `feat: play hevc without a browser decoder` | a yes in 3, and a decision on patents |

Loader and WMV are one step, so that no release ships a loader that nothing uses.

## Risks

| Risk | Answer |
| --- | --- |
| A WMV viewer downloads 1,892 KB, and not the 1,540 or so of one file | the price of the idea. The engine is often in the cache, and everyone else saves about 110 KB (worked out from the earlier trial) |
| Wrong times in files without display times | test with such files, and send both times |
| An app serves only some of the files | the error names the missing one |
| More memory: an engine and an add-on for each read | the `wmv` add-on starts at 4.3 MB and used up to 21 MB at 1080i |
| Interlaced and very old files | they play as they are. Nothing is promised beyond the formats listed |

## Why not a full split

An earlier trial ([run 53298525211](https://github.com/punyamsingh/lightbird/actions/runs/53298525211), branch `measure/engine-parts`) took **all** decoders
out of the engine. That engine was smaller, 781 KB, but:

- It misread AAC in transport streams and FLV, and read 4 to 5.6 MB in place of under 1 MB to open some of them.
- With the AAC decoder back in, it was 965 KB, and files with Dolby or DTS sound needed more in total than before.

Add-ons avoid both, because the decoders of today stay where they are. The same trial led to the slim engine (#269), which saved 165 KB. Two other ways
were looked at: FFmpeg's parts as linked libraries, which need all of FFmpeg's inner functions kept and shared, and several complete engines, where the
first download is a guess.

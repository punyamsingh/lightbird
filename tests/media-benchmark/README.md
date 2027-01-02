# Matched playback benchmark

The runner opens the hosted Lightbird React player from two production builds and the stock Movi custom element from the published npm package. It serves their pages, assets and URLs on a single isolated loopback origin and generates one shared media corpus. The workloads cover native MP4 and WebM, local and remote MKV, alternate audio, AC-3 sound, long-GOP seeking, paced HTTP, live HLS, 4K H.264 High, and 4K HEVC Main10.

## Run

Build the baseline and candidate in separate checkouts. In each checkout, use its pinned pnpm and frozen lockfile, build the packages, then build the web app. Serve the baseline on port 9015 and the candidate on port 9016.

```sh
pnpm install --frozen-lockfile
pnpm turbo build --filter=@lightbird/core --filter=@lightbird/player-react --filter=@lightbird/player
pnpm --filter web build
pnpm --filter web exec next start --hostname 127.0.0.1 -p 9015
```

To compare only the two Lightbird builds, leave out `--movi` and skip this download. Otherwise, in a scratch directory, download and extract the pinned Movi npm package. The runner serves the package's `dist/element.global.js`. Its npm source revision is `eaaa3088aba65454176a180ece2a2ef2af513fa3`. [Movi 0.4.1](https://www.npmjs.com/package/movi-player/v/0.4.1).

```sh
npm pack movi-player@0.4.1
tar -xf movi-player-0.4.1.tgz package/package.json package/dist/element.global.js package/dist/movi.wasm
```

From the candidate checkout, install Playwright Chromium and have FFmpeg and FFprobe on PATH. The benchmark-only 4K workload also needs FFmpeg's `libx265` encoder. Use `FFMPEG` and `FFPROBE` for alternate executable paths.

```sh
pnpm exec playwright install chromium
pnpm benchmark:media --baseline http://127.0.0.1:9015 --baseline-id BASE_SHA \
  --candidate http://127.0.0.1:9016 --candidate-id CANDIDATE_SHA \
  --movi /path/to/package --samples 3 --out out/media-benchmark
```

Use `--cases native-mp4,live-hls` for a smaller run, `--timeout-ms` to bound each playback wait, `--soak-ms` to change the steady window, and `--headed` for an interactive browser on the test device. The runner rotates build order between repetitions. It writes `results.json`, `samples.csv` and `summary.md` after each workload so completed trials survive an interruption.

`pnpm benchmark:compare` checks the results for first-frame, seek and dropped-frame regressions. It needs at least 8 samples per build. Its tolerances are in [performance gates](../../docs/performance-gates.md).

## Measurement contract

- The cold sample uses a fresh browser context. The warm sample opens a new page in the same context after clearing player preferences while preserving the HTTP cache. Both navigate before loading the source, and the fixture server uses `no-store` for media. Record both navigation-to-frame and load-to-frame times. Chromium resolves loopback names only in this run.
- Start and seek require a positive-dimension frame callback. For Movi's adaptive path the callback must also draw to the visible canvas. A seek requires frame time within 250 ms of the target. In the audio case, the runner restores Main before timing a switch to Alternate. The switch starts at the control event and ends at the first frame after the public selection acknowledges the alternate track. Seek and switch waits return an unavailable sample when they time out.
- The seek starts once the video moves, so it is not part of the startup.
- After everything is measured, the runner saves the player's own diagnostics through "Video information". The summary lists the engine, audio decoder, startup, stalls and seeks that each Lightbird build recorded. A build without diagnostics has no rows there, and the runner prints why.
- Before anything plays, the runner asks the browser about each workload with the code of this checkout, from FFmpeg's description of the file. "Estimates against playback" in the summary sets those answers against the cold trials of the candidate: whether the picture and the first sound track played, whether at most a fifth of the frames was dropped, and whether Chromium used a decoder in hardware. Decoder names come from Chromium's Media domain. They show no power use, so hardware only stands in for the browser's "power efficient". A question without an answer says why, and is never counted as agreement.
- CDP timestamps cut off request counts at the first frame, and the loopback origin counts body bytes written before the same time. The JSON reports all resource and media-only counts, as well as cache hits and external request attempts. Both players receive the same identity-encoded loopback responses. The paced case uses 4 KiB per 60 ms per request.
- The JSON records the OS, CPU, Chromium version, GPU backend, isolation state, fixture hashes and stream profiles, and the raw samples. It includes Chromium process CPU deltas, main-thread task time, long tasks and sampled page JS heap. Process deltas cover processes visible at the end of the sample.
- A frame gap over 250 ms in the steady window counts as a stall proxy. This includes an unfinished gap at the window boundary while playback is expected to continue. Drop ratios use each player's reported total and dropped frames. The raw data distinguishes timed-out playback, playback errors, and runs that presented a first frame but failed to sustain frames.
- Physical A/V drift requires synchronized audio-output and display capture. The headless report records media-clock lead over presented video timestamps as a separate diagnostic. Physical drift, direct WASM memory, and renderer RSS are unavailable in this run.
- Movi's stock decoder selection, configured automatic fallback (`sw="auto"`), and forced FFmpeg WASM mode are separate rows. The two configured lanes are exercised on the legacy MKV and the 4K HEVC case. The current Lightbird builds expose one decode configuration.
- Report sample count and spread alongside percentiles. Three repetitions can reveal incompatibility and instrumentation gaps. Larger repeated runs on the same device and configuration are needed to set a regression threshold. Claims about hardware decode, color, battery or mobile playback require measurements on the corresponding device.

[Estimates against playback](results/estimates.md) has the comparison that was recorded for Edge and Chromium.

The [recorded run](results/summary.md) uses the benchmark at `8859193`. Its stall counters cover gaps between presented frames. Later runs also measure unfinished stalls at the window boundary.

## Start on a plain page

`embed.cjs` measures how an MP4 starts on a page with one script and one element: with the standalone files of `@lightbird/player`, with the package behind a bundler, and with the full and the slim build of Movi. It reports raw and gzip sizes, script times, first frames and the requests before the first frame. It needs the built packages and Movi as above, here with all of `package/dist`, but no FFmpeg and no site.

```sh
tar -xf movi-player-0.4.1.tgz
node tests/media-benchmark/embed.cjs --movi /path/to/package --out out/media-benchmark
```

`--entries movi-slim-native,lightbird-script` measures only some, `--samples` sets the number of samples. Use the computer for nothing else meanwhile. The [recorded run](results/embed.md) has its conditions and limits at the top and the bottom.

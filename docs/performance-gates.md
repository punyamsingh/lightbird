# Playback performance gates

Checks that give the same answer on every run hold back pull requests. Timing on a shared runner does not repeat well enough for that, so a scheduled run compares it.

| Gate | Runs | Command |
| --- | --- | --- |
| Base entry size | Test workflow | `node scripts/check-core-bundle.js` |
| Deferred payload budgets | Test workflow | `pnpm test:payloads` |
| Playback in apps built with webpack, Vite and Next.js | Test workflow | `node scripts/check-consumer-builds.js` |
| Size and files of the standalone player | Test workflow, and before each publish | `node scripts/check-release-files.cjs` |
| An MP4 loads one file of the standalone player | Test workflow | `node scripts/check-embed.cjs` |
| Native playback requests | Test workflow | `pnpm test:native-requests` |
| First frame, seek and dropped frames | Playback timing workflow, Mondays or by hand | `pnpm benchmark:media`, then `pnpm benchmark:compare` |

## Deferred payload budgets

[check-deferred-payloads.cjs](../scripts/check-deferred-payloads.cjs) measures, raw and gzip, everything the built site downloads only when a source needs it. That is every dynamic `import()` in `packages/lightbird/src`, every bundled worker, all WASM, and the scripts in `apps/web/public`. It fails when an asset

- exceeds its budget. The message has the asset, its size, its budget and the file.
- is missing, or was merged into another chunk, which is what a static import does.
- has no budget. A new demuxer or decoder needs one.

The size of the base entry counts every file that loads at startup: `dist/index.js` and the chunks it imports statically.

Each budget is the size measured on 2026-12-31, or in the pull request that last raised it, plus about 5%, rounded up to a whole KiB. The FFmpeg WASM core is a pinned binary, so its budget is only the next whole MiB. Raise a budget in the pull request that needs it and explain why there. Lower it when an asset shrinks. [Media engine files](media-assets.md) compares the two engines.

```sh
pnpm --filter web build
pnpm test:payloads
```

## Native playback requests

[check-native-requests.cjs](../scripts/check-native-requests.cjs) plays the committed MP4 and WebM clips in Chromium, from a file and from a URL. Each is started, seeked and played to its end. The check fails if the page, at any time since it was opened, requested WASM, started a worker, requested an HLS or DASH manifest, or fetched any asset that has a payload budget. Two small ones are allowed. Once a video plays, the player loads "Playback warnings", which notices when the connection or the device cannot keep up. An MP4 that is opened from a file also loads "MP4 tracks", which looks in the file's header for subtitles, and for audio that the browser cannot decode.

It then opens an HLS URL, a DASH URL and an MKV file, which do need those assets. It fails if any of these goes unnoticed. A script that is part of the page's own bundle is not a separate request. The payload budgets notice when that happens to an asset that has one.

It needs the production server for the build in `apps/web/.next`:

```sh
pnpm --filter web exec next start -p 9002
pnpm test:native-requests
```

`LIGHTBIRD_TEST_URL` selects another address, and `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` another Chromium browser.

## Timing comparison

The [Playback timing](../.github/workflows/playback-timing.yml) workflow builds two commits on one runner, serves both, and alternates between them with the [matched benchmark](../tests/media-benchmark/README.md). The candidate is the branch it runs on. The baseline is the newest release commit that is more than a week old, or the one given when it is started by hand. It keeps the raw results, the comparison and the server logs as an artifact for 90 days.

[compare.cjs](../tests/media-benchmark/compare.cjs) compares medians for each workload, cold and warm:

| Metric | Regression when the candidate median is higher by more than |
| --- | --- |
| Load to first frame | 50 ms or 25% of the baseline, whichever is larger |
| Seek to the requested frame | 35 ms or 25% of the baseline, whichever is larger |
| Dropped share of frames | 3 percentage points |

A check is inconclusive when a build has fewer than 8 usable samples, when it lacks the metric in more than 20% of its attempts, or when the noise is above the tolerance. Noise is about two standard errors of the difference between the medians, estimated from the middle half of the samples. Without that rule, a real regression could pass on a busy machine. The workflow fails for a regression and for an inconclusive check, and `pnpm benchmark:compare` exits with 1 and 2. The report has the raw samples, both medians, the tolerance and the commands to repeat the run.

### Where the tolerances come from

They come from the [recorded run](../tests/media-benchmark/results/summary.md), which has only 3 samples per build, workload and cache state, from one laptop. That is enough to rule out tolerances that are too tight. It is not enough to state a false alarm rate.

- First frame: the two builds' medians differed by up to 23 ms, and single samples were up to 154 ms from their median. Twice the largest median difference is about 50 ms. The 25% covers slow starts such as live HLS, where samples of one workload spread over 110 ms. Drawing sets from the recorded samples raised a false alarm in about 4% of runs with 10 samples and 0.1% with 20, as a rough guide only. The scheduled run takes 20.
- Seek: samples ranged from 14 to 22 ms and the medians differed by 2 ms. The tolerance is two refreshes of a 60 Hz display, because a frame can only appear on a refresh.
- Dropped frames: the worst single sample was 2.5%, so 3 points is just above it.
- 8 samples: with medians, up to three outliers in a set leave the result within the range of the others.

The legacy MKV and both 4K workloads are not gated. In the recorded run neither Lightbird build presented a frame of the first or of 4K HEVC, and first frames of 4K H.264 ranged from 148 to 560 ms with failed attempts in between.

Medians do not show a problem that affects only a minority of attempts, so look at the raw samples too. Two runs with 10 samples on the same laptop, while it was busy with other work, tried the gate:

- One build against itself: no regression in 30 checks, 9 of them inconclusive because of noise.
- A build that attached its source 200 ms late and blocked each seek for 120 ms: five of the six timing checks failed, and the sixth was inconclusive.

Review the tolerances once several scheduled runs exist, because the hosted runner is not the laptop the numbers came from. A run started by hand with the candidate commit as its own baseline shows the noise alone.

## Not covered

The scheduled run compares MKV and HLS timing, but no gate looks at which assets those formats request.

**No check runs on a mobile device or on a machine with a GPU.** The project has no such runner. The timing workflow uses GitHub's hosted Linux runner with headless Chromium and software rendering, so its results say nothing about hardware decoding, battery, heat or phones. That part of [#131](https://github.com/punyamsingh/lightbird/issues/131) is open.

Memory and bounded queues are not gated either. The benchmark records the page's JavaScript heap, but not WASM or renderer memory.

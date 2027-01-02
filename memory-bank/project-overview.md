# LightBird — Project Overview

> **Last updated:** 2027-01-02
> **Branch context:** Plans 01–12 implemented. Project is now a pnpm monorepo publishing three npm packages: `@lightbird/core` (core), `@lightbird/player-react` (styled React components), and `@lightbird/player` (framework-agnostic Web Component). Docs page refactored into a server component with client islands (issue #35). FFmpeg.wasm lazy loading is now guaranteed zero-cost for HTML5-native playback and protected by a CI bundle-size budget (issue #54). Player UX polish added seek-hover thumbnail previews, A-B loop, and mobile touch gestures (issue #57). Online subtitle download (VLSub-style hash matching) added via a new `@lightbird/core/search` entry point plus the repo's first API routes in `apps/web` (issue #79). The React player gained drag and drop, a "Now playing" top bar with Close video, and empty-state options, and the web app was redesigned around them (December 2026).

---

## What is LightBird?

LightBird is a modern, lightweight, browser-based video player built as a **pnpm + Turborepo monorepo**. It publishes three npm packages while keeping the web app at lightbird.app functional. Its core value proposition is playing a wide range of video formats directly in the browser without server-side transcoding, including MKV files via FFmpeg.wasm.

**npm packages:**
- `@lightbird/core` — Framework-agnostic core engine (players, parsers, subtitle pipeline, utilities, types)
- `@lightbird/core/react` — React hooks (subpath export of `@lightbird/core`, same npm install)
- `@lightbird/player-react` — Drop-in styled React components (Tailwind + Radix + Lucide)
- `@lightbird/player` — Framework-agnostic `<lightbird-player>` Web Component (no React dependency)

Since 1.0, all three packages share a release version and follow SemVer for
stable public APIs. The release analyzer and release notes use the same
Conventional Commits preset. See the [release policy](../CONTRIBUTING.md#stability--versioning).
The [public API inventory](../docs/public-api.md) records the shipped entry
points and CI checks that both declaration formats match it.

The default branch is `release` (renamed from `master` on 2026-12-27). Merges to
it publish the npm packages and deploy the site. No other branch name can start
with `release/`, because git cannot hold both.

### Site address

The production origin is `https://lightbird.app`, set once in `apps/web/src/lib/site.ts`.
It replaced `lightbird.vercel.app`, which must keep redirecting because published
npm pages link to it. See [discoverability](../docs/discoverability.md). Plans keep
the old address as a record of the time.

The share image is drawn by `apps/web/src/app/opengraph-image.tsx`, which sets the words
over `apps/web/assets/social-card/artwork.svg`. The renderer needs a font file for each
weight in use; those are in the same folder.

### Accessibility (issue #76)

The [accessibility audit](../docs/accessibility-audit.md) holds the verdict for
each axis: captions, ARIA, keyboard, focus, screen readers, and the Web
Component. Decisions that later work must keep:

- `useKeyboardShortcuts` skips a key when `event.defaultPrevented` is set, and
  leaves Space and Enter to a control that got focus from the keyboard. After a
  mouse click on a control, Space still plays and pauses. A widget that handles
  its own keys must call `preventDefault()`, as `SeekBar` does.
- `useKeyboardShortcuts` takes an optional third argument, `{ scope }`: a ref
  to the player's root element. With it, a focused control elsewhere on the
  page keeps Space, Enter, the arrow keys, Home, End, Page Up and Page Down;
  every other key still runs its shortcut, so a link that kept focus after a
  click does not switch off `F`, `M` or `?`. Not outside controls: a wrapper
  around the player, a focus target with a negative `tabindex` and no role,
  an element inside `[data-lightbird-shortcut-scope]` (the player's toasts
  carry it), and a control outside the fullscreen element. The focused element
  is resolved through open shadow roots. `LightBirdPlayer` passes its root.
- A shortcut handler that returns exactly `false` leaves the key to the
  browser, and so does a binding with no handler. `LightBirdPlayer` returns
  `false` for every media shortcut while no video is open, so Space and the
  arrow keys scroll the host page. Help and fullscreen still work then; N and
  P do not.
- `matchesShortcut` never matches while Command or the Windows key is held,
  so Command+F and Command+R stay the browser's.
- `saveShortcuts` stores a rebound action as its key, or as `{ key,
  modifiers }` when the modifiers differ from the default binding.
  `loadShortcuts` reads both forms and skips malformed entries. Release 2.0.1
  cannot read the object form.
- ts-jest does not type-check test files here (`isolatedModules`). A test
  that must fail on a type error has to run the compiler itself, as
  `shortcut-handlers-types.test.ts` does.
- `matchesShortcut` ignores Shift for a symbol or digit unless the binding
  asks for Shift, because `?` is typed with Shift on most keyboards. Letters,
  Space and named keys compare Shift exactly. Ctrl and Alt are ignored for a
  symbol that was typed with AltGr, or with Option on a Mac: a German keyboard
  types `[` and `]`, the chapter shortcuts, that way.
- `SeekBar` seeks 5 seconds per arrow key, 30 with Shift, and 60 with Page Up
  and Page Down.
- The Web Component's seek slider handles the same keys with the same steps in
  its own `keydown` listener (`controls.ts`), because a native range steps by a
  hundredth of its length in Chromium and by one second in Firefox. Pointer
  scrubbing still uses the native range. It skips the keys while the duration
  is unknown or not finite, and when Ctrl, Alt, or Meta is held.
- `LightBirdPlayer` announces keyboard shortcuts through a polite
  `role="status"` region (`hooks/use-announcer.ts`). Add an `announce()` call
  to any new shortcut. Sliders announce themselves and do not use the region.
- The menus of the control bar share one style: `RadioGroupRow` makes a whole row the radio button
  and marks the choice with a check, a menu opens on its chosen option, and `trackLabel` leads with
  the language of a track. Rows are 44px tall, or 36px where the pointer is a mouse
  (`responsive.css`). Size rules there name a class, because a rule for every `button` or
  `[data-orientation]` also stretches the parts inside radios and sliders.
- Loop and the A-B loop are buttons in the Settings popover as well as
  shortcuts.
- Every control icon carries `aria-hidden="true"`. A unit test enforces it.
- `scripts/check-accessibility.cjs` runs axe-core and keyboard checks in CI on
  `/docs`, `/playground`, and `/` with a video loaded.
- `tests/accessibility` is a standalone Playwright project, outside the pnpm
  workspace, with its own lockfile. The `Screen readers and captions` workflow
  runs it on Windows and macOS runners for pull requests that touch the player
  sources. It checks captions in Firefox and WebKit, and reads speech back from
  NVDA and VoiceOver through Guidepup (issue #95). Keep it out of the workspace
  and out of the Test workflow.
- Those checks are kept under five minutes. `screen-reader/voiceover.ts` starts
  VoiceOver once per browser, records its speech as it is spoken, and ends a
  reading soon after the expected words. The macOS jobs run in parallel and use
  a site built on Linux (`STANDALONE_BUILD`). Checks that already passed in the
  same pull request with the same files are skipped.
- The Play button announces through the status region, because VoiceOver does
  not read a focused button's new name.
- WebKit cannot play the WebM sample. `responsive.mp4` is the same clip for it.

Still open: checks in Safari itself, and the announcements the sample video
cannot exercise (chapters, fullscreen, quality, audio tracks). ASS/SSA canvas
rendering with `ASSRenderer` is documented as visual only.

---

## Architecture

### Monorepo Structure

```text
apps/web/          — Next.js app (lightbird.app)
packages/lightbird/ — Core library (npm: @lightbird/core)
packages/ui/        — UI components (npm: @lightbird/player-react)
examples/           — runnable examples, not published (see issue #198 below)
```

### Dev servers

`pnpm dev` runs `scripts/dev.mjs`: it builds the three packages, then starts the
watchers and the web app on port 9002, and hides status lines so that the address,
warnings and errors stand out. The watchers use `tsup --silent`, which still
prints errors but not esbuild warnings. In `turbo.json`, `dev` depends on
`build` (`web#dev` on `^build`), because the UI and Web Component type builds
read `packages/lightbird/dist`. For the same reason the core `dev` script must
not delete `dist`.

### Player System

| Player | Handles | Implementation |
|---|---|---|
| `SimplePlayer` | MP4, WebM, MOV, OGV | Native HTML5 `<video>` element |
| `MKVPlayer` | MKV, AVI, WMV, FLV, TS, M2TS, MPG | Single-threaded FFmpeg.wasm core in a Web Worker — probes, remuxes to MP4, extracts subtitles. The remux log lists the file up to three times (probe, remux input, remux output); `parsers/ffmpeg-log.ts` keeps the first input listing so tracks and chapters are counted once. Native playback reads the same metadata from a background probe |
| `HLSPlayer` | HLS `.m3u8` adaptive streams | `hls.js` (lazy dynamic import), or native HLS on Safari |
| `DashPlayer` | Unencrypted MPEG-DASH `.mpd` streams | Shaka Player (lazy dynamic import) |

The factory function `createVideoPlayer(source)` in `packages/lightbird/src/video-processor.ts` selects the right player. It accepts a `File`, `Blob` or URL and decides at once, from the `type` option, the extension, or the local MIME type. A URL that it cannot classify goes to the video element. `prepareVideoPlayer` also probes such URLs and opens a remote MKV, in parts where the server allows it.

MKV initialization checks that the native source or remux can present a video frame before attaching it. Browsers without frame callbacks use current frame data with positive video dimensions. Playable audio is sufficient when the container probe confirms an audio-only file.

The [browser support matrix](https://lightbird.app/docs#browser-support)
records feature availability and the cross-origin isolation requirements for
multithreaded FFmpeg integrations.

### Source routing (issue #132)

Core, `LightBirdPlayer` and the custom element share one resolver,
`@lightbird/core/source`. It is an entry point of its own, so the element can
route a URL without loading the engines.

- Priority: the host's hint (`type`, `sourceType` or `source-type`), then the
  extension, then the MIME type of a local file. Only an http(s) or relative URL
  that none of these settles is probed.
- The probe reads at most 1 KB within 2 seconds and is aborted with the load. The
  signature decides: `#EXTM3U`, `<MPD`, or an EBML header with the document type
  `matroska`. The MIME type and the redirected URL count only when no body could
  be read. A probe without a result means `native`.
- A known progressive URL is never probed.
- A remote MKV is read by the page (issue #144 below), not by the video element.
  React gives it to the video element when the server does not let the page read
  it, and the element reports an error.
- DASH goes to `DashPlayer` (#139). Smooth Streaming is rejected (#140).

### Request policy (issue #137)

`MediaRequestPolicy` gives media requests headers and credentials by exact origin and
request kind. It is the `requests` option in core, the `requests` prop in React and the
`requests` property of the element. `source/request-policy.ts` is loaded only when a host
passes a policy, so plain embeds keep the browser's defaults and the base bundle stays small.

- The first matching rule applies. Each HLS segment, key and playlist is a request of its
  own, so a second origin gets nothing unless a rule names it.
- HLS under a policy uses `players/hls-loader.ts`, which is built on `fetch`.
  XMLHttpRequest, the default of hls.js, sends added headers on to wherever a server
  redirects, and a page cannot stop that. hls.js leaves the retries of manifests and keys to
  its loader, so ours applies the same retry policy.
- Requests with headers or `include` do not follow redirects unless the rule allows it.
- The video element can send cookies but no headers. A rule with headers fails there with
  `headers_unsupported` before anything is requested. Seek previews copy its `crossorigin`.
- Browsers do not tell a CORS refusal from a network failure. After a failed request, one
  `no-cors` HEAD without headers or cookies tells them apart (`cors`). A cross-origin isolated
  page, such as lightbird.app, often cannot see that answer. The code is then `unreadable`.
- React and the element pass a live view of the policy, so a renewed token reaches an HLS stream
  that is playing (#138 builds on this). Native playback reads the policy when a source is opened.
- The two seconds that a probe may take start once its headers are ready, so a slow token does
  not make an extensionless stream look like a native file.
- License requests have no kind yet. Protected playback (#197) has to add one, and a rule
  without `kinds` must not cover it. DASH (`players/dash-loader.ts`) and ranged reads
  (`prepareRemoteSource`) go through `fetchMedia`.
- `pnpm test:media-requests` records in a real browser what two origins receive.

### Renewed addresses (issue #138)

A host can replace an address that expired, and playback goes on. Core has the options `mediaId` and
`renewSource` and the method `VideoPlayer.renew`, React the prop `renewSource` (`mediaId` is the `id` of the
playlist item), and the element `media-id` and `renewSource`.

- `source/source-renewal.ts` owns the one request a session can have at a time, its limit of 15 seconds, and
  the limit of two new addresses in a row. The count starts again only when an address has worked for 30
  seconds. Loading something is no proof: one segment may be refused at every address.
- `players/hls-renewal.ts` loads the address into the same hls.js instance with `loadSource`, so the player, its
  listeners and the diagnostics session stay. hls.js then forgets every choice, and drops a pinned quality even
  before it reports the error, so the module remembers them.
- Live positions of hls.js mean nothing after a reload. The viewer goes back to the live edge, or to the same
  moment by program date or by the distance to the edge.
- `source/native-session.ts` plays a URL in the video element with a policy or with renewal. It takes `error` events
  before the page does. The video element hides the HTTP status, so there "unsupported" also asks the host.
- All of it is loaded on demand. Players without these options keep their old path.
- An MKV read in parts asks from `HttpSource` while it plays, and one that has to be downloaded
  from `prepareRemoteSource`.
- Resume positions still use the name of a file. Using the media ID for them is #181.
- `pnpm test:source-renewal` checks expiry in a real browser with the two recordings in `scripts/fixtures`.

### Private media (issue #198)

Evaluated and added as an example, `examples/private-media`. The request policy and `renewSource` were enough, so no package
changed, and there is no relay or hosted service.

- `delivery.mjs` checks the user and signs addresses in a private S3 bucket with the AWS SDK. It takes IDs only. HLS playlists go
  through the site, which signs each file they name, as long as it is in the folder of the video. Media never goes through the site.
- `private-player.js` sets `credentials: 'omit'` for the bucket. Without it, the video element sends the bucket the cookies of its site.
  It has no effect on the segments when the browser plays HLS itself, because the rule is looked up for the playlist. So the session
  cookie has to be for the host of the site only.
- The lifetime is at least 60 seconds, because `SourceRenewal` gives up after two addresses that did not last 30 seconds.
- The element ignores a `src` that it already has for the same media, so each answer for a playlist has an address of its own.
- A refused file is `unavailable` to the video element. The page shows the reason that its own server gave.
- It controls who can open a video, and not what a viewer does with it. That needs DRM (#197).
- `demo/store.mjs` stands for the bucket and checks Signature Version 4. A real bucket, CDNs, Safari and Firefox were not tested.
- The docs page has a guide, `app/docs/private-media.tsx`. Its tests compare it with the files of the example.
- `examples/*` is part of the workspace, so `pnpm turbo test` runs its unit tests. `pnpm test:private-media` plays it in a browser.

### MPEG-DASH (issue #139)

`DashPlayer` plays `.mpd` streams with the contracts of `HLSPlayer`: tracks, subtitles, quality, live window,
errors, request policy, renewal and diagnostics (`engine: 'shaka'`). React and the element treat both as streams.

- **Engine: Shaka Player 5.4.0**, its `dash-es2021` build. dash.js 5.3.0 played the same fixtures as fast (first
  frame 261 to 442 ms, Shaka 286 to 360 ms). Shaka won on the API: it names the severity of an error and its
  network layer can be replaced, while dash.js uses XMLHttpRequest, which cannot keep added headers from following a
  redirect. It is also smaller: 201 against 221 KB gzip.
- `players/dash-player.ts` is the small class in the base entry. `dash-session.ts` has everything that touches Shaka.
- Shaka closes in several steps and then empties the element, which may hold the next source by then. It therefore
  gets a stand-in for the element (`detachable-video.ts`) that `destroy` disconnects at once. The quality manager is
  the one part that gives the element to the browser (`ResizeObserver`), so `AbrManager` gives it the real one.
- `AbrManager.chooseVariant` also keeps a picked quality. Choosing a variant before Shaka's first choice has no
  effect, and turning adaptation on at that moment leaves Shaka without a variant.
- Shaka's answer to dropped frames is off. It took the quality out of the menu for 30 seconds. hls.js does not do
  this by default either, and `decoder_slow` still tells the viewer.
- Shaka has one network plugin for all players. `dash-loader.ts` registers it with the first policy, and a request
  without a policy goes on to Shaka's own loader.
- Shaka's text displayer adds `<track>` elements, which both players would take for the page's own subtitle files.
  `dash-subtitles.ts` shows the cues in text tracks that the next stream of the element uses again. The element
  notes such tracks when a stream leaves, with or without controls, so that they are no subtitles of the next video.
- Shaka calls failures of a live stream recoverable and repeats them for ever. The session ends them after 20
  seconds without a segment, with a timer because a server that does not answer causes no error for 40 seconds or more, and at once when the manifest is refused, so that a new address can be asked for.
  A manifest that loads ends an outage of the manifest only. A segment that loads starts its 20 seconds again and does
  not end it: streams with numbered segments play on without a manifest, and for others the limit has to remain. Under a policy, a `cors` failure of a stream that has
  played is an outage too, because error pages of proxies often lack CORS headers.
- After a reported failure, a request filter stops every request until the next address. Shaka's manifest timer goes
  on, and `unload` would lose the picture and the place.
- Shaka's `MediaSource` polyfill is installed once, for `SourceBuffer.abort()` in Safari 13 to 15. Not tested there.
- Track ids are made from what the manifest says about a track, so they survive a new address. Subtitles that it
  describes the same also get their number in the manifest.
- The types of Shaka declare the fields of its errors as `any`. `readDashError` checks them.
- Closing a stream resets the speed in several steps. `SourceRenewal.reopen` therefore lends the element its speed as
  `defaultPlaybackRate` until it is done, and only the last of several addresses gives back what the first one found.
- License requests are refused in a request filter. A manifest can name a license server, and then such a stream would
  play in some browsers only.
- The live window is known before the element has its place in it. It stands at zero, then where Shaka first puts it, which
  can be 8 seconds too early. Until the element has a frame (`hasPlace`), the controls of both players count it as live.
  The React controls ask the element, because `progress` waits for the next `timeupdate`. An event can really be at zero.
- Not included: DRM (#197), and anything but fragmented MP4 and WebVTT in the tests.
- `pnpm test:dash` plays recordings and endless live streams, made from `scripts/fixtures` by
  `scripts/dash-streams.cjs`, in both players. It runs in Chromium in CI. Safari and Firefox are untested.

### Standalone embed (issue #188)

`packages/web-component/dist/embed` holds `@lightbird/player` for pages without a bundler: a module and a classic
script, 45 KB each, that load `core.js` and then the rest when a source needs it.

- `src/load-core.ts` is the one place where the element gets the core. The standalone builds replace it. The list of
  what the element uses is a type, and `embed/load-core-module.ts` does not compile when `embed/core.ts` lacks some.
- It is built from the source of the core, without the torrent client, the feature flags and React.
- Each entry is one file. With shared chunks the module entry loaded five files, one after another, before an MP4.
- The classic script finds its folder with `document.currentScript`. In a script from another origin, `import()` of a
  relative path has no base.
- `embed/start-worker.ts` starts a worker of another origin through a `blob:` script that imports it. `worker-src` has
  to allow the CDN as well as `blob:`, because Chromium checks the imports of a worker against it.
- The media engine is in the folder, so it always has the version of the script. The FFmpeg core is not (GPL, 32 MB).
- `unpkg` and `jsdelivr` are not set in `package.json`: at the short address the script could not find its folder.
- `element-metadata.mjs` writes `dist/custom-elements.json` from the class and its doc comment, and fails when the
  attributes, events or CSS names there differ from the code.
- `scripts/check-embed.cjs` plays MP4, MKV, HLS and DASH with page, files and media on three origins, under the content
  security policy of the README, and with missing files. CI runs it in Chromium. Safari and Firefox are untested.
- The release updates the version in the CDN addresses (`scripts/update-versions.sh`).
- `scripts/check-release-files.cjs` packs the three packages and checks their files, versions, README instructions and
  types, and the size of the entries. CI runs it, and `publish-packages.sh` before it publishes. Only then do the CDN
  addresses have to name the version of the package: on a branch they can be a release behind.
- `tests/media-benchmark/embed.cjs` compares the start of an MP4 with Movi 0.4.1. At 10 Mbit/s the first frame came after
  0.23 s with the classic script, 1.7 s with Movi slim when the browser plays first, and 3.8 to 4.3 s with its defaults.
  Conditions and limits: `tests/media-benchmark/results/embed.md`.

### Smooth Streaming (issue #140)

Evaluated and not included. `resolveMediaSourceType` recognizes a manifest and rejects with `unsupported` and a
message that asks for the HLS or DASH address. Both players show it. The text loads on demand, because the base entry
has no room for a code of its own.

- dash.js 5.3.0 with its MSS plugin is the only maintained engine. Shaka Player removed its parser in 5.0.
- It plays H.264 and AAC, recorded and live, in Edge and Firefox. Against it: 277 KB gzip next to Shaka, 132 MB in every
  install of core, added headers that follow a redirect, and profiles that fail without any error.
- A rejection and not a `MediaSourceType`: a type would promise an engine.
- The fixture, the evaluation and its results are in `tests/smooth-streaming`. They are not part of CI.
- Look at it again when somebody has Smooth streams without an HLS or DASH address.

### LCEVC enhancement (issue #141)

Evaluated and not included. Streams with LCEVC play from their base layer, and LightBird asks for no decoder and no
enhancement track. No code changed.

- Tested: Shaka Player 5.4.0 with V-Nova's `lcevc_dec.js` 1.3.0, in Edge and Firefox.
- The enhanced picture is sharper, but took five times the CPU of plain 1080p in Edge and twice in Firefox, lost frames,
  and was off for seconds after a seek.
- Its worker loads `mp4box` from a public CDN with no option for the address, and a missing WASM file stops playback.
- The decoder needs the real video element, and `detachableVideo` gives Shaka a stand-in. Keep this in mind for anything
  else in Shaka that draws from the video.
- The BSD-3-Clause-Clear license of the decoder grants no patent rights, and V-Nova licenses services that distribute LCEVC.
- The evaluation and its results are in `tests/lcevc`. They are not part of CI.

### Byte sources (issue #142)

`packages/lightbird/src/source/` reads media in blocks instead of whole files. It
is internal. The media engine reads through it.

- `ByteSource` is the contract: read at an offset, abort, close. `BlobSource`
  reads slices of a local file, and `HttpSource` ranges of one on a server.
- `ByteCache` owns one source and keeps recent blocks, 64 MiB by default. One
  cache per media item, so two files never share bytes, even with equal names,
  sizes and dates.
- Readers are `playback` or `background` (previews, read-ahead). Background work
  gets at most a quarter of the cache and of the open reads. A source read is
  shared by every request that needs it, and stops when the last one leaves.
- `stats()` reports bytes read and served, hits, misses, evictions and peaks.
- `ByteCache` refuses sources that cannot seek. Those come with #148.

### Remote MKV files in parts (issue #144)

`prepareRemoteSource` sends one GET with `Range: bytes=0-524287`, and never HEAD. A 206 with a readable
`Content-Range` leads to `RemoteMkvPlayer`. Everything else becomes a full download and a plain `MKVPlayer`:
a 200 is that download already, and a 206 without the header, a 416 or a request that the browser refused is
followed by one GET without the range.

- `createRemoteMkvPlayer` gets the class `MKVPlayer` instead of importing it. Importing it from a lazy file moves it
  out of the entry into a chunk, which cost about 1 KB gzip.
- `RemoteMkvPlayer` skips the native probe, so one reader, one request policy and one way to renew an
  address serve every browser. It downloads the file once when the incremental route cannot start, or for an
  audio track that only FFmpeg.wasm can convert. It does not when the server was at fault.
- `HttpSource` grows its requests from 512 KiB to 4 MiB while reading goes on in order, reads one part ahead,
  and aborts what nobody waits for. It keeps about 16 MiB, by size and not by number: short parts after quick
  jumps would otherwise push out a long one that has yet to be read. Six tries with pauses of 0.5 to 8 seconds, 15 seconds of silence at most.
- Another size, `Last-Modified` or, without one, `ETag` means another file, and ends playback. Tags can differ
  between the machines of one service, so the date counts first.
- The worker's `ByteCache` holds 64 MiB for such files, in place of 16.
- On one machine with Edge, a 31 MB file at about 33 Mbit/s showed its first frame after 0.7 to 1.6 s and 3.1
  to 4.6 MB in 4 requests. The full download took 7.6 s.
- Against Movi 0.4.1, the first frame came sooner on three files, after about a third of the media on the two
  larger ones. Movi was faster at seeking in a 205 MB file of about 100 Mbit/s. The numbers are in
  [a comment on #144](https://github.com/punyamsingh/lightbird/issues/144#issuecomment-8300113370).
- `tests/media-fixtures/remote-mkv.cjs` checks all of this against a server that records its requests, as part
  of `pnpm test:media`.
- Servers without ranges still need the full download. Playing those from the start is #148.

### FFmpeg engine (issues #145, #146)

`wasm/` holds LightBird's own FFmpeg build: 1.4 MB gzipped, against about 32 MB raw
for the general `@ffmpeg/core`. It lists tracks and chapters, returns packets,
seeks, decodes audio to PCM, DivX/Xvid and MPEG video to pictures and picture subtitles to screens, reading only the bytes it needs. No player uses it
directly. `MediaEngine` below connects it.

Only reading a file waits for JavaScript, so `never-waits.mjs` leaves the decoders out of Asyncify, the code that
lets C wait. That took 165 KB off the gzipped engine. A new decoder gets this by itself.

A pilot for #145 compared it with `mediabunny`, a TypeScript reader. That one is
smaller, but has no DTS or TrueHD, and no subtitle or chapter reading was found in
it. The build is committed in `wasm/dist`, and CI checks that it matches the source.
See [wasm/README.md](../wasm/README.md).

#### Picture subtitles (issue #167)

- **Engine:** `lb_subtitle_*` in `engine.c` decodes PGS, VobSub and DVB to screens of few pictures with 256 colours each. It cost 13 KB gzip.
  The parsers `dvdsub` and `dvbsub` are needed too: without them no DVB packet decodes.
- **Reading:** `readScreens` in `read-subtitles.ts` turns screens into cues with a `screen` and no text. A Blu-ray screen has no end, so it lasts
  until the next one. Long ones come in parts.
- **Memory:** `SubtitleFeed` keeps the screens of the last 30 seconds and of the next minute, or fewer once 32 MB wait.
- **Drawing:** `PictureSubtitles` and `StyledSubtitles` both extend `CueCanvas`, which has the canvas, the resizing and the name for screen
  readers. Each loads only when it is needed.
- **Tracks:** `Subtitle.picture` is set when the engine reads them, else `supported: false`. An engine that an app still serves from before this has no
  `lb_subtitle_*`, and then nothing changes. `ENGINE_INTERFACE` stays 1.
- **Replace the style** does not apply to them, so both players keep the canvas for pictures when it is on.

#### Media engine in the player (issue #153)

`packages/lightbird/src/engine/` runs that build in a worker. `MKVPlayer` opens it with
every MKV, and falls back to FFmpeg.wasm for the track list when an app does not serve it.

- **Tracks:** the engine lists tracks and chapters in place of `@ffmpeg/core`, which had
  to download 32 MB and copy the whole file into memory.
- **Sound:** when the browser says that it can decode none of the audio tracks,
  `EmbeddedMedia` decodes one and `AudioOutput` plays it through Web Audio. The video
  element shows the picture and stays the clock and the remote control, so play, seek,
  speed, volume and mute need nothing special. Track changes are immediate.
- **Left to the browser:** files with at least one audio track that it can decode, because
  its own sound cannot be silenced without changing the element's volume.
- **Another audio track of such a file (issue #159):** `switchAudioTrack` gives the element the file piece
  by piece from the current time on, with the chosen track. That is a new address, so the last picture
  stands in as the `poster` until the first frame. If no picture comes, the file itself plays on while
  FFmpeg.wasm converts it. From then on, and for files that play piece by piece from the start,
  `FragmentPlayer.replace` changes the track in the same `SourceBuffer`: the old sound plays until the new
  pieces reach the current time, then they take its place, and a seek to the same time makes the browser
  decode them. The address, time, speed and picture stay. A track that is decoded here on one side of the
  change still needs a new address, as a `SourceBuffer` cannot gain or lose its sound.

- **Subtitles:** `SubtitleFeed` puts the cues of the chosen embedded track in a
  `<track>` element, about a minute ahead of playback, and reads from the new position
  after a seek. A cue that began more than ten seconds before that position can be
  missing. Finding cues in an MKV means reading all of the file up to them. The worker stops
  once the cues it has sent lie 5 seconds ahead of those taken (`WINDOW` in `protocol.ts`),
  or 64 of one moment wait. Where there are no cues, it sends an empty one every 5 seconds,
  timed by the video packets, so a track with few cues does not make it read on either. On a
  225 MB, 5 minute MKV, turning subtitles on reads about 52 MB instead of 190 MB.

- **Styled subtitles (issue #166):** ASS and SSA cues keep their event, and the stream its
  script header. `StyledSubtitles` draws the events of the track's active cues on the canvas
  given to `setSubtitleCanvas`, so text, drawing and the accessible name share one timeline.
  It shares `ass-drawing.ts` with the public `ASSRenderer`. Attached fonts, animations,
  vector drawings, clips and blur are not supported. `.ass` files that a viewer adds are
  still not drawn by the React player.
- **MP4 and MOV:** once a file can play, `engine/mp4-tracks.ts` reads the format of each
  track from its header. The engine is opened for `mov_text` subtitles, and, when the
  browser has decoded no sound, for audio that browsers often lack. Other files never load
  it. The audio menu does not list the tracks of these files. The web component plays MP4
  natively and does not list their subtitles.

- **MKV files that the browser does not read (issue #147), and all remote ones (#144):** once the
  native probe has failed, or without one for a remote file, `EmbeddedMedia.stream()` plays the original video and audio piece by piece.
  The probe ends one second after the engine has opened a file that can play this way: Firefox needs seconds to open a
  large MKV, and the probe used to wait for up to 18. It gets its full time again if the pieces show no picture.
  A picture that the browser has no decoder for (`isUndecodable` in `EmbeddedMedia`) ends in `video_codec` at once,
  without a conversion or the download of a remote file.
  `read-fragments.ts` makes fragmented MP4 in the worker (`mp4-writer.ts`, `mp4-codec.ts`), and
  `FragmentPlayer` appends it through Media Source Extensions: 30 s ahead, 10 s behind, one
  contiguous stretch, less when the browser reports a full buffer. Matroska has no decode
  times, so they are the presentation times sorted, with a lookahead of 16 frames. Sound that the browser refuses, or that has gaps,
  goes through `AudioOutput`. `pixel-shape.ts` reads the display size that the engine does not
  report. `getPlaybackPath().engine` is `incremental`.
  `colour-box.ts` writes the colours of the picture (`colr`) from the engine's description. Without that box, Chromium
  takes all pieces for BT.709, but an H.264 file below 720 lines that states no colours for BT.601. Firefox ignores the box.
- **MPEG-1 and MPEG-2 (issue #163):** the engine decodes them since 2027-01-02, which cost about 15 KB gzip. They take the
  DivX route below, from MKV, AVI, `.mpg`, `.vob` and `.ts`. `readPictures` steps back for a key frame as `readFragments` does.
  Still open: deinterlacing.
- **DivX and Xvid (issues #151, #152):** AVI files go to `MKVPlayer` too (`media-kind.ts`). For a picture that the engine
  decodes, `read-pictures.ts` takes the place of `read-fragments.ts`: it decodes in the worker and `raw-h264.ts` writes each
  picture as H.264 made of plain samples (I_PCM), so that the same `FragmentPlayer` and video element show it. A canvas of
  our own was the first idea. It would have taken the picture out of the video element, and with it picture-in-picture,
  zoom, frame export, previews and the clock. Uncompressed 720p at 24 fps is 267 Mbit/s, which Chromium, Edge and Firefox
  played without lost frames. WebCodecs was left out: measured on 2027-01-02 it decodes no format that these
  browsers do not also take piece by piece, and less in Firefox, which has HEVC only in the element.
  `getPlaybackPath().softwareVideo` says why this route was used.
- **Windows Media (issue #163, plan 15):** WMV 7 to 9, VC-1 and WMA are decoded by an add-on of the engine, `wmv.mjs` and
  `wmv.wasm`, which has its own memory and only decoders. `manifest.json` lists its codecs. `engine-module.ts` loads it when a
  stream needs it, `Demuxer.decodersOf` gives each stream the engine or the add-on, and both have the same functions
  (`wasm/decoders.h`). `lb_params` and `lb_source` carry the stream's parameters over. A missing file gives `worker_asset`
  with its name. WMA counts as undecodable for every browser, and an MKV with it plays in pieces, as Firefox never starts one.
- **H.264 in TS, FLV and AVI (issue #163):** these go to `MKVPlayer` too, and so do MPG files, whose video is
  decoded, and WMV files (see "Windows Media" below). A codec that nothing decodes gets an error with its name (`undecodable.ts`)
  without a conversion. `packet-form.ts` turns start codes into lengths,
  builds `avcC` and the AAC header, and removes ADTS headers. `Mp4Codec.form` says which a stream needs. AVI has only
  decoding times: `lb_picture_order` in `engine.c` gives FFmpeg's picture order, and `display-order.ts` hands out the
  times by it. An older engine has no such function, and H.264 in AVI is then converted as before. `Demuxer.zero` moves
  the times of files that the browser never plays itself to zero. FFmpeg finds a place in a transport stream by time, not
  by key frame, so `readFragments` steps back until it has one. HEVC in a transport stream is
  converted, or refused at once where the browser has no HEVC decoder. `streamHeader` did not know the track IDs in
  FFmpeg's list of such a file, so every conversion of one failed. Without the `mpegvideo` demuxer, MPG files
  looked like sound. The picture for media controls is taken in passing for every
  file that plays piece by piece. The seek for it lost clicks on Play in Firefox.
- **Seek previews of such files:** a `MediaSource` address works for one element only, so the
  main element carries a function under `PREVIEW` (`utils/preview-source.ts`) that attaches a
  second, small stream to the offscreen video.

Still on FFmpeg.wasm: MKV files for which that route cannot start, and another audio track of
an MKV without a picture, or of any MKV when the browser has no Media Source Extensions.

`MediaEngine.open(file, { signal, baseURL })` lists streams and chapters.
`audio(index)` streams decoded PCM in mono, stereo, quad or 5.1, and
`subtitles(index)` streams text cues. Files are read on demand through `BlobSource`
and a 16 MiB `ByteCache`, never whole. Remote files use `HttpSource`. An engine instance can wait for only one file
read, so each simultaneous read has its own instance of about 16 MiB. A newer read of
a stream replaces the older one.

#### Asset folder (issue #146)

The engine files ship in `dist/engine` of `@lightbird/core`. Apps serve them and the FFmpeg
core from one folder: `/ffmpeg`, or `configureLightBird({ assetBase })`. See
[docs/media-assets.md](../docs/media-assets.md) for sizes, coverage, serving and licenses.

- `config.ts` keeps the options on `globalThis`, because each entry point of the package is
  built with its own copy of the module.
- The main thread resolves the folder and sends it to both workers, which read files with
  `utils/fetch-asset.ts`. A `worker_asset` error names the file in `detail.asset`, as
  `missing` or `mismatched`. The texts are in the workers: the base entry has about 0.1 KB
  left of its budget.
- `fetchEngine` checks the engine against the `manifest.json` served next to it, not against
  fixed checksums, so that a modified FFmpeg can be used, as the LGPL asks. `ENGINE_INTERFACE`
  (`wasm/versions.env` and `engine-module.ts`) goes up when older engine files stop working.
- The site serves `/ffmpeg/<hash>/` as immutable (`apps/web/scripts/asset-version.js`).
- `packages/lightbird/asset-manifest.mjs` writes `dist/assets.json` with the sizes of the core
  entry, the workers and the engine.
- The 32 MB `@ffmpeg/core` stays for what the engine does not cover (#147).

### Performance gates (issue #131)

Pull requests fail when a deferred asset (hls.js, WebTorrent, the FFmpeg files, the media
engine) is over its raw or gzip budget, is missing, or has no budget
(`scripts/check-deferred-payloads.cjs`), and when playing a native MP4 or WebM requests
any of them (`scripts/check-native-requests.cjs`). A weekly workflow builds a baseline
and a candidate on one runner and compares first frame, seek and dropped frames. Too few
samples, missing metrics and noise are inconclusive, never a pass. The tolerances come
from a three-sample laptop run and need a review once scheduled results exist. There is
no mobile or GPU runner, so that part of #131 is open. See
[docs/performance-gates.md](../docs/performance-gates.md).

### Decode support and playback warnings (issue #150)

`packages/lightbird/src/support/` decides for each track whether the browser can decode
it (supported, unsupported or unknown, with the evidence), and confirms it during playback
from decoded bytes, dropped frames and what is buffered. Every player
reports `audio_unsupported`, `decoder_slow` or `network_slow` through
`onPlaybackWarning`, and `null` once the problem is gone. The React player shows a toast
and the custom element a dismissible notice. Playback goes on. The code loads after
playback starts. Unknown is never reported as unsupported.

- `SimplePlayer` names the sound of an MP4 from its header (`engine/mp4-tracks.ts`), and judges it
  only when neither the browser nor the media engine plays it. WebM sound is not judged.
- The custom element plays plain files without the core. It loads `watchPlaybackWarnings` from
  `@lightbird/core/diagnostics` once the video waits for data or has lost 30 frames.
  The helper is in that entry because the base entry has a few bytes left of its budget.
  The standalone files have it in `warnings.js`, so that the first file stays small.
  It starts at once for a video that has played before, because one that waits for data makes no progress.
- Shaka jumps ahead when a live stream falls behind. Such a seek out of a wait for
  data does not clear what was measured, or a much too slow stream would never be reported.
- A torrent never reports `network_slow`: its speed has its own display.
- With `autoplay` Chromium holds a slow address back until it can play through. That is a long
  start, not a stall, and is not reported.
- The estimates were compared with playback in Edge and Chromium (`tests/media-benchmark/results/estimates.md`).
  All that could be checked came true. "Smooth" is a default answer in a new browser profile, so no warning uses it.
  4K HEVC, phones, Firefox, Safari and power use are untested.
- `pnpm test:playback-warnings` proves the cases in Chromium. The slow connection and the missing
  decoder are real. For the slow device the page is told that frames were dropped.

### Load state (issue #180)

`LoadStateTracker` in `@lightbird/core/load-state` (experimental) is the one place that decides what a player waits
for and whether to show it. `LightBirdPlayer` gets it through `useLoadState`, and the custom element uses it directly.
It has an entry of its own because the base entry is at its size limit. Decisions that later work must keep:

- The stages are `idle`, `opening`, `processing`, `ready`, `seeking`, `buffering`, `switching` and `failed`. A player
  reports only what the video element cannot know. `opening` lasts until the first picture, because the HLS, DASH and
  torrent players return from `initialize()` as soon as they are attached.
- A wait shows after 500 ms (`loadingDelay`, `loading-delay`), a failure at once. The stage itself changes without a
  delay, so code that needs the truth reads `stage`, and a screen reads `visible`.
- Progress is `null` unless a conversion reports a value between 0 and 1. A download has no progress bar.
- The small seeks that hls.js makes to get a stuck video going stay `buffering`.
- Live regions say the words that are on screen, and only once they are. The React player says "Video ready" after a
  wait that was shown. Focus on Cancel or Retry moves to what replaces the button.
- Cancel in the React player closes the video. In the element, which has no empty state, it leaves a button to retry.
- `poster-delay` of the element is 0 unless a page sets it. The React player has no poster.

The timers are tested in `load-state.test.ts` of each package. `pnpm test:load-state` keeps a trace of every frame in
Chromium, for both players: MP4, slow MP4, cold MKV, HLS recovery, slow seeks, a quick change of source, and errors.
The standalone file of the element grew from 15.4 to 17.2 KB with gzip.

### Look, content and fullscreen of the page (issue #187)

A page can style the parts of both players, show its own content while a video loads or fails, replace icons, and do
fullscreen itself. `docs/public-api.md` compares the two. Decisions that later work must keep:

- The load state stays the only source of truth. Slots (`loading`, `error`) and `renderLoading`/`renderError` show exactly
  when the player's own screens would. `loadstatechange` of the element only tells that `loadState` has changed.
- The player keeps its live regions and only hides their words on screen when the page has content, so a wait or an error is
  read out once. Focus on content that goes away moves to the player.
- `FullscreenController` in `@lightbird/core/fullscreen` (experimental) has every route: the browser's, the video of an
  iPhone, and what the page reports. Its state comes from what happened, never from what was asked, so a refused request needs no undo.
- `fullscreenrequest` / `onFullscreenRequest` can be prevented. The page then reports with `reportFullscreen()` or the
  `fullscreen` prop. Escape is handled by the player only while the page has reported fullscreen. Removing the player sends no request.
- Every button of the element has the parts `button` and `NAME-button`, and an icon slot `icon-NAME`. The React player has the
  classes `lb-button` and `lb-NAME-button`. `element-metadata.mjs` fails the build when a part, slot, event or CSS
  property has no description, and a test compares them with the README.
- `--lb-caption-*` fall back to `revert`, so captions that the browser draws keep the settings of the device. A look that the viewer
  chose comes first.

`scripts/check-host-ui.cjs` checks both players in Chromium: native, refused, iPhone and page fullscreen, own content, removal
during a wait, and `examples/custom-ui.html`. The standalone file grew by about 1.3 KB to 19.6 KB with gzip, and its limit to 20 KB.

### Playback diagnostics (issue #193)

`@lightbird/core/diagnostics` (experimental) exports `PlaybackDiagnostics`. It listens to a
`<video>` and records one session per source: first frame, stalls with a likely cause, seeks,
quality and engine changes, errors, warnings and the end. Nothing is recorded unless the host
creates one, and it sends nothing. A host gets each event through `onEvent`, or the whole
report from `export()`.

- **Shape:** `DIAGNOSTICS_VERSION` numbers the format. Each event carries its instance and
  session, so players on one page stay apart. There is no shared state.
- **Privacy:** the report has no file names, addresses or error texts, and the library sends
  nothing. Sending events on is up to the host.
- **Missing values** are `null`, and `unavailable` says why.
- **Path:** a player names its engine and audio decoder with the optional
  `VideoPlayer.getPlaybackPath()`. All four built-in players have it.
- **Startup seeks:** the React player seeks to take a picture for the playlist, and back. Seeks
  before playback, and a return to where such a seek came from, are marked `startup` and not
  counted. A return is recognised by its destination, so a quick seek of the viewer counts.
- **React player:** the `diagnostics` prop records, and "Video information" shows the numbers
  with a "Save diagnostics" button. lightbird.app turns it on. The web component has no option
  for it yet.
- **Checks:** `tests/media-fixtures/diagnostics.cjs` runs a stream with a planned stall, and a
  file with AC-3 sound. The media benchmark adds a "Player diagnostics" table to its summary,
  and its `local-mkv-dolby` workload plays sound that LightBird decodes.

### Caption settings (issue #168)

Viewers set timing, look, size and position under Subtitle settings in the Subtitles menu of both players.
`@lightbird/core/captions` (experimental) holds it all, because the base entry has no room left. What is
stored, and how it composes with ASS and WebVTT styles, is in [the API docs](../docs/public-api.md#caption-settings).
Decisions that later work must keep:

- **Cues are never changed.** `caption-clock.ts` puts the offset on the video element under a `Symbol.for` key
  with an event, and `watchCues` finds what is due at `currentTime - offset`. `SubtitleFeed` and `StyledSubtitles`
  read the same offset, so a player needs no method for it. Without an offset, `cuechange` is used as before.
- **The browser goes on drawing until something is set.** This is so for streams in React and for everything in the
  custom element. `CaptionView` then draws, and CSS hides the cues of the browser (`lb-captions-drawn`). The mode
  stays `showing`, because `hls-subtitles.ts` and `dash-subtitles.ts` depend on it. Picture-in-picture and
  `webkitbeginfullscreen` hand the cues back. The rules are in both style sheets, and the caption checks compare pixels.
- **The element loads them with its first subtitle** (`loadCaptions`, `captions.js` in `dist/embed`), so a page with a
  plain MP4 does not pay for them. Until then, and when the file cannot load, the browser draws.
- **Native HLS is left alone** (`browserOnly`). Its cues may not be readable, and iOS has its own caption settings.
- **A position is a share of the free room** (`left: x%` with `translateX(-x%)`), so text cannot leave the video.
- **Dragging listens on the parent of the layer**, in the capture phase. The captions have no pointer events, so a
  click or swipe on them still reaches the video unless the press moved.
- **The timing belongs to a subtitle of a video**, under a hash in `localStorage`. Signed addresses that change need
  `media-id` in the element. React has no such ID yet (#181).
- **Pictures** (PGS, VobSub, DVB) keep their look and place, and only the timing applies. `CaptionTrack.picture` tells the menus.

### HLS subtitles (issue #134)

`players/hls-subtitles.ts` lists and selects subtitles. It loads with hls.js, which keeps
the base entry within its size budget. While subtitles are off, `HLSPlayer` shows the stream's forced subtitles in the language
of the audio, and the menu still says Off. `switchSubtitle(id, { forced: false })` hides
them too, which the players use when the viewer picks a subtitle file they added. The
player keeps the exact track when a quality change brings another subtitle group, because
hls.js then matches the language only and can mix up full and forced subtitles.
`onMetadataChange` can be called before the stream loads.

When the page adds a file while a subtitle shows, Chromium also turns on a track in its language.
A `<track>` whose mode has changed is left alone, so the web component changes the mode of a new
file. Tracks made by hls.js have no such way out: `HlsSubtitles` turns the extra one off in the
`change` event, before hls.js switches to it.

`useHlsQuality` recognises the player by its methods. The published hooks bundle their own
copy of `HLSPlayer`, so `instanceof` never matched and the React player had no Quality menu.

`tests/media-fixtures/browser.cjs` covers this in Chromium and `safari.cjs` in Safari on
macOS CI, with hls.js and with Safari's own HLS player. Known limit: hls.js drops an embedded
CEA-608 caption that is cut off by a seek, and the React player seeks at startup to
capture a thumbnail.

### Component Hierarchy

```text
apps/web/src/app/page.tsx
└── components/home/home-stage.tsx: HomeStage
    └── @lightbird/player-react: PlayerErrorBoundary
        └── @lightbird/player-react: LightBirdPlayer (coordinator)
            ├── NowPlaying (top bar)
            ├── PlayerControls
            ├── PlaylistPanel
            ├── VideoOverlay
            ├── SubtitleOverlay
            ├── GestureFeedback
            └── PlayerErrorDisplay
```

### React player shell (December 2026)

Additions to `LightBirdPlayer`. Each new prop is optional and defaults to the
earlier behaviour.

- **Empty state.** `emptyStateIcon`, `emptyStateTitle`,
  `emptyStateDescription` and `emptyStateHint` replace its parts. The two
  actions keep their names, "Open video" and "Open URL", which the CI browser
  scripts and the screen-reader checks rely on. Stable classes:
  `lb-empty-state-content`, `-icon`, `-title`, `-description`, `-actions`,
  `-hint`.
- An image dragged from a web page reports `Files` as well, together with
  `text/html`. The player and the site refuse such a drag instead of offering
  to play it.
- **Drag and drop** (`hooks/use-file-drop.ts`). Video and subtitle files can be
  dropped anywhere on the player. The overlay (`lb-drop-overlay`) says "Drop to
  play" or "Drop to add". A drop of subtitles only loads them for the current
  video. Each drop is announced, and everything it does has a button too.
- **Top bar** (`lb-topbar`, `now-playing.tsx`). Shows "Now playing", the title
  without its extension, and the extension as a tag (`utils/media-name.ts`),
  then a round Close video button and, in a narrow player, the playlist button
  (`lb-playlist-trigger`, name "Playlist (N)"). It fades with the controls.
- **Close video** unloads the current item and keeps the playlist. Focus moves
  to Open video and "Video closed" is announced. Closing goes through
  `unloadVideo()`, which calls `releasePlayer()`, empties the element and
  dispatches a `pause` event so state that follows the video resets. Replacing
  one video with another calls `releasePlayer()` only. Cancel on the loading
  screen closes the same way, and a load that finishes after it is ignored.
- **Starting a stream.** A stream added while nothing is open and a stream
  picked from the playlist share one `startStream` path, so an HLS address
  goes through `createVideoPlayer` (hls.js) whether it was typed into the URL
  field, imported from an M3U file or selected later.
- **Touch.** A finger or pen tip on the picture wakes faded bars in the click
  handler, and only when the click lands on the video element. Waking on
  `pointerup` let the same tap press the Close video button it had just shown.
- **Focus handoffs.** Open video activated from the keyboard moves focus to
  Play once the video replaces the empty state. A playlist sheet that closes
  after its opener was removed sends focus to the top-bar playlist button, or
  to Open video. An accepted drop blurs a control outside the player.
- **Shortcut dialog.** A binding is captured with its Ctrl, Shift and Alt
  modifiers; a modifier pressed alone and Meta combinations are ignored, and
  Escape during a capture ends only the capture.
- Transitions name their properties (`filter` and `transform` on the video,
  `height` on slider tracks). `transition-all` made the first frame flash.
- `hideEmptyPlaylist` keeps the playlist out of the way while no video is open.
  An empty playlist hides the sidebar and its button. Opening a video opens the
  sidebar, closing the video folds it to its strip, and removing the last item
  hides it again with focus on Open video. The sidebar root carries
  `data-state` (`open`, `collapsed` or `hidden`). `onCurrentItemChange` reports
  the current item, or `null`.
- `PlaylistPanel` gained `hideWhenEmpty` and `PlayerControls` gained
  `onVisibilityChange`. `LightBirdPlayerProps` is exported.
- Behaviour that changed on purpose: removing the current playlist item closes
  the video, Cancel on the loading screen closes it too, and N and P do
  nothing while no video is open.
- **Torrents**: Close video on a torrent item, or removing the last torrent
  item, stops the torrent and drops its items. A second magnet link replaces
  the first one's items. Torrent items are never written to localStorage.
- **Unplayable items** are skipped for one pass over the playlist at most
  (`failedInARowRef`). A user action or loaded data resets the count.
- A video may report `duration = Infinity` (live streams, browser
  recordings). Anything that formats or divides by a duration must check
  `Number.isFinite`.
- Playback state also follows `emptied`: replacing the source fires no
  `pause`. Progress is saved from the last reported position, not read from
  the element, which may already hold the next source.
- `openAddedFile()` opens a file after its length is known. Two additions can
  finish in either order, so it finds the item by id.

### React Hooks (@lightbird/core/react)

| Hook | Responsibility |
|---|---|
| `use-video-playback.ts` | Play/pause/seek/volume/rate/loop + video events |
| `use-video-filters.ts` | Brightness/contrast/saturation/hue/zoom + rAF-batched CSS |
| `use-subtitles.ts` | Subtitle management with onError/onSuccess callbacks |
| `use-playlist.ts` | Playlist state, file parsing, reorder, localStorage persistence |
| `use-keyboard-shortcuts.ts` | Keyboard event binding, optionally scoped to the player root |
| `use-fullscreen.ts` | Fullscreen enter/exit/detect |
| `use-progress-persistence.ts` | localStorage save (debounced 5s) and restore |
| `use-media-session.ts` | MediaSession API: metadata, hardware key handlers |
| `use-picture-in-picture.ts` | PiP enter/exit/toggle/detect |
| `use-video-info.ts` | Video metadata extraction |
| `use-chapters.ts` | Chapter navigation from MKV metadata. Chapters arrive after the player is in its ref, so the hook reads them again on `loadedmetadata` and when `tracksReady` resolves |
| `use-magnet.ts` | Magnet link → torrent metadata → playlist items |
| `use-seek-preview.ts` | Seek-bar hover thumbnail previews via an offscreen video |
| `use-ab-loop.ts` | A-B loop: repeat playback between two user-set points |
| `use-touch-gestures.ts` | Mobile touch gestures: double-tap seek, swipe volume/brightness |
| `use-subtitle-search.ts` | Online subtitle search: video hash → provider query → download |

---

### Magnet Link Player (WebTorrent)

Magnet links are streamed in-browser via BitTorrent — no server required:

- `magnet-player.ts` — `WebTorrent` client singleton + a service worker
  (`apps/web/public/webtorrent-sw.js`, copied from `node_modules/webtorrent`
  by `apps/web/scripts/copy-webtorrent-sw.js` on `prebuild`/`predev`). The SW
  intercepts fetches and streams torrent pieces progressively into `<video>`.
- `use-magnet.ts` — adds a torrent, waits for metadata, returns one
  `PlaylistItem` per streamable video file (`type: 'stream'`, `source:
  'torrent'`). `createPlayer(url)` gives the player for such an item.
- `players/torrent-player.ts` — the browser plays the service worker's URL, and
  the media engine reads the same pieces (`TorrentSource`) for embedded
  subtitles, chapters and Dolby/DTS sound. WebTorrent lives in the page, so the
  engine's worker asks the page for bytes (`ask`/`bytes`/`drop` messages,
  `RemoteSource`). `.srt` and `.vtt` files of the torrent are matched to a video
  by `torrent-subtitles.ts`. Not possible yet: changing the audio track while
  the browser plays the sound itself, and `.ass` subtitle files.
- The wait is shown on the video surface: `TorrentLoading` (connecting → file
  list → buffering, a notice after 12 s without peers, failures),
  `BufferingIndicator` when playback runs dry, `TorrentStats` in the top bar.
  The last two states come from the [load state](#load-state-issue-180).
  A torrent is never made to seek for a picture: the artwork is taken in passing
  at 5 s, and the seek bar has no previews until the file is complete.
  Any other video seeks to 5 s for it as it opens, and back unless the viewer has
  moved it by then (`captureVideoThumbnail`).
  With another video open, only the playlist panel shows the progress. Browsers
  reach WebRTC peers only, so a link with `udp://` trackers alone often finds
  nobody. `addMagnet` gives up after a minute without any peer.
- Only the file that is open downloads (the torrent is added with `deselect`).
  `TorrentStatus.progress` is the progress of that file.
- `torrent-storage.ts` — WebTorrent keeps the pieces in the site's private
  storage (OPFS), one folder per torrent. The last 10 videos stay
  (`KEPT_FILES`, listed in localStorage `lightbird-torrent-files`), the 11th
  removes the oldest one, and older ones go earlier when space is short. Pieces
  shared with a kept video stay. A Web Lock per torrent protects one that
  another tab has open. Without OPFS the data is in memory.
- `save-torrent-file.ts` — `useMagnet().saveFile` writes a video to a place the
  viewer chooses (`showSaveFilePicker`), or hands the complete file to the
  browser as a download where that dialog is missing (Firefox, Safari, Brave).
  That download is a blob made of the piece files in OPFS. The stream URL does
  not work for it: downloads skip the service worker and get a 404 page.
- `apps/web/src/lib/clear-old-downloads.ts` — removes once what versions before
  this rule left in the storage of lightbird.app.
- Streams that are not HLS have a subtitle manager too, so subtitles can be
  added to them. Added subtitles get ids from 1000 on and stay when the tracks
  of the video arrive later.
- A torrent has no stall detection: reloading the element every 5 s dropped
  what a slow torrent had buffered.
- The client is imported from `webtorrent/dist/webtorrent.min.js`, the browser
  bundle that webtorrent publishes. The main entry of webtorrent imports Node
  modules: up to 3.0.3 it broke the build of apps on webpack 5 and Vite 5 to 7,
  and on Vite 8 it built but opening a magnet link threw `process is not
  defined`. Do not import `webtorrent` itself except for its types.
- Gated behind the `magnet-link-enabled` OpenFeature flag (see below); a
  one-time legal disclaimer is shown before first use.

### Feature Flags (OpenFeature)

- `feature-flags.ts` — initialises OpenFeature with the Unleash Web provider
  (`NEXT_PUBLIC_UNLEASH_URL` / `NEXT_PUBLIC_UNLEASH_CLIENT_KEY`). Missing
  credentials warn and fall back to flag defaults.
- `feature-flags-provider.tsx` (`@lightbird/player-react`) — wraps the app so
  `useBooleanFlagValue` hooks resolve. The magnet UI is hidden when the flag
  is off.

### Web app design (December 2026)

The site was redesigned in one pass. What later work should keep:

- **Shell** (`app/layout.tsx`): skip link, `BackgroundScene`, `SiteNav`, the
  page, `SiteFooter`. The layout imports every hand-written stylesheet
  (`globals.css`, `home.css`, `docs/docs.css`); each scopes its rules to its
  page. A stylesheet imported by a route is preloaded with every prefetch of
  that route and then reported as unused. Unknown addresses get
  `app/not-found.tsx` inside the same shell, with `noindex`. Island links and
  the `BrandLockup` home link prefetch on hover or focus, not on sight. `SiteNav` is a floating island with Home, Playground,
  Docs and About (`/#about`). No page shows a version number. GitHub is linked
  from the About card on the home page only, and `/docs` keeps one npm link.
  The footer carries the five discovery links that `scripts/check-seo.cjs`
  expects on every page.
- **Tokens and type** (`globals.css`, `tailwind.config.ts`): ground `#07090C`,
  hairline borders, brand `#1A9BFF`. Geist for text, Geist Mono for code and
  labels, Orbitron for the LIGHTBIRD wordmark only. Fonts come from
  `next/font`, because the site's COEP header blocks an external font host.
  The player reads the same tokens, so a token change restyles the player.
  Arbitrary `duration-[…]` classes generate nothing here (they clash with
  tailwindcss-animate); write `[transition-duration:…]`. A `max-[…rem]:`
  variant also generates nothing and removes the `max-[…px]:` rules beside it;
  write `[@media(max-width:…rem)]:`. `globals.css` also holds the print rules,
  the forced-colours block, the no-script rules, the `.page-title` and
  `.section-title` recipes and the `mark-float` keyframe. Hover styles sit
  under `@media (hover: hover)`.
- **Background scene**: `lib/flock.ts` is the simulation, with no rendering in
  it; `components/background-scene/*` draws it with plain WebGL 2 in one instanced
  draw call, loaded when the browser is idle. 80 logo icons from 768px wide,
  48 below. Icons never overlap, and an element with `data-scene-keeper`
  (the hero logo, the guide mark) keeps them away. The icon under the pointer
  glows, except behind text marked `data-scene-quiet`. Under reduced motion
  it is drawn once and stays still. The scene measures the page when it
  scrolls, changes or is resized, and otherwise at most every 250 ms. It draws
  no more often than every 10 ms, so a 120 Hz screen draws every second frame.
  A browser that would draw it in software gets no scene
  (`failIfMajorPerformanceCaveat`).
- **Home** (`components/home/*`): `HomeStage` is one viewport tall and holds
  the real player; the hero is the player's empty state, passed through the
  `emptyState*` props, with `hideEmptyPlaylist`. While a video has the stage,
  `<html data-focus-mode="true">` hides the island and fades the scene. The
  rule is the pure `stageHasFocus()` in `stage-focus.ts`: a video is open and
  at least half the stage is on screen; on a touch-only device also only while
  the video plays, because a swipe on the picture does not scroll. The page's
  single `h1` is in the Introduction section below the stage.
- **Shared pieces**: `PageIntro` (breadcrumb and the page's `h1`, with a
  `size` prop), `Card`, `CodeBlock` (with `flush`) and `HighlightedCode`,
  `ShellCommand`, `CopyButton`, `ButtonLink`, `Reveal`, `BrandLockup`,
  `LightBirdLogo`, `components/icons.tsx` (the one icon file),
  `components/inline-link.ts`, `components/new-tab.tsx`, `lib/tab-keys.ts` for
  tab lists, `lib/use-sliding-highlight.ts` (one hook for the four sliding
  pills), `lib/use-on-screen.ts`, and `packageNames` and `packageUrl()` in
  `lib/site.ts`. Test helpers live in `apps/web/test-utils`.
- **Docs** (`app/docs/*`, `components/docs/*`): a rail on wide screens and an
  "On this page" control on narrow ones (`docs-nav.tsx`, logic in `toc.ts`).
  Section ids are unchanged. The hook count is derived from the API reference,
  and a test fails when a figure in the bundle size table is 1 KB or more from
  the built entry. The React samples wrap the player in
  `FeatureFlagsProvider`, without which it does not render.
- **Guides** (`app/[guide]/*`, `components/guide/*`, content in
  `content/guides.ts`): each code sample carries a caption, and the questions
  section keeps its `#questions` anchor.
- **CI browser scripts** now also check the shell: the island does not cover
  the player's actions, focus mode while playing, Close video, no control cut
  off at 200% text, the skip link, keys that belong to the page, and axe on
  the home page and a guide.
- **`HistorySync`** hands history entries made by plain `#` links to the
  router, without which Back changes the address and not the page, and turns
  smooth scrolling off while Back or Forward restores a position.
- **`FileDropGuard`** refuses a file dropped outside the player on every page;
  the browser would open it in place of the site.

### Interactive Playground (`/playground`, issue #55)

`apps/web/src/app/playground/` adds a client-side playground that drives library
adoption — load a video, tweak options, copy a snippet:

- `components/playground/*` — `Workbench` holds the integration-target switch
  (React / Web Component), the preview, the options panel and the install and
  code card with copy buttons. The **Web Component** target loads a dropped
  file or a sample into a live `<lightbird-player>` and applies each option at
  once; local files preview via an object URL while the snippet shows a
  placeholder address. It opens with no video, and the samples are HLS streams
  that play under the site's cross-origin isolation. The **React** target
  renders the zero-config `<LightBirdPlayer />` drop-in. The playground opens
  on the Web Component, because its options change a live player.
- `src/lib/playground-snippet.ts` — pure, unit-tested snippet generator matching
  the real APIs: the React drop-in takes no props; the Web Component emits only
  its supported attributes. Tested in
  `apps/web/__tests__/playground-snippet.test.ts`.
- `apps/web` now carries its own ts-jest setup (`jest.config.ts` + jest devDeps)
  so it joins `pnpm turbo test`. Linked from the landing-page header and the docs
  hero.

---

## Test Suite

Tests are per-package using ts-jest. Run with:

```bash
pnpm turbo test         # all tests
pnpm test --filter @lightbird/core  # core only
pnpm test --filter @lightbird/player-react  # UI only
```

Test locations:
- `packages/lightbird/__tests__/` — library and hook tests (45 suites)
- `packages/ui/__tests__/` — component tests (26 suites); shared test helpers
  live in `packages/ui/test-utils/`
- `apps/web/__tests__/` — web-app tests (34 suites): pure logic (the flock
  simulation, the playground snippet generator, the subtitle proxy helper) and
  component tests of the pages. Files named `*-browser.test.tsx` run in jsdom

Shared setup: `jest.setup.ts` (root)

### The Test workflow

`.github/workflows/test.yml` runs its checks in parallel jobs: `packages` (complete build, package
checks, typecheck), `consumers` (the built packages in Chromium and in plain webpack, Vite and Next.js
apps), `unit` (all Jest suites) and the `browser` jobs (production site).
The branch rules require the check named `test`. That job runs last and passes only when
every other job succeeded, so a new job has to be added to its `needs`.

- The workflow takes as long as its slowest job. A job needs most of a minute before its checks start, so none
  should have more than about 45 seconds of checks. New checks go into the shortest job. Add a job only when
  none has room: GitHub runs 20 jobs of an account at a time, and the rest waits.
- `.github/actions/setup` installs the dependencies and restores the package and site
  builds of identical sources. Only builds are kept between runs. Test results are not,
  because some tests read files of other packages that Turbo does not track. The release
  workflow uses no cache.
- A build input outside its package must be in `turbo.json` and in the cache key of the
  setup action.
- The browser jobs build the site without file traces (`SKIP_BUILD_TRACES`), which only a
  deployment reads. Only `packages` checks types and writes declarations, and only its build is kept:
  `SKIP_BUILD_TYPES` leaves both out of the site and the packages. Turbo does not see that variable, so
  do not set it where a build is kept or published. The compiler cache of Next.js is kept once for
  each lockfile and `next.config.ts`.
- `.github/actions/ffmpeg` keeps the Ubuntu packages of FFmpeg. The mirror once took five minutes for them.
- The browser scripts run independent checks side by side with `scripts/run-checks.cjs`.

### Bundle-size guarantee (issue #54)

The base `@lightbird/core` entry must stay FFmpeg-free and lean:

- `scripts/check-core-bundle.js` audits the built `dist/index.js` / `dist/index.cjs`
  for static `@ffmpeg/*` imports and enforces a gzipped size budget. It counts the chunks that
  `index.js` imports statically: code that a lazy file shares moves there and still loads at startup. CI runs it
  after the build step (`.github/workflows/test.yml`).
- `packages/lightbird/__tests__/bundle-budget.test.ts` asserts the same guarantee
  on the built artifacts as part of `pnpm turbo test` (turbo builds
  `@lightbird/core` before testing it).

### FFmpeg worker in the published package

The FFmpeg worker is a file of its own, `dist/workers/ffmpeg-worker.js`, and the only
built file that imports `@ffmpeg/*` statically. Up to 3.0.3 it was not published at all,
and every webpack or Vite build that imported `@lightbird/core` failed on the missing
file. The web app did not show it, because it compiles the packages from source.

- `src/workers/create-ffmpeg-worker.ts` is the one place that starts the worker. The
  build rewrites its URL for each built file (`packages/lightbird/worker-url.ts`).
- The CommonJS entries have no `import.meta`, and bundlers do not look for workers in
  them. They require the ES module `dist/workers/create-ffmpeg-worker.js` when a worker
  is first needed.
- `scripts/check-package-files.js` fails when a built file of any of the three packages
  points at a file that is not published. CI runs it after the build, and
  `packages/lightbird/__tests__/package-files.test.ts` covers the core package.
- Apps serve the FFmpeg core in the asset folder: the `umd` build with webpack, the `esm`
  build with Vite. The Vite 5 to 7 dev server also needs `@lightbird/core` in
  `optimizeDeps.exclude`. The package README has the steps.

### Builds in apps outside the workspace

The web app compiles the packages from source with its own webpack settings, so it
does not show when the published package needs configuration that its users do not have.
`scripts/check-consumer-builds.js` packs `@lightbird/core` and `@lightbird/player`, installs them in a
temporary app and builds the main and `react` entries and the element with webpack 5 (the core also
with `require`) and Vite 5, 7 and 8, all on default settings. Next.js 15 builds and prerenders a page with the
element, and Node loads the package without a browser. CI runs it after the package build. The webpack
and Vite 8 builds then play an MKV in Chromium without cross-origin isolation, with the asset
folder in another place, and with missing and mismatched files
(`scripts/check-consumer-playback.cjs`). The element plays an MP4 without loading the core, and an MKV, in
the webpack, Vite 8 and Next.js builds. `KEEP_CONSUMER_APP=1` keeps the app.

In a server build, `@ffmpeg/ffmpeg` is a stub with `FFmpeg` alone. Next.js compiles the workers for the server too, so
another name imported from it breaks every Next.js app. The web app only shows a warning, because it compiles the source.

Features that would push the base entry over budget get their own entry point
instead. `@lightbird/core/search` (online subtitle search) was split out for
exactly this reason. **The entry loads 20.73 KB gzip at startup against a 20.75 KB budget**. Until #139 the check counted
`index.js` alone (16 KB budget) and missed about 4 KB of chunks. `HLSPlayer` made room for `DashPlayer`: what
it reads from hls.js is in `players/hls-state.ts`, which loads with hls.js.
`tsup.config.ts` minifies its syntax and white space and leaves names as
written. The published JavaScript carries no source comments:
`packages/lightbird/strip-comments.ts` removes them at build time, so writing one
costs nothing against the budget. It keeps the comments bundlers act on
(`@__PURE__`, `webpackIgnore`, `@vite-ignore`) and licence notices. Editors read
the documentation from the `.d.ts` files, which are not changed.

---

## Improvement Plans (Roadmap)

| # | Plan | Status |
|---|---|---|
| 01 | Test Suite (Jest + RTL) | **DONE** |
| 02 | MKV / FFmpeg.wasm Integration | **DONE** |
| 03 | Refactor `lightbird-player.tsx` | **DONE** |
| 04 | Performance Optimisation | **DONE** |
| 05 | Error Handling & Recovery | **DONE** |
| 06 | Playlist Management (DnD, M3U8) | **DONE** |
| 07 | Advanced Subtitle Support | **DONE** |
| 08 | Keyboard Customisation | **DONE** |
| 09 | Video Info Panel | **DONE** |
| 10 | Codebase Cleanup | **DONE** |
| 11 | MKV Loading UX Improvements | **DONE** |
| 12 | npm Library Extraction | **DONE** |
| 13 | Magnet Link Player (WebTorrent) | **DONE** |
| MS | Media Session API | **DONE** |
| PIP | Picture-in-Picture | **DONE** |
| CH | Chapters & Cue Points | **DONE** |
| HLS | HLS/DASH Adaptive Streaming | In progress ([#48](https://github.com/punyamsingh/lightbird/issues/48)) — HLS-01 `HLSPlayer` **DONE**, HLS-02/03 pending. DASH: issue #139, `DashPlayer` **DONE** for unencrypted streams. Issue #133 (PR #210): `HLSPlayer` reports the requested level apart from the playing one, and the selected audio track, both read from hls.js. `useHlsQuality` exposes `requestedLevel` and `isAuto`. The React and Web Component menus re-sync on manifest, level and audio-track updates, and the Web Component has a quality picker. On native HLS the browser picks the rendition, so the quality menu stays hidden. The audio menu uses the browser's own `audioTracks` list, which Safari has, and `getCapabilities()` reports what the engine in use can select. Not checked on a real device |
| PG | Interactive Playground | **DONE** ([#55](https://github.com/punyamsingh/lightbird/issues/55)) |
| 14 | Online Subtitle Download (VLSub-style) | **DONE** ([#79](https://github.com/punyamsingh/lightbird/issues/79)) |
| 15 | Format Add-ons for the Media Engine | In progress: picture subtitles ([#167](https://github.com/punyamsingh/lightbird/issues/167)) **DONE**, add-on `wmv` ([#163](https://github.com/punyamsingh/lightbird/issues/163)) **DONE**, HEVC not started |

---

## Tech Stack

| Layer | Technology | Version |
|---|---|---|
| Monorepo | pnpm workspaces + Turborepo | pnpm 9, turbo 2 |
| Bundler (packages) | tsup | 8.x |
| Framework (app) | Next.js (App Router) | 15.5.9 |
| UI library | React | 18.3.1 |
| Language | TypeScript | 5.x |
| Styling | Tailwind CSS + ShadCN UI | 3.4.1 |
| Component primitives | Radix UI | various |
| Video processing | FFmpeg.wasm (`@ffmpeg/ffmpeg`) | 0.12.10 |
| Torrent streaming | WebTorrent (`webtorrent`) | 2.8.5 |
| Icons | Lucide React | 0.475.0 |
| Drag-and-drop | @dnd-kit | 6.x/10.x |
| List virtualisation | @tanstack/react-virtual | 3.x |
| Testing | Jest + ts-jest + RTL | Jest 30, RTL 16 |

The playback compatibility suite generates media and serves it over loopback
for Chromium smoke checks and benchmarks. It verifies presented frames
independently of audio-only playback. [Setup and fixture catalog](../tests/media-fixtures/README.md).
The matched playback benchmark runs two Lightbird production builds and pinned
Movi against that corpus. It exports frame-based timings and per-trial evidence.
[Benchmark setup](../tests/media-benchmark/README.md).

---

## Key Architectural Decisions

1. **Monorepo with pnpm + Turborepo** — strict dependency isolation, task caching, correct build ordering
2. **tsup for packages** — ESM + CJS dual output with TypeScript declarations
3. **No Redux/Zustand** — custom hooks for domain-specific state
4. **Client-side only** — all video processing in the browser
5. **Blob URLs** — files loaded via `URL.createObjectURL`, cleaned up on `destroy()`
6. **`"use client"` via tsup banner** — UI package adds directive automatically
7. **useSubtitles onError callback** — decouples hook from toast UI (LightBirdPlayer passes toast callback)
8. **FFmpeg.wasm is zero-cost for native playback** — `@ffmpeg/*` is an optional dependency reached only through a dynamic `import()` (`getFFmpeg`) and the lazily-created Web Worker. The base `@lightbird/core` entry contains no FFmpeg code, so apps that only play MP4/WebM download zero FFmpeg bytes. Enforced by a CI bundle-size budget (`scripts/check-core-bundle.js`). A `@lightbird/core/lite` subpath was evaluated and rejected — the base entry is already FFmpeg-free, so a lite subpath would only shave the small `MKVPlayer` glue while fragmenting the API (issue #54).
9. **React as optional peer dep** — only needed for `@lightbird/core/react` subpath
10. **Docs page server/client islands** — `apps/web/src/app/docs/page.tsx` is a server component holding all static content (prose, tables, API reference, page structure). Only the interactive pieces hydrate as client islands: `DocsNav` (rail, narrow "On this page" control, scroll spy), `InstallTabs` (tabbed install UI), `CopyButton` (inside the server-rendered `CodeBlock`), and `Reveal` (scroll-triggered fade-in)
11. **The home page hero is the player's empty state** — the stage holds the real player from first paint, so opening a file needs no handover between a landing section and a player. The hero is passed in through the player's `emptyState*` props
12. **Background scene split into simulation and rendering** — `lib/flock.ts` does no drawing and is unit-tested; `painter.ts` draws with plain WebGL 2 and no library, loads lazily and is in no first-paint chunk

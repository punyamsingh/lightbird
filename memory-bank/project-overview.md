# LightBird — Project Overview

> **Last updated:** 2026-12-27
> **Branch context:** Plans 01–12 implemented. Project is now a pnpm monorepo publishing three npm packages: `@lightbird/core` (core), `@lightbird/player-react` (styled React components), and `@lightbird/player` (framework-agnostic Web Component). Docs page refactored into a server component with client islands (issue #35). FFmpeg.wasm lazy loading is now guaranteed zero-cost for HTML5-native playback and protected by a CI bundle-size budget (issue #54). Player UX polish added seek-hover thumbnail previews, A-B loop, and mobile touch gestures (issue #57). Online subtitle download (VLSub-style hash matching) added via a new `@lightbird/core/search` entry point plus the repo's first API routes in `apps/web` (issue #79). The React player gained drag and drop, a "Now playing" top bar with Close video, and empty-state options (December 2026).

---

## What is LightBird?

LightBird is a modern, lightweight, browser-based video player built as a **pnpm + Turborepo monorepo**. It publishes three npm packages while keeping the web app at lightbird.vercel.app functional. Its core value proposition is playing a wide range of video formats directly in the browser without server-side transcoding, including MKV files via FFmpeg.wasm.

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
  Space and named keys compare Shift exactly.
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
- The Play button announces through the status region, because VoiceOver does
  not read a focused button's new name.
- WebKit cannot play the WebM sample. `responsive.mp4` is the same clip for it.

Still open: checks in Safari itself, and the announcements the sample video
cannot exercise (chapters, fullscreen, quality, audio tracks). ASS/SSA canvas
rendering is documented as visual only.

---

## Architecture

### Monorepo Structure

```text
apps/web/          — Next.js app (lightbird.vercel.app)
packages/lightbird/ — Core library (npm: @lightbird/core)
packages/ui/        — UI components (npm: @lightbird/player-react)
```

### Player System

| Player | Handles | Implementation |
|---|---|---|
| `SimplePlayer` | MP4, WebM, AVI, MOV, WMV, FLV, OGV | Native HTML5 `<video>` element |
| `MKVPlayer` | MKV | Single-threaded FFmpeg.wasm core in a Web Worker — probes, remuxes to MP4, extracts subtitles |
| `HLSPlayer` | HLS `.m3u8` adaptive streams | `hls.js` (lazy dynamic import), or native HLS on Safari |

The factory function `createVideoPlayer(source)` in `packages/lightbird/src/video-processor.ts` selects the right player. It accepts a `File` (MP4/MKV/etc., routed by format detection) or an HLS `.m3u8` URL string (routed to `HLSPlayer`); other URL strings throw.

The [browser support matrix](https://lightbird.vercel.app/docs#browser-support)
records feature availability and the cross-origin isolation requirements for
multithreaded FFmpeg integrations.

### Component Hierarchy

```text
apps/web/src/app/page.tsx
└── @lightbird/player-react: PlayerErrorBoundary
    └── @lightbird/player-react: LightBirdPlayer (coordinator)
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
| `use-chapters.ts` | Chapter navigation from MKV metadata |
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
  'torrent'`). Torrent items reuse the existing stream-loading path.
- Gated behind the `magnet-link-enabled` OpenFeature flag (see below); a
  one-time legal disclaimer is shown before first use.

### Feature Flags (OpenFeature)

- `feature-flags.ts` — initialises OpenFeature with the Unleash Web provider
  (`NEXT_PUBLIC_UNLEASH_URL` / `NEXT_PUBLIC_UNLEASH_CLIENT_KEY`). Missing
  credentials warn and fall back to flag defaults.
- `feature-flags-provider.tsx` (`@lightbird/player-react`) — wraps the app so
  `useBooleanFlagValue` hooks resolve. The magnet UI is hidden when the flag
  is off.

### Interactive Playground (`/playground`, issue #55)

`apps/web/src/app/playground/` adds a client-side playground that drives library
adoption — load a video, tweak options, copy a snippet:

- `playground.tsx` — integration-target tabs (React / Web Component) plus a live
  install + code panel with copy buttons. The **Web Component** tab drops/sample-
  loads a video into a live `<lightbird-player>` (created imperatively once the
  `@lightbird/player` package auto-registers) and toggles `controls` / `autoplay`
  / `muted` / `poster` with immediate effect; local files preview via an object
  URL while the snippet shows a CDN placeholder. The **React** tab renders the
  zero-config `<LightBirdPlayer />` drop-in.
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
- `packages/lightbird/__tests__/` — library and hook tests (42 suites)
- `packages/ui/__tests__/` — component tests (26 suites); shared test helpers
  live in `packages/ui/test-utils/`
- `apps/web/__tests__/` — web-app unit tests (2 files), covering framework-agnostic
  app logic such as the playground snippet generator and the subtitle proxy helper

Shared setup: `jest.setup.ts` (root)

### Bundle-size guarantee (issue #54)

The base `@lightbird/core` entry must stay FFmpeg-free and lean:

- `scripts/check-core-bundle.js` audits the built `dist/index.js` / `dist/index.cjs`
  for static `@ffmpeg/*` imports and enforces a gzipped size budget. CI runs it
  after the build step (`.github/workflows/test.yml`).
- `packages/lightbird/__tests__/bundle-budget.test.ts` asserts the same guarantee
  on the built artifacts as part of `pnpm turbo test` (turbo builds
  `@lightbird/core` before testing it).

Features that would push the base entry over budget get their own entry point
instead. `@lightbird/core/search` (online subtitle search) was split out for
exactly this reason. **Current headroom is ~0.30 KB gzip** — assume the next
addition to the base entry needs the same treatment.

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
| HLS | HLS/DASH Adaptive Streaming | In progress ([#48](https://github.com/punyamsingh/lightbird/issues/48)) — HLS-01 `HLSPlayer` **DONE**, HLS-02/03 pending |
| PG | Interactive Playground | **DONE** ([#55](https://github.com/punyamsingh/lightbird/issues/55)) |
| 14 | Online Subtitle Download (VLSub-style) | **DONE** ([#79](https://github.com/punyamsingh/lightbird/issues/79)) |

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
10. **Docs page server/client islands** — `apps/web/src/app/docs/page.tsx` is a server component holding all static content (prose, tables, API reference, page structure). Only four interactive pieces hydrate as client islands: `DocsNav` (sidebar + mobile nav + scroll spy), `CodeBlock` (copy-to-clipboard), `InstallTabs` (tabbed install UI), and `FadeSection` (scroll-triggered fade-in)

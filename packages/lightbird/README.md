# @lightbird/core

Client-side video player engine for the browser. Plays MKV, MP4, WebM, AVI, and more — with full subtitle, audio track, and chapter support. No server required.

**[Documentation](https://lightbird.app/docs)** | **[Live Demo](https://lightbird.app)** | **[GitHub](https://github.com/punyamsingh/lightbird)**

## Requirements

See the [browser support matrix](https://lightbird.app/docs#browser-support)
for browser versions, media codecs, and FFmpeg.wasm requirements.

## Install

```bash
npm install @lightbird/core
```

## Quick Start

```ts
import { createVideoPlayer } from '@lightbird/core'

const player = createVideoPlayer(file)
await player.initialize(videoElement)
```

### MKV and Dolby setup

LightBird's media engine lists the tracks of an MKV file and plays audio that the browser
cannot decode, such as Dolby AC-3 and E-AC-3, DTS and TrueHD, in MKV, MP4 and MOV files.
It also decodes DivX, Xvid, MPEG-1 and MPEG-2 video, which browsers do not, and plays H.264 from
AVI, FLV and MPEG transport stream files (`.ts`, `.mts`, `.m2ts`). `.mpg` and `.vob` files play too.
When the browser does not read MKV files but can decode the video, the engine hands it the
original video in small pieces while it plays. FFmpeg.wasm converts the whole file to MP4
only where that does not work. Both run in
web workers that ship with this package, and webpack 5 and Vite bundle them with no extra
configuration for production. They need no cross-origin isolation. Three things are up to
your app:

- **Serve the media engine.** Copy the files in `node_modules/@lightbird/core/dist/engine`
  to `/ffmpeg` on your own origin, and again after each update of the package. Without
  them, FFmpeg.wasm lists the tracks, reads the subtitles and converts every MKV that the
  browser does not read, and audio that the
  browser cannot decode is silent until another track is selected.
- **Serve the FFmpeg core.** Put `ffmpeg-core.js` and `ffmpeg-core.wasm` in the same
  folder. Copy both files from
  `@ffmpeg/core`: from `dist/umd` with webpack or Next.js, from `dist/esm` with Vite.
- **Vite 5 to 7, dev server only.** Dependency pre-bundling moves the package away
  from its workers, so leave it out:

  ```js
  // vite.config.js
  export default {
    optimizeDeps: { exclude: ['@lightbird/core'] },
  }
  ```

To use another folder, set it before a video is opened. With the version in its name,
browsers can keep the files for good (`Cache-Control: public, max-age=31536000, immutable`):

```ts
import { configureLightBird } from '@lightbird/core'

configureLightBird({ assetBase: '/player-files/3.18.0' })
```

A file that is missing, or that does not fit the others or this version of the package, is named
in `detail.asset` of the `worker_asset` error. When FFmpeg.wasm can take over from the media
engine, playback goes on and the message goes to the console. Sizes, coverage and licenses of
all files are in [Media engine files](https://github.com/punyamsingh/lightbird/blob/release/docs/media-assets.md).

### Magnet links

Magnet links are streamed by WebTorrent, which loads when the first one is opened and
needs no bundler configuration. Its service worker must come from your own origin: copy
`dist/sw.min.js` of the `webtorrent` package to `/webtorrent-sw.js`.

`useMagnet().createPlayer(url)` returns the player for a file of the active torrent. It
reads the tracks inside the file with the media engine while the file downloads. Only the
file that is open downloads, and `torrentStatus.progress` is the progress of that file.

`torrentStatus` also covers the wait before that: `torrentName` is the name in the link until
the torrent has loaded, and `numPeers` counts who is connected. `addMagnet` gives up when
nobody has been connected for a minute. A torrent that breaks off later sets the status to
`error`.

The data goes to the browser's private storage for your site (OPFS), not to the Downloads
folder. The last 10 videos stay there, so opening one again needs no new download. The 11th
removes the oldest one, and older ones go earlier when the space runs out. A browser without
this storage keeps the data in memory until the torrent is stopped.

`useMagnet().saveFile(url, { signal, onProgress })` saves a video as a normal file. The viewer
chooses the place where the browser allows it (`saved`). Elsewhere the browser downloads the
complete video (`downloading`). A link to the item's URL cannot do this, because downloads do
not pass through a service worker. Call it from a click.

### React Hooks

```tsx
import { useVideoPlayback, useSubtitles } from '@lightbird/core/react'

const { isPlaying, togglePlay, seek } = useVideoPlayback(videoRef)
```

### Load state

`LoadStateTracker` from `@lightbird/core/load-state` tells what a video waits for. It is what both LightBird
players use. Short waits stay hidden, so a loading screen does not flash:

```ts
import { createVideoPlayer, describePlaybackError } from '@lightbird/core';
import { LOAD_STAGE_TEXT, LoadStateTracker } from '@lightbird/core/load-state';

const tracker = new LoadStateTracker();
tracker.observe(video);
tracker.subscribe(({ stage, visible, progress, error }) => {
  status.textContent = error ? error.message : visible ? LOAD_STAGE_TEXT[stage] ?? '' : '';
});

tracker.start();
const player = createVideoPlayer(file, [], (progress) => tracker.setProgress(progress));
player.initialize(video).then(
  () => tracker.attached(),
  (error) => tracker.fail(describePlaybackError(error, 'decode', 'mkv')),
);
```

In React, `useLoadState(videoRef, { delay })` returns the `state` and the `tracker`. Both are experimental. See the
[public API](https://github.com/punyamsingh/lightbird/blob/release/docs/public-api.md#load-state).

### Playback diagnostics

Opt-in and experimental. `PlaybackDiagnostics` records startup, stalls, seeks, dropped frames, quality and
engine changes, and errors. Nothing is sent anywhere unless you do it in `onEvent`, and a recording holds
no addresses, file names or error text.

```ts
import { PlaybackDiagnostics } from '@lightbird/core/diagnostics';

const diagnostics = new PlaybackDiagnostics({ onEvent: (event) => console.log(event.type, event.at) });
diagnostics.start(video, { player, backend: 'mkv' }); // before initialize()
await player.initialize(video);

const report = JSON.stringify(diagnostics.export());
diagnostics.end(); // before player.destroy()
```

See the [public API](https://github.com/punyamsingh/lightbird/blob/release/docs/public-api.md#playback-diagnostics)
for the metrics and why one can be missing.

### MPEG-DASH

An `.mpd` URL plays through [Shaka Player](https://github.com/shaka-project/shaka-player). It loads with the
first such stream (about 200 KB gzip) and needs no setup. Set the type for an address that does not show it.
Without a type, `prepareVideoPlayer` asks the server.

```ts
const player = createVideoPlayer('https://media.example.com/film', [], undefined, { type: 'dash' });
player.onMetadataChange?.(() => console.log(player.getQualityLevels?.()));
await player.initialize(video);
```

Quality, audio tracks, subtitles, the live window, request policies and renewed addresses work as they do for HLS.

What plays:

- Unencrypted streams of the ISO BMFF (fragmented MP4) profiles `isoff-live` and `isoff-on-demand`, as a
  recording or live, with the codecs that the browser decodes. The audio can be separate from the video.
- WebVTT subtitles, as a file for each language. Forced subtitles show as with HLS.
- A live stream waits 20 seconds for a server that is away before it ends with an error.

What does not:

- Protected streams fail with `unsupported`. DRM is not available yet.
- Browsers without Media Source Extensions, such as iOS before 17.1.
- The LCEVC enhancement. Streams with it play in the resolution of their base layer. The
  [evaluation](https://github.com/punyamsingh/lightbird/blob/release/tests/lcevc/README.md) says why.

These streams are checked in Chromium (`pnpm test:dash`, in CI) and, by hand, in Edge: set
`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its program for that run. Other browsers with Media Source Extensions
should play them, but have not been tested.

### Smooth Streaming

Microsoft Smooth Streaming does not play. Its manifests are recognized by their content, their MIME type
(`application/vnd.ms-sstr+xml`) or an address that ends in `.ism/Manifest` or `.isml/Manifest`. The players and
`prepareVideoPlayer` then fail with the code `unsupported`, and a message that names Smooth Streaming and asks for the
HLS or DASH address. `createVideoPlayer` asks no server, so there the browser reports an error of its own.

Servers of Smooth Streaming usually send the same video as HLS or DASH too. Use that address:

| Server | HLS | DASH |
| --- | --- | --- |
| Address forms of Azure Media Services | `film.ism/manifest(format=m3u8-cmaf)` | `film.ism/manifest(format=mpd-time-cmaf)` |
| Unified Streaming | `film.ism/.m3u8` | `film.ism/.mpd` |

The [evaluation](https://github.com/punyamsingh/lightbird/blob/release/tests/smooth-streaming/README.md) says what
was tested and why no engine for it is included.

### Headers and credentials

Media that needs a token or cookies gets them from a request policy. It says which origins may
have them, for which requests. `headers` can be a function, which runs for every request.

```ts
import { prepareVideoPlayer, type MediaRequestPolicy } from '@lightbird/core';

const requests: MediaRequestPolicy = {
  rules: [{
    origins: ['https://media.example.com'],
    kinds: ['manifest', 'key'],
    headers: async () => ({ Authorization: `Bearer ${await getToken()}` }),
  }],
};
const player = await prepareVideoPlayer('https://media.example.com/live.m3u8', { requests });
await player.initialize(video);
```

`createVideoPlayer` takes it in its fourth argument, `LightBirdPlayer` as the `requests` prop, and
`<lightbird-player>` as the `requests` property.

What to know:

- The first rule that matches the exact origin and the kind of a request applies. A request without
  a rule keeps the browser's defaults. The kinds are `probe`, `media`, `manifest`, `segment`,
  `key` and `text` (subtitles). Leave `kinds` out to cover all of them.
- The media server has to allow your site, the headers, and credentials if you use them, in its
  CORS answer. Browsers do not let a page set some headers, such as `Cookie`.
- A redirect fails with `redirect_blocked` when the request has headers or the credentials
  `include`, because the browser would pass them on. `followRedirects: true` allows it.
- An MP4 or WebM URL, and HLS in a browser without Media Source Extensions, are loaded by the
  browser. It can send cookies (`credentials: 'include'`), but no headers: a rule with headers
  fails with `headers_unsupported`. Its redirects cannot be blocked either, and `omit` does not keep
  cookies from your page's own origin. The policy is read when the video is opened, so open it again
  to change its access.
- `authorization` stands for HTTP 401 and 403, and for a `headers` function that fails. `cors`
  means that the server does not allow the request. Where the browser hides the reason, as on a
  cross-origin isolated page, the code is `unreadable` and the server may also be down. Errors and
  the diagnostics export never contain addresses or header values.

### Addresses that expire

A signed address can expire while its video plays. `renewSource` lets your site give a new one.
Playback goes on with the same position, speed, quality, audio track and subtitle.

```ts
const player = await prepareVideoPlayer(url, {
  mediaId: 'film-42',
  renewSource: async ({ mediaId, signal }) => {
    const response = await fetch(`/api/media/${mediaId}/url`, { signal });
    return response.ok ? (await response.json()).url : null;
  },
});
await player.initialize(video);
```

`createVideoPlayer` takes both in its fourth argument, `LightBirdPlayer` has the `renewSource` prop, and
`<lightbird-player>` has the `renewSource` property and the `media-id` attribute.

When it is called:

- After a request got HTTP 401, 403 or 410, and after one whose status the browser hides. That is often
  the case for native playback, and when a server refuses without CORS headers. `error` says what is
  known. An MKV that is read [in parts](https://github.com/punyamsingh/lightbird/blob/release/docs/media-assets.md#an-mkv-on-a-server)
  asks while it plays. One that has to be downloaded first can expire only then, and there only a 401
  or 403 counts.
- Once at a time for each video, whatever number of requests failed. Several players ask separately.
- At most twice in a row. The count starts again when an address has worked for 30 seconds.

What to return:

- The new address of the same media, in the same format. A redirect is fine. It can be on another origin,
  which then needs its own rule in a [request policy](#headers-and-credentials).
- `null` when the viewer has no access any more. The player shows the original error.
- An error, or no answer within 15 seconds, also shows the original error, but the viewer can retry.
  A retry starts with the first address and asks you again.

Give the format of addresses that do not show it, such as `/live/channel`: `type` in core, `sourceType` in React,
`source-type` on the element. Otherwise the player has to read the address to find out, and cannot if it has
expired before it is opened.

An answer is ignored once the viewer has opened something else. `signal` is aborted then.

To change the address before it expires, call `player.renew?.(newUrl)`. It replaces a request that is
still waiting for an answer. Only players of a URL have it.

A live stream goes on at the live edge when the viewer was there. Otherwise it goes back to the same
moment, by `EXT-X-PROGRAM-DATE-TIME` or by the distance to the live edge, or to the start of the live
window when that moment is gone.

`mediaId` only names the media for your site. `renewSource` gets the address that stopped working. Errors
and the diagnostics export never contain addresses.

For the server side, see the [example for private media](https://github.com/punyamsingh/lightbird/blob/release/examples/private-media/README.md).
It signs files and HLS streams in a private S3 bucket for the user who is signed in, and says which protection that gives.

### Full UI Component

```bash
npm install @lightbird/core @lightbird/player-react
```

```tsx
import { LightBirdPlayer } from '@lightbird/player-react'

<LightBirdPlayer />
```

## Features

- **MKV playback** — By the browser, piece by piece through the media engine, or converted by FFmpeg.wasm
- **AVI, FLV, TS, M2TS and MPG playback** — H.264, DivX/Xvid and MPEG-1/2 video, without converting the file.
  [What plays where](https://github.com/punyamsingh/lightbird/blob/release/docs/media-assets.md#what-plays-where)
- **Subtitles** — SRT, VTT, ASS/SSA with encoding detection and sync offset, and the
  text subtitles inside MKV and MP4 files with their ASS styles
- **Audio tracks** — Multi-track switching for MKV
- **Chapters** — Auto-extraction, seek bar markers, navigation
- **Playlist** — Drag-and-drop, M3U8 import/export
- **More** — PiP, Media Session, keyboard shortcuts, video filters, screenshots

### Caption settings

Both players let viewers change how subtitles look, where they sit, and when they show.
`@lightbird/core/captions` has the same for your own player. It is experimental.

```ts
import { CaptionSettings, CaptionView } from '@lightbird/core/captions'

const settings = new CaptionSettings()
const view = new CaptionView(layer, video, settings) // `layer` is an element over the video
settings.setMedia(file)
settings.setTrack({ name: 'English' })
view.show(track) // a text track with the mode 'hidden'

settings.setOffset(-0.5) // half a second earlier, kept for this subtitle of this video
settings.update({ look: 'yellow-on-black', size: 150 }) // kept for every video
```

See [Caption settings](../../docs/public-api.md#caption-settings) for what is stored and how
the settings compose with ASS styles and WebVTT positions.

### Styled and picture subtitles inside a file

`getSubtitles()` lists the tracks inside a file. An MP4 lists them a moment after it can
play, and then calls `onMetadataChange`. A track with the format `ass` has styles, and one
with `picture: true` is stored as pictures, as on Blu-ray, DVD and television. Give the
player a canvas that covers the video to have them drawn:

```ts
player.setSubtitleCanvas?.(canvas)
await player.switchSubtitle('1')
```

The cues are also in a hidden `<track>` as plain text, with the same times. The canvas gets
that text as its accessible name, so do not show the text of such a track as well.

- Drawn: position, alignment, margins, line breaks, rotation, fonts, colours, outline,
  shadow and boxes.
- Not drawn: animations, which stand still, and vector drawings, clips and blur.
- Fonts attached to an MKV are not loaded. A font that the page or the device has is used
  by its name, and otherwise the browser's sans-serif.
- Pictures have no text, so their cues are empty and the canvas is only named as a picture.
  Offer a text track as well. They are drawn from MKV, M2TS, TS, VOB and MPG files.
- Pictures that cannot be shown have `supported: false`: without the media engine, or with one
  from before this was added.
- When FFmpeg.wasm has to convert an MKV, its subtitles are plain text.

## Documentation

Full API reference, examples, and integration guides at **[lightbird.app/docs](https://lightbird.app/docs)**

## Stability & Versioning

From 1.0 onward, public exports from `@lightbird/core` and its documented
subpaths follow SemVer. Breaking changes to stable APIs require a major version.
Exports marked `@experimental` may change or be removed in a minor version.

All three LightBird packages share one release version. Mark breaking commits
with `feat!:`, `fix!:`, or a `BREAKING CHANGE:` footer. See the
[release policy](https://github.com/punyamsingh/lightbird/blob/release/CONTRIBUTING.md#stability--versioning).

## Accessibility

Applications using the engine own the player controls and their accessible
names.

- Use WebVTT or SRT for captions. Both become `TextTrack` cues that the page can
  render as text.
- Styled subtitles inside a file are drawn on a canvas, which is named with their text.
- `ASSRenderer` draws ASS/SSA text onto a canvas and is visual only. Provide a
  matching WebVTT track or a transcript when offering styled captions.

### Keyboard shortcuts

`useKeyboardShortcuts` runs a shortcut unless the key belongs to something
else on the page. Unit tests cover each of these rules.

- **Text fields and focused controls.** No shortcut runs while a text field or
  an open dialog has focus. Space and Enter are left to a control that has
  keyboard focus, and a key that the focused control already handled is
  skipped. The focused element is found through open shadow roots.
- **The rest of the page.** Pass a ref to your player's root element as
  `{ scope }`. A focused control elsewhere on the page then keeps the keys it
  uses itself: Space, Enter, the four arrow keys, Home, End, Page Up and Page
  Down. Every other key still runs its shortcut, so a link that kept focus
  after a click does not switch off `F` or `?`. A focusable wrapper around the
  player is not a control elsewhere, and neither is a control that a
  fullscreen element covers.
- **Parts rendered outside the root.** A toast or a portal counts as part of
  your player when it carries the `data-lightbird-shortcut-scope` attribute or
  sits inside an element that does.
- **Handlers.** A handler that returns `false` did nothing, and the key stays
  with the browser. So does a key whose action has no handler. Any other
  return value takes the key, and a handler may be async.
- **Command and the Windows key.** A key pressed with either is never a
  shortcut, so Command+F and Command+R stay with the browser.
- **Stored bindings.** `saveShortcuts` stores a rebound key together with its
  Ctrl, Shift and Alt modifiers, and `loadShortcuts` restores them. A key
  stored on its own, the format of earlier releases, keeps the modifiers of
  the default binding.

See the [accessibility audit](https://github.com/punyamsingh/lightbird/blob/release/docs/accessibility-audit.md) for the verdict on each area.

## License

MIT

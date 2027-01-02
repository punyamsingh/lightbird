# @lightbird/player

A framework-agnostic **`<lightbird-player>` Web Component** — the LightBird
video player as a standard custom element. Use it in Vue, Svelte, Angular,
Solid, or plain HTML with no framework wrapper.

It is built on [`@lightbird/core`](https://www.npmjs.com/package/@lightbird/core):
MP4/WebM play natively, while HLS and DASH streams and MKV files lazy-load the core
engine (and FFmpeg.wasm, for MKV) only the first time they are needed.

## Requirements

See the [browser support matrix](https://lightbird.app/docs#browser-support)
for custom elements, streaming, media codecs, and FFmpeg.wasm requirements.

## Install

```bash
npm install @lightbird/player
```

## Usage

Importing the package once registers the `<lightbird-player>` element:

```js
import '@lightbird/player';
```

```html
<lightbird-player
  src="https://example.com/video.mp4"
  controls
  poster="cover.jpg"
></lightbird-player>
```

### Without a bundler

One script from a CDN is enough:

```html
<script src="https://cdn.jsdelivr.net/npm/@lightbird/player@3.26.0/dist/embed/lightbird-player.global.js"></script>

<lightbird-player src="https://example.com/video.mp4" controls></lightbird-player>
```

Or as a module:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/@lightbird/player@3.26.0/dist/embed/lightbird-player.js"></script>
```

See [Standalone files](#standalone-files) for what else loads, hosting them yourself, and a
content security policy.

### Sources

The element recognizes `.m3u8`, `.mpd` and `.mkv` URLs. It can discover HLS and DASH at
an extensionless URL. Set `source-type="hls"` to specify the format without a probe.
Smooth Streaming does not play. Its `error` event asks for the HLS or DASH address.

## Attributes & properties

| Attribute / property | Type | Description |
|---|---|---|
| `src` | `string` | Media URL. Known progressive URLs go directly to the browser. |
| `source-type` | `MediaSourceType` | Optional routing hint for `src`. Accepts `native`, `hls`, `mkv`, or `dash`. |
| `sources` | `PlaylistItem[]` | Playlist of videos as a JSON array of `{ src, id?, type?, title?, poster? }`. When set with 2+ entries it drives playback (overriding `src`) and the bar shows prev/next + a playlist menu; the player auto-advances on `ended`. |
| `media-id` (`mediaId`) | `string` | Names the media, whatever its address. A new `src` with the same ID goes on at the same place. See [Addresses that expire](#addresses-that-expire). |
| `controls` | `boolean` \| allow-list | Show LightBird's styled control bar — play/pause, scrubber, volume, time, an audio-track picker (multi-track MKV/HLS), a quality picker (multi-level HLS), a subtitle (CC) track picker, picture-in-picture, a settings menu (playback-speed presets + brightness/contrast/saturation/hue), and fullscreen. A bare `controls` enables every feature; pass a space-separated allow-list to choose, e.g. `controls="play seek volume fullscreen"`. Features: `play seek volume time audio quality subtitles pip settings fullscreen playlist`. |
| `nativecontrols` | `boolean` | With `controls`, use the browser's built-in `<video>` controls instead of the styled bar. |
| `autoplay` | `boolean` | Autoplay once ready (pair with `muted`). |
| `muted` | `boolean` | Start muted. |
| `poster` | `string` | Poster image shown before playback. |
| `loading-delay` (`loadingDelay`) | `number` | Milliseconds that loading, seeking or buffering takes before the player shows it. Default: `500`. See [Loading and errors](#loading-and-errors). |
| `poster-delay` (`posterDelay`) | `number` | Milliseconds that a video takes to load before its poster shows. Default: `0`. |
| `subtitles` | `SubtitleSource[]` | Subtitle tracks. As an attribute, pass a JSON array. |
| `asset-base` (`assetBase`) | `string` | Folder with the files of the media engine, as a path or a URL. It counts for the whole page. Default: `engine` next to the [standalone files](#standalone-files), or `/ffmpeg` with a bundler. |
| `requests` (property only) | `MediaRequestPolicy` | Headers and credentials for the player's requests, by origin and kind. See [Headers and credentials](#headers-and-credentials). |
| `renewSource` (property only) | `RenewMediaSource` | Returns a new address when the old one has expired. See [Addresses that expire](#addresses-that-expire). |

`SubtitleSource` is `{ src, label?, srclang?, default? }`. `.vtt` files are
used directly; `.srt` files are converted to VTT automatically.

**Subtitle settings** in the Subtitles menu of the styled bar changes the timing, style, size and
position of subtitles. Viewers can also drag subtitles on the video. The timing is kept for one
subtitle of one video, so set `media-id`, or `id` on playlist entries, when your addresses change.
The rest is kept for every video. See [Caption settings](../../docs/public-api.md#caption-settings).

The Subtitles menu of the styled bar also lists the text subtitles inside an MKV. Those in
ASS or SSA keep their position, colours and fonts, as far as the page or the device has the
font. Fonts attached to the file are not loaded, and animations stand still. Subtitles
inside an MP4, and subtitles stored as pictures, are not listed.

The styled control bar is themeable via the `--lb-accent` CSS custom property
and exposes a `controls` CSS part, e.g.:

```css
lightbird-player { --lb-accent: #e91e63; }
lightbird-player::part(controls) { padding-bottom: 16px; }
```

Read-only / live properties: `duration`, `paused`, `ended`. Read-write:
`currentTime`, `volume`, `playbackRate`. `mediaElement` exposes the underlying
`<video>`. Methods: `play()`, `pause()`.

## Loading and errors

A wait that takes longer than `loading-delay` shows a spinner and says what the player waits for: loading, seeking,
buffering, or another audio track. Shorter waits pass without a word, so a fast video or a short seek shows nothing.
`0` shows every wait, and `Infinity` none. Errors show at once, whatever the delay is.

A slow load has a **Cancel** button. It stops the download and leaves a button to try again. With
`nativecontrols` the browser shows its own spinner once it has something to load.

`poster-delay` keeps the poster from flashing before a video that loads at once. Such a video shows its first
picture and no poster, also while it is paused, so it suits videos with `autoplay`.

Style the parts `loading`, `cancel`, `error` and `retry`. To show waits in your own way, hide the part:

```css
lightbird-player::part(loading) { display: none; }
```

## Standalone files

`dist/embed` has the player for pages without a bundler. Always name the exact version in a CDN address:
the files of one version belong together.

| File | When it loads |
|---|---|
| `lightbird-player.global.js` or `lightbird-player.js` | with the page. It is all that an MP4 or WebM needs. |
| `core.js` and the files it names | with the first MKV, HLS or DASH source, or another feature that needs it |
| `captions.js` | with the first subtitle that the control bar lists |
| `warnings.js` and the files it names | when an MP4 or WebM has to wait for data or loses frames, to tell the viewer why |
| `engine-worker.js` and `engine/` | for the tracks inside a file, and for Dolby and DTS sound |
| `ffmpeg-worker.js`, `ffmpeg-class-worker.js` | when the browser cannot play the picture of an MKV as it is, or the engine is missing |

The first file is about 18 KB with gzip. [Measured sizes and times](https://github.com/punyamsingh/lightbird/blob/release/tests/media-benchmark/results/embed.md)
compare it with other ways to load a player.

The classic script also sets `LightBird.register` and `LightBird.LightBirdPlayerElement`.

**On your own server.** Copy the whole folder `node_modules/@lightbird/player/dist/embed`, for example to
`/player`, and use `/player/lightbird-player.js`. Use a new folder for each version, so that no cache mixes two.

**From another origin.** The server has to send `Access-Control-Allow-Origin`, as jsDelivr and unpkg do, and
`.js` files as JavaScript. Such a worker is started through a `blob:` address.

**FFmpeg.** The folder does not include the core of FFmpeg.wasm, which is 32 MB and under the GPL. To convert files
that the browser cannot play, put `ffmpeg-core.js` and `ffmpeg-core.wasm` from `@ffmpeg/core/dist/esm` next to the
files in `engine/`. For another folder, copy everything in `engine/` there as well and name it in `asset-base`: the player
then takes all these files from it.

**Content security policy.** With the files and the media on other origins, a page needs:

```text
script-src https://cdn.jsdelivr.net blob: 'wasm-unsafe-eval';
worker-src https://cdn.jsdelivr.net blob:;
connect-src https://cdn.jsdelivr.net https://media.example.com;
media-src https://media.example.com blob:;
style-src 'unsafe-inline'
```

An MP4 needs only the script, `media-src` without `blob:`, and `style-src`.

**Missing files.** Without `core.js`, a source that needs it ends with an `error` event, and an MP4 still plays. Without
the engine, an MKV plays as far as the browser can, and the console names the file.

The third-party licenses are in `THIRD_PARTY_LICENSES.txt`, and those of the engine in `engine/`.

## Editor support

The package has a [custom elements manifest](https://github.com/webcomponents/custom-elements-manifest) with the
attributes, properties, events and CSS parts, at `@lightbird/player/custom-elements.json`.

## Headers and credentials

```js
const player = document.querySelector('lightbird-player');
player.requests = {
  rules: [{
    origins: ['https://media.example.com'],
    kinds: ['manifest', 'key'],
    headers: async () => ({ Authorization: `Bearer ${await getToken()}` }),
  }],
};
player.src = 'https://media.example.com/live.m3u8';
```

Set `requests` before `src`. A later value does not reload the source. An HLS stream that was
opened with a policy uses the new one for the requests that follow. Any other source, such as an MP4
that the browser loads itself, gets it when `src` is set again. With a policy, subtitle files are
fetched under it too, as the kind `text`. Those that were added before it are fetched again. The limits of browsers are listed under
[Headers and credentials](https://github.com/punyamsingh/lightbird/blob/release/packages/lightbird/README.md#headers-and-credentials)
in the core README.

## Addresses that expire

```js
const player = document.querySelector('lightbird-player');
player.mediaId = 'film-42';
player.renewSource = async ({ mediaId, signal }) => {
  const response = await fetch(`/api/media/${mediaId}/url`, { signal });
  return response.ok ? (await response.json()).url : null;
};
player.src = signedUrl;
```

`renewSource` is called when the address may have expired. Playback goes on at the address it returns, with the
same position, speed, quality, audio track and subtitle. `null` shows the error.

You can also set a new `src` yourself, before the old one expires or from within `renewSource`. With the
same media ID, playback goes on at the same place. With another ID, or without one, it is a new video. An
entry of `sources` has its own `id` for this.

Set `renewSource` and `media-id` before `src`. When you change both for another video, set `media-id`
first. When the hook is called and how long it may take is described under
[Addresses that expire](https://github.com/punyamsingh/lightbird/blob/release/packages/lightbird/README.md#addresses-that-expire)
in the core README.

## Events

The element re-dispatches the standard media events as `CustomEvent`s:
`loadedmetadata`, `loadeddata`, `canplay`, `play`, `playing`, `pause`, `timeupdate`,
`seeking`, `seeked`, `waiting`, `ended`, `ratechange`, `volumechange`,
`durationchange`, and `error`.

Each event's `detail` carries a snapshot: `{ currentTime, duration, paused,
volume, muted, playbackRate }`. The `error` event additionally includes an
`error` message string.

```js
const player = document.querySelector('lightbird-player');
player.addEventListener('timeupdate', (e) => {
  console.log(e.detail.currentTime, '/', e.detail.duration);
});
```

## Styling

The player uses Shadow DOM for style encapsulation. Style the inner video via
the `video` part:

```css
lightbird-player::part(video) {
  border-radius: 12px;
}
```

If the browser cannot decode a file's audio, or the device or connection is too
slow, the element shows a dismissible message over the video. Style it via the
`notice` part.

## Framework examples

Working examples live in [`examples/`](./examples): a script tag, an MKV with the files on
your own server, plain HTML with an import map, Vue, and Svelte. Custom elements are first-class in every modern framework — bind
attributes and listen for events exactly as you would for a `<video>`.

## Stability & Versioning

From 1.0 onward, public exports and the documented `<lightbird-player>` API
follow SemVer. Breaking changes to stable APIs require a major version. Exports
marked `@experimental` may change or be removed in a minor version.

All three LightBird packages share one release version. Mark breaking commits
with `feat!:`, `fix!:`, or a `BREAKING CHANGE:` footer. See the
[release policy](https://github.com/punyamsingh/lightbird/blob/release/CONTRIBUTING.md#stability--versioning).

## Accessibility

The custom controls are native buttons and range inputs inside an open shadow
root, so assistive technology reaches them. This is tested:

- Every control has an accessible name and its icon is hidden. Menu triggers
  set `aria-expanded`, and the selected track, playlist entry, and speed set
  `aria-pressed`. So does picture-in-picture.
- Settings and track pickers take keyboard focus on open, wrap Tab, close with
  Escape, and return focus to their trigger.
- The seek and volume sliders report readable values, such as `1:05 of 10:00`
  and `55%`.
- The seek slider moves 5 seconds per arrow key, 30 seconds with Shift, and 60
  seconds with Page Up and Page Down. Home and End go to the start and the end.
  The steps are the same in every browser and match the React player.
- A `role` and `aria-label` on the host apply, for example
  `role="region" aria-label="Product demo"`. Give the host a label for its
  context.

Unit tests cover these, and CI runs axe-core in Chromium against the playground
and the Settings dialog. A second workflow reads the controls back under NVDA in
Firefox, and checks that subtitle tracks show, switch, and turn off in Firefox
and WebKit. The same workflow runs the controls under VoiceOver, where they have
not yet passed.

The element registers no document-level keyboard shortcuts. Provide a WebVTT
track through `subtitles` to make captions selectable.

Not verified: Safari itself. The element has no status region, so pressing Play
likely says nothing under VoiceOver. See the
[accessibility audit](https://github.com/punyamsingh/lightbird/blob/release/docs/accessibility-audit.md) for the verdict on each area.

## License

MIT

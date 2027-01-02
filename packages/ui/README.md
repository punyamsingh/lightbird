# @lightbird/player-react

Drop-in React video player component powered by [@lightbird/core](https://www.npmjs.com/package/@lightbird/core). Full controls, playlist, subtitles, chapters — one import.

**[Documentation](https://lightbird.app/docs)** | **[Live Demo](https://lightbird.app)** | **[GitHub](https://github.com/punyamsingh/lightbird)**

## Install

```bash
npm install @lightbird/core @lightbird/player-react
```

## Usage

```tsx
"use client"

import { FeatureFlagsProvider, LightBirdPlayer } from '@lightbird/player-react'
import '@lightbird/player-react/styles.css'

export default function VideoPage() {
  return (
    <FeatureFlagsProvider>
      <div style={{ height: '80dvh', minHeight: 320 }}>
        <LightBirdPlayer />
      </div>
    </FeatureFlagsProvider>
  )
}
```

The player reads its feature flags from `FeatureFlagsProvider` and does not
render without one. It fills its parent, so the parent needs a height.

### Props

Every prop is optional. `LightBirdPlayerProps` is exported for typing wrappers.

| Prop | Type | Default | What it does |
| --- | --- | --- | --- |
| `emptyStateIcon` | `ReactNode` | A film icon | Decorative illustration shown before a video is loaded. |
| `emptyStateTitle` | `ReactNode` | `"No video loaded"` | Heading shown before a video is loaded. |
| `emptyStateDescription` | `ReactNode` | `"Open a video from your device or paste a stream URL."` | Text under the heading. |
| `emptyStateHint` | `ReactNode` | `"You can also drop video and subtitle files here."` | Small print under the buttons, shown on wider screens only. |
| `sourceType` | `'native' \| 'mkv' \| 'hls' \| 'dash'` | none | The format of URLs that do not show it, such as `hls` for `/live/channel`. Skips the probe. A playlist item can override it with its own `sourceType`. DASH plays only where the browser supports it. |
| `requests` | `MediaRequestPolicy` | None | Headers and credentials for the requests of opened URLs, by origin and kind. See [Headers and credentials](#headers-and-credentials). |
| `renewSource` | `RenewMediaSource` | None | Returns a new address when the one of an opened URL has expired. See [Addresses that expire](#addresses-that-expire). |
| `hideEmptyPlaylist` | `boolean` | `false` | Keeps the playlist out of the way while no video is open. With an empty playlist the sidebar takes up no space and the "Playlist" button of a narrow player is not shown; "Open URL" still opens it. Opening a video brings the sidebar in. Closing the video folds it to its strip, and removing the last item hides it again. |
| `onCurrentItemChange` | `(item: PlaylistItem \| null) => void` | None | Called when the current playlist item changes: a video starts loading, another one is selected, or the video is closed (`null`). Removing the current item from the playlist closes it too, and so does Cancel while a file loads. Not called on mount. |
| `loadingDelay` | `number` | `500` | Milliseconds that loading, seeking or buffering takes before the player shows it. Shorter waits pass without a word. `0` shows them at once, `Infinity` never. Errors always show at once. |
| `renderLoading` | `(content: LoadingContent) => ReactNode` | The loading screen | Your own content while a video loads or waits. See [Your own look](#your-own-look). |
| `renderError` | `(content: ErrorContent) => ReactNode` | The error screen | Your own content after a failure. |
| `icons` | `PlayerIcons` | LightBird's icons | Icons of your own for the control bar, by name. |
| `onFullscreenRequest` | `(request: FullscreenRequest) => void` | None | Called when the viewer wants to enter or leave fullscreen. `request.preventDefault()` leaves it to your page. |
| `fullscreen` | `boolean` | None | Whether your page makes the player fill the screen right now. |
| `diagnostics` | `PlaybackDiagnostics` | None | Experimental. Records how playback goes, and adds the numbers and a "Save diagnostics" button to "Video information". Create it once for each player with `new PlaybackDiagnostics()` from `@lightbird/core/diagnostics`. Nothing leaves the page unless you send it from its `onEvent` option. |

```tsx
<LightBirdPlayer
  emptyStateTitle="Drop a film to begin"
  emptyStateDescription="Files play in this browser and are not uploaded."
  hideEmptyPlaylist
  onCurrentItemChange={(item) => console.log(item ? item.name : 'closed')}
/>
```

### Your own look

```tsx
<LightBirdPlayer
  icons={{ play: <MyPlayIcon />, pause: <MyPauseIcon /> }}
  renderLoading={({ text, cancel }) => (
    <div className="my-card">{text}{cancel && <button onClick={cancel}>Cancel</button>}</div>
  )}
  renderError={({ error, retry, dismiss }) => (
    <div className="my-card">
      {error.code === 'authorization' ? 'Please sign in again.' : error.message}
      {retry && <button onClick={retry}>Try again</button>}
      <button onClick={dismiss}>Close</button>
    </div>
  )}
/>
```

- `renderLoading` is mounted once a wait has outlasted `loadingDelay`, and unmounted with the first picture, a failure
  or Cancel. It also replaces the notice during playback, where there is no `cancel` and its box lets the pointer
  through. `state` is the [load state](../../docs/public-api.md#load-state). Magnet links keep their own screen.
- `renderError` is mounted from a failure until the viewer retries, skips or dismisses it. `retry` is missing when
  it cannot help, and `skip` when there is no other video. `error` has the fields under
  [Error details](../web-component/README.md#error-details).
- The player announces each wait and error itself. Do not give your content `role="status"`, `role="alert"` or
  `aria-live`, or it is read twice. Focus on a control that goes away moves to the player.
- Icon names: `play`, `pause`, `previous`, `next`, `volume`, `muted`, `audio`, `quality`, `subtitles`, `pip`, `settings`,
  `chapters`, `more`, `playlist`, `fullscreen`, `exit-fullscreen`. The buttons keep their names.

These class names are stable, next to `lb-player` and `lb-controls`: `lb-button` on every button, and one for each, such as
`lb-play-button`, `lb-volume-button`, `lb-settings-button` and `lb-fullscreen-button`; `lb-timeline` with `lb-timeline-track`,
`lb-timeline-range` and `lb-timeline-thumb`; `lb-loading` and `lb-error` around your own content. The CSS properties are those of
[the custom element](../web-component/README.md#styling), except `--lb-accent`: here the theme colours do that.

```css
.lb-player { --lb-icon-size: 1.25rem; --lb-timeline-height: 6px; --lb-caption-color: gold; }
.lb-player .lb-play-button { border-radius: 50%; }
```

For a fullscreen of your page, take the request over and set `fullscreen`. The player changes its button once the prop
changes, and Escape asks to leave:

```tsx
const [wide, setWide] = useState(false);

<div className={wide ? 'fixed inset-0 z-50' : 'h-96'}>
  <LightBirdPlayer
    fullscreen={wide}
    onFullscreenRequest={(request) => { request.preventDefault(); setWide(request.fullscreen); }}
  />
</div>
```

Without `preventDefault()` the browser's fullscreen is used. When the browser refuses, nothing changes. When a route
unmounts the player, leave a fullscreen of your own yourself.

### Headers and credentials

```tsx
<LightBirdPlayer
  requests={{
    rules: [{
      origins: ['https://media.example.com'],
      kinds: ['manifest', 'key'],
      headers: async () => ({ Authorization: `Bearer ${await getToken()}` }),
    }],
  }}
/>
```

Pass `requests` before the video is opened. A new value does not reload the video. An HLS stream
that was opened with a policy uses it for the requests that follow, so it gets a renewed token
while it plays. Other videos, and a stream opened without a policy, get it when they are opened again. An MKV that the policy covers is not handed to the video element
when the server refuses it. The limits of browsers are listed under
[Headers and credentials](https://github.com/punyamsingh/lightbird/blob/release/packages/lightbird/README.md#headers-and-credentials)
in the core README.

### Addresses that expire

```tsx
<LightBirdPlayer
  renewSource={async ({ mediaId, url, signal }) => {
    const response = await fetch('/api/renew', { method: 'POST', body: JSON.stringify({ mediaId, url }), signal });
    return response.ok ? (await response.json()).url : null;
  }}
/>
```

Playback goes on at the new address, with the same position, speed, quality, audio track and subtitle.
`mediaId` is the `id` of the playlist item, which `onCurrentItemChange` also gives you. `null` shows the
error. Pass the prop before the video is opened. A new function applies at once. When it is called and how long
it may take is described under
[Addresses that expire](https://github.com/punyamsingh/lightbird/blob/release/packages/lightbird/README.md#addresses-that-expire)
in the core README.

### Subtitle settings

**Subtitle settings** in the Subtitles menu changes the timing, style, size and position of subtitles.
Viewers can also drag subtitles on the video. The timing is kept for one subtitle of one video, and the
rest for every video. ASS subtitles keep their own style until the viewer replaces it. For a custom layout,
give one `CaptionSettings` to `SubtitleOverlay` (`settings`) and `PlayerControls` (`captionSettings`). See
[Caption settings](../../docs/public-api.md#caption-settings).

### Opening and closing videos

- **Open video** and **Open URL** on the empty state open a file picker and the
  playlist's URL field.
- Video files dropped anywhere on the player are added to the playlist. If no
  video is open, the first one is opened; it does not start playing on its own.
  A subtitle file dropped together with a video is paired with it. Subtitle
  files dropped on their own are added to the video that is loaded.
- A video that takes longer than `loadingDelay` to open shows a loading screen with **Cancel**. It has a progress
  bar only while a file is converted, because nothing else tells how far it is. When playback or a seek has to
  wait that long, a notice appears over the picture. An error takes the place of the loading screen at once.
- While a video is current, a bar at the top shows its name and a **Close
  video** button. Closing unloads the video and returns to the empty state. The
  playlist is kept. The bar fades together with the control bar during
  playback, and the pointer hides with them. A video in picture-in-picture
  leaves it when it is closed.
- From a pasted magnet link to the first picture, a loading screen names the video
  and says what it waits for, with peers and speed. It says so when nobody who
  shares the video can be reached, and Cancel stops the torrent. The video then
  starts by itself. While it plays, the top bar shows peers, speed and how much
  is downloaded, and a notice appears when playback has to wait for data.
- A video from a magnet link lists its embedded subtitles, its chapters and the
  `.srt` and `.vtt` files of the torrent that belong to it, and plays Dolby and
  DTS sound that the browser cannot decode. This uses the media engine files, as
  for a local MKV.
- **Save video** at the top of the player, and on each torrent file in the
  playlist, saves a video from a magnet link where the viewer chooses, or in the
  Downloads folder where the browser cannot ask (Brave, Firefox, Safari). It can be started before the
  download is complete. Without saving, the last 10 videos stay in the browser's
  private storage for the site, and the 11th removes the oldest one.
- Closing a video that is streamed from a magnet link also stops the torrent,
  and the torrent's files leave the playlist. Removing the last of its files
  from the playlist stops it too. Only one torrent runs at a time: a second
  magnet link replaces the files of the first.
- An item that cannot be played is skipped. If no item in the playlist can be
  played, the player stops after one pass and shows the last error.
- A video without a known length, such as a live stream or a recording made in
  the browser, shows `--:--` for its duration, and its seek bar does not seek.
- Removing the current video from the playlist closes it in the same way. The
  other items stay, and none of them starts on its own.
- **Cancel** on the loading screen of a large file closes that file in the same
  way. The video it replaced does not come back, and it is paused as soon as
  the loading screen covers it.
- A stream URL added while nothing is open starts at once. An HLS URL
  (`.m3u8`) plays through hls.js, whether it is typed into the URL field,
  imported from an M3U playlist, or picked from the playlist later. A DASH URL
  (`.mpd`) plays through Shaka Player with the same menus and live controls. A URL that
  does not name its format is probed first, unless `sourceType` gives it. A Smooth Streaming
  URL shows an error that asks for the HLS or DASH address.
- An MKV URL is read in parts while it plays, if its server supports that.
  Otherwise it is downloaded first. See
  [An MKV on a server](https://github.com/punyamsingh/lightbird/blob/release/docs/media-assets.md#an-mkv-on-a-server).
  If the server does not let the page read it, the browser gets the URL and plays it where it can.

### Styling hooks

The empty state carries stable class names, so it can be restyled without
depending on its markup: `lb-empty-state`, `lb-empty-state-content`,
`lb-empty-state-icon`, `lb-empty-state-title`, `lb-empty-state-description`,
`lb-empty-state-actions`, and `lb-empty-state-hint`.

The playlist button of a narrow player (`lb-playlist-trigger`) sits in the top
bar (`lb-topbar`) inside the video surface (`lb-video-surface`), where flex
lays it out beside Close video.

### Tailwind CSS Setup

Add to your `tailwind.config.ts`:

```ts
content: [
  // ...your paths
  './node_modules/@lightbird/player-react/dist/**/*.js',
]
```

Also import the shared responsive rules (container layouts, touch targets, and
bounded overlays):

```tsx
import '@lightbird/player-react/responsive.css'
```

Or use the pre-compiled stylesheet, which already includes these rules:

```tsx
import '@lightbird/player-react/styles.css'
```

## Exported Components

- `<LightBirdPlayer />` — Full player (drop-in)
- `<PlayerControls />` — Standalone control bar
- `<PlaylistPanel />` — Standalone playlist sidebar
- `<Toaster />` — Toast notification provider
- `<ShortcutSettingsDialog />` — Dialog that rebinds the keyboard shortcuts

Each toast carries the `data-lightbird-shortcut-scope` attribute. It marks an
element that is rendered outside the player as part of it, so the playback
shortcuts keep working while a toast has focus.

In `ShortcutSettingsDialog`, a binding is the key together with Ctrl, Shift and
Alt as they are held. A modifier pressed on its own does not end the capture,
two bindings conflict only when both the key and the modifiers match, and
Escape cancels the capture and leaves the dialog open.

Two optional props help a custom layout behave like the drop-in player:

- `PlayerControls` takes `onVisibilityChange(visible)`. It reports whether the
  bar is showing, on mount and each time it fades in or out during playback, so
  other chrome can fade with it. The value matches the bar's `data-visible`
  attribute.
- `PlaylistPanel` takes `hideWhenEmpty`. A closed sidebar with no items then
  takes up no space and is removed from the tab order and the accessibility
  tree, instead of showing the collapsed strip.

## Requirements

- `@lightbird/core` (included as dependency)
- `react` ^18.0.0 || ^19.0.0
- `react-dom` ^18.0.0 || ^19.0.0
- See the [browser support matrix](https://lightbird.app/docs#browser-support)
  for browser versions and feature requirements.

## Documentation

Full API reference at **[lightbird.app/docs](https://lightbird.app/docs)**

## Stability & Versioning

From 1.0 onward, public exports and documented integration points in
`@lightbird/player-react` follow SemVer. Breaking changes to stable APIs require
a major version. Exports marked `@experimental` may change or be removed in a
minor version.

All three LightBird packages share one release version. Mark breaking commits
with `feat!:`, `fix!:`, or a `BREAKING CHANGE:` footer. See the
[release policy](https://github.com/punyamsingh/lightbird/blob/release/CONTRIBUTING.md#stability--versioning).

## Accessibility

The React player is tested for the following:

- Every control has an accessible name, a role, and its state. Icons are hidden
  from assistive technology.
- Every control is a Tab stop in reading order with a visible focus ring.
  Popovers trap focus and return it to their trigger.
- Space and Enter activate the control that has keyboard focus. The playback
  shortcuts work everywhere else in the player, and when nothing on the page
  has focus. A focused link, button or scrollable region outside the player
  keeps its own keys.
- With no video open, only the shortcut list (`?`) and fullscreen (`F`) answer.
  Space, the arrow keys, N, P and the other playback keys are left to the page.
- Sliders report readable values, such as `55%` for volume and
  `01:05 of 10:00` for the seek position. A video without a known length
  reports the position alone.
- A polite status region announces what each keyboard shortcut did.
- WebVTT and SRT captions render as text in the page.

- Pressing Play says "Playing", and pressing Pause says "Paused".
- Close video moves focus to Open video and says "Video closed". Cancel on the
  loading screen does the same. When the close also stops a torrent, the
  message is "Video closed. Torrent stopped." Dropped
  files say how many videos were added. Everything a drop does can also be
  done from the keyboard with Open video and the Subtitles menu.
- Open video activated from the keyboard moves focus to Play once the video
  replaces the empty state. After a mouse click focus is not moved.
- Closing the playlist sheet of a narrow player returns focus to the button
  that opened it. If that button is gone or disabled by then, focus moves to
  the playlist button of the top bar, or to Open video when no video is open.
- An accepted drop releases focus held by a control outside the player, so
  the playback shortcuts act on the dropped video.
- A touch on the video shows the hidden bars with its tap, not with the
  press, so a tap never lands on a button that was hidden when it began.

Unit tests cover these, and CI runs axe-core and keyboard checks in Chromium
against the player with a video loaded. A second workflow runs the player under
NVDA in Firefox and under VoiceOver in WebKit and Chrome, and checks captions in
Firefox and WebKit. The NVDA checks pass. The VoiceOver checks have not yet
passed in full.

Not verified: Safari itself, and the chapter, fullscreen, quality, and audio
track announcements. See the
[accessibility audit](https://github.com/punyamsingh/lightbird/blob/release/docs/accessibility-audit.md) for the verdict on each area.

## License

MIT

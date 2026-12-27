# @lightbird/core

Client-side video player engine for the browser. Plays MKV, MP4, WebM, AVI, and more — with full subtitle, audio track, and chapter support. No server required.

**[Documentation](https://lightbird.vercel.app/docs)** | **[Live Demo](https://lightbird.vercel.app)** | **[GitHub](https://github.com/punyamsingh/lightbird)**

## Requirements

See the [browser support matrix](https://lightbird.vercel.app/docs#browser-support)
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

### React Hooks

```tsx
import { useVideoPlayback, useSubtitles } from '@lightbird/core/react'

const { isPlaying, togglePlay, seek } = useVideoPlayback(videoRef)
```

### Full UI Component

```bash
npm install @lightbird/core @lightbird/player-react
```

```tsx
import { LightBirdPlayer } from '@lightbird/player-react'

<LightBirdPlayer />
```

## Features

- **MKV playback** — FFmpeg.wasm client-side remuxing
- **Subtitles** — SRT, VTT, ASS/SSA with encoding detection and sync offset
- **Audio tracks** — Multi-track switching for MKV
- **Chapters** — Auto-extraction, seek bar markers, navigation
- **Playlist** — Drag-and-drop, M3U8 import/export
- **More** — PiP, Media Session, keyboard shortcuts, video filters, screenshots

## Documentation

Full API reference, examples, and integration guides at **[lightbird.vercel.app/docs](https://lightbird.vercel.app/docs)**

## Stability & Versioning

From 1.0 onward, public exports from `@lightbird/core` and its documented
subpaths follow SemVer. Breaking changes to stable APIs require a major version.
Exports marked `@experimental` may change or be removed in a minor version.

All three LightBird packages share one release version. Mark breaking commits
with `feat!:`, `fix!:`, or a `BREAKING CHANGE:` footer. See the
[release policy](https://github.com/punyamsingh/lightbird/blob/master/CONTRIBUTING.md#stability--versioning).

## Accessibility

Applications using the engine own the player controls and their accessible
names.

- Use WebVTT or SRT for captions. Both become `TextTrack` cues that the page can
  render as text.
- `ASSRenderer` draws ASS/SSA text onto a canvas and is visual only. Provide a
  matching WebVTT track or a transcript when offering styled captions.
- `useKeyboardShortcuts` leaves Space and Enter to a control that has keyboard
  focus, and skips a key that the focused control already handled. Pass your
  player's root element as `{ scope }` and it also leaves every key to a
  focused control elsewhere on the page. A handler that returns `false` did
  nothing, and the key stays with the browser. Unit tests cover each of these.

See the [accessibility audit](https://github.com/punyamsingh/lightbird/blob/master/docs/accessibility-audit.md) for the verdict on each area.

## License

MIT

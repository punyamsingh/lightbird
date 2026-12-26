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

Applications using the engine own the player controls and accessible names.
Use WebVTT for selectable caption tracks. ASS/SSA rendering draws text onto a
canvas and is visual only.
Provide a matching WebVTT track or transcript when offering styled captions.

## License

MIT

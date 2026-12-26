# @lightbird/player-react

Drop-in React video player component powered by [@lightbird/core](https://www.npmjs.com/package/@lightbird/core). Full controls, playlist, subtitles, chapters — one import.

**[Documentation](https://lightbird.vercel.app/docs)** | **[Live Demo](https://lightbird.vercel.app)** | **[GitHub](https://github.com/punyamsingh/lightbird)**

## Install

```bash
npm install @lightbird/core @lightbird/player-react
```

## Usage

```tsx
"use client"

import { LightBirdPlayer } from '@lightbird/player-react'

export default function VideoPage() {
  return <LightBirdPlayer />
}
```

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

## Requirements

- `@lightbird/core` (included as dependency)
- `react` ^18.0.0 || ^19.0.0
- `react-dom` ^18.0.0 || ^19.0.0
- See the [browser support matrix](https://lightbird.vercel.app/docs#browser-support)
  for browser versions and feature requirements.

## Documentation

Full API reference at **[lightbird.vercel.app/docs](https://lightbird.vercel.app/docs)**

## Stability & Versioning

From 1.0 onward, public exports and documented integration points in
`@lightbird/player-react` follow SemVer. Breaking changes to stable APIs require
a major version. Exports marked `@experimental` may change or be removed in a
minor version.

All three LightBird packages share one release version. Mark breaking commits
with `feat!:`, `fix!:`, or a `BREAKING CHANGE:` footer. See the
[release policy](https://github.com/punyamsingh/lightbird/blob/master/CONTRIBUTING.md#stability--versioning).

## Accessibility

The React player provides named controls, keyboard shortcuts, visible keyboard
focus, and labeled settings dialogs. The seek slider reports the elapsed and
total playback time. Chromium CI checks the React playground for accessibility.
Manual screen-reader and browser caption validation are tracked in
[issue #76](https://github.com/punyamsingh/lightbird/issues/76).

## License

MIT

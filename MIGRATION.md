# Migrate LightBird from 0.x to 1.0

All three LightBird packages are released together. Use the same version for
the packages your app installs directly. If you already use
`@lightbird/player-react` on 0.11 or 0.12, use the install command for your
integration and skip the rename.

## Rename the React package

The React package moved from `@lightbird/ui` to `@lightbird/player-react` in
0.11. Apps on an earlier release need to update the dependency, imports,
stylesheet imports, and any Tailwind content paths.

```diff
  "dependencies": {
-   "@lightbird/core": "^0.10.0",
-   "@lightbird/ui": "^0.10.0"
+   "@lightbird/core": "^1.0.0",
+   "@lightbird/player-react": "^1.0.0"
  }
```

```bash
npm uninstall @lightbird/ui
npm install @lightbird/core@^1.0.0 @lightbird/player-react@^1.0.0
```

If you updated `package.json` by hand, run `npm install` to refresh your lockfile.
Find remaining references in tracked source and configuration with
`git grep -n -F '@lightbird/ui'`.

To rename imports and Tailwind paths in bulk, pass the files you want to edit
to this command. Review the diff afterward.

```bash
node -e 'const fs = require("node:fs"); for (const file of process.argv.slice(1)) { const text = fs.readFileSync(file, "utf8"); fs.writeFileSync(file, text.replace(/@lightbird\/ui(?![\w-])/g, "@lightbird/player-react")); }' src/Player.tsx tailwind.config.ts
```

```diff
-import { LightBirdPlayer } from '@lightbird/ui';
-import '@lightbird/ui/styles.css';
+import { LightBirdPlayer } from '@lightbird/player-react';
+import '@lightbird/player-react/styles.css';
```

```diff
-'./node_modules/@lightbird/ui/dist/**/*.js'
+'./node_modules/@lightbird/player-react/dist/**/*.js'
```

The precompiled `styles.css` includes the responsive styles. If you generate
your own Tailwind CSS, import `@lightbird/player-react/responsive.css` for the
player's container layouts, touch targets, and overlays.

## Update custom playlist layouts

The standard `<LightBirdPlayer />` handles this wiring. A layout that renders
`PlaylistPanel` directly needs a magnet callback and a torrent status. Use an
idle status and leave the feature hidden if your app only plays files and HLS.

```diff
-<PlaylistPanel {...playlistProps} />
+<PlaylistPanel
+  {...playlistProps}
+  showMagnet={false}
+  onAddMagnet={async () => false}
+  torrentStatus={{
+    status: 'idle', torrentName: '', numPeers: 0,
+    downloadSpeed: 0, uploadSpeed: 0, progress: 0, error: null,
+  }}
+/>
```

## Handle HLS in exhaustive core types

`ProcessedFile` now includes `HLSPlayerFile`. Code that only accepts local
`File` inputs can keep its existing playback flow. If you inspect the result
of `player.initialize()` under the public union type, narrow the HLS member
before passing it to a file-specific handler.

```diff
 const result = await player.initialize(video);
-renderLocalFile(result);
+if ('qualityLevels' in result) {
+  renderStream(result);
+} else {
+  renderLocalFile(result);
+}
```

## Use the LightBird feature flag domain

`initFeatureFlags()` now registers its provider under the LightBird domain.
If your React app expects LightBird flags from the default OpenFeature domain,
wrap the player in the exported `FeatureFlagsProvider`. An app's own default
OpenFeature provider can stay in place.

```diff
-import { LightBirdPlayer } from '@lightbird/player-react';
+import { FeatureFlagsProvider, LightBirdPlayer } from '@lightbird/player-react';

-<LightBirdPlayer />
+<FeatureFlagsProvider>
+  <LightBirdPlayer />
+</FeatureFlagsProvider>
```

Custom non-React integrations can use `OpenFeature.getClient(LIGHTBIRD_FEATURE_DOMAIN)`
after initialization. Import `LIGHTBIRD_FEATURE_DOMAIN` from `@lightbird/core`.

## Other integration targets

For core-only code, run `npm install @lightbird/core@^1.0.0`. The base
player API and the `@lightbird/core/react` import path remain available.
For frameworks without React, install `npm install @lightbird/player@^1.0.0`
and import `@lightbird/player` to register `<lightbird-player>`.

## What's new in 1.0

- Use `<lightbird-player>` in plain HTML or a framework of your choice.
- Play HLS streams and select quality renditions when available.
- Export frames, repeat a selected A–B range, and use smooth seeking with
  thumbnail previews.
- Use touch-friendly controls and switch between hash-matched and title-based
  online subtitle search. Self-hosted online search requires a provider proxy.
- Try an integration in the [player playground](https://lightbird.vercel.app/playground).

See the [public API inventory](docs/public-api.md) and the
[1.0 release notes](https://github.com/punyamsingh/lightbird/releases/tag/v1.0.0).

# LightBird 1.0 public API

The entry points below are the supported import paths. TypeScript declarations
shipped with each entry point define the signatures and types. Compatible
additions are allowed in minor releases. Breaking changes to stable APIs require
a major release. See the [release policy](../CONTRIBUTING.md#stability--versioning).

## Core engine

| Entry point | API group | Public surface |
| --- | --- | --- |
| `@lightbird/core` | Configuration | `configureLightBird`, `LightBirdConfig` |
| `@lightbird/core` | Player lifecycle and track selection | `createVideoPlayer`, `prepareVideoPlayer`, `MediaSource`, `MediaSourceOptions`, `MediaSourceType`, `MediaRequestPolicy`, `MediaRequestRule`, `MediaRequest`, `MediaRequestKind`, `MediaRenewalOptions`, `MediaRenewalRequest`, `RenewMediaSource`, `VideoPlayer`, `ProcessedFile`, `SimplePlayer`, `SimplePlayerFile`, `MKVPlayer`, `MKVPlayerFile`, `CancellationError`, `HLSPlayer`, `HLSPlayerFile`, `DashPlayer`, `isHlsUrl`, `parseHlsCodec`, `QualityLevel`, `PlaybackPath`, `LiveWindow` |
| `@lightbird/core` | Subtitle conversion, timing, and rendering | `UniversalSubtitleManager`, `SubtitleConverter`, `applyOffsetToVtt`, `createOffsetVttUrl`, `ASSRenderer`, `Subtitle`, `SubtitleCue`, `SubtitleSearchResult`, `SubtitleSearchQuery` |
| `@lightbird/core` | Chapters, playlists, and media metadata | `parseChaptersFromFFmpegLog`, `parseChaptersFromVtt`, `exportPlaylist`, `parseM3U8`, `extractNativeMetadata`, `getLanguageName`, `Chapter`, `PlaylistItem`, `AudioTrack`, `VideoFilters`, `VideoMetadata`, `AudioTrackMeta`, `SubtitleTrackMeta` |
| `@lightbird/core` | Magnet playback and feature flags | `isMagnetUri`, `isVideoFile`, `getVideoFiles`, `hasAcceptedDisclaimer`, `acceptDisclaimer`, `getWebTorrentClient`, `destroyWebTorrentClient`, `VIDEO_EXTENSIONS`, `DEFAULT_TRACKERS`, `DISCLAIMER_KEY`, `FLAG_MAGNET_LINK`, `LIGHTBIRD_FEATURE_DOMAIN`, `initFeatureFlags`, `TorrentStatus` |
| `@lightbird/core` | Validation and errors | `parseMediaError`, `validateFile`, `ParsedMediaError`, `MediaErrorType`, `PlaybackError`, `PlaybackErrorCode`, `PlaybackErrorDetail`, `PlaybackAsset`, `PlaybackStage`, `PlaybackBackend`, `playbackRequestError`, `describePlaybackError`, `describeNativePlaybackError`, `PlaybackWarning` |
| `@lightbird/core` | Frame capture and export | `captureVideoThumbnail`, `captureFrameAt`, `exportVideoFrame`, `downloadDataUrl`, `frameExportFilename`, `ExportFrameOptions` |
| `@lightbird/core` | Keyboard preferences and dispatch | `loadShortcuts`, `saveShortcuts`, `matchesShortcut`, `isInteractiveElement`, `formatShortcutKey`, `DEFAULT_SHORTCUTS`, `ShortcutBinding`, `ShortcutAction` |
| `@lightbird/core` | Processing progress and FFmpeg lifetime | `ProgressEstimator`, `getFFmpeg`, `resetFFmpeg` |
| `@lightbird/core/captions` | Caption settings (experimental) | `CaptionSettings`, `CaptionView`, `CaptionLook`, `CaptionMedia`, `CaptionPosition`, `CaptionPreferences`, `CaptionState`, `CaptionTrack`, `describeCaptionOffset`, `captionCss`, `CAPTION_LOOKS`, `CAPTION_OFFSET`, `CAPTION_SIZE`, `CAPTIONS_DRAWN` |
| `@lightbird/core/diagnostics` | Playback diagnostics (experimental) | `PlaybackDiagnostics`, `DIAGNOSTICS_VERSION`, `DiagnosticsSessionOptions`, `DiagnosticsPlayer`, `PlaybackDiagnosticsOptions`, `PlaybackPath`, `DiagnosticsEvent`, `DiagnosticsEventData`, `DiagnosticsReport`, `DiagnosticsSession`, `DiagnosticsMetrics`, `DiagnosticsQuality`, `UnavailableReason`, `StallCause`, `SessionEndReason`, `watchPlaybackWarnings`, `PlaybackWarning` |
| `@lightbird/core/fullscreen` | Fullscreen (experimental) | `FullscreenController`, `FullscreenControllerOptions` |
| `@lightbird/core/load-state` | Load state (experimental) | `LoadStateTracker`, `LoadState`, `LoadStage`, `LOAD_STAGE_TEXT`, `DEFAULT_LOADING_DELAY` |
| `@lightbird/core/search` | File fingerprints and title fallback | `computeOpenSubtitlesHash`, `isHashable`, `fileNameToSearchQuery`, `HASH_CHUNK_SIZE`, `MIN_HASHABLE_SIZE`, `HashableSource` |
| `@lightbird/core/search` | Subtitle proxy client | `searchSubtitles`, `downloadSubtitle`, `normalizeSearchResults`, `buildSearchParams`, `SubtitleSearchError`, `DEFAULT_SEARCH_ENDPOINT`, `SubtitleSearchOptions`, `SubtitleSearchErrorKind`, `DownloadedSubtitle`, `SubtitleSearchResult`, `SubtitleSearchQuery` |
| `@lightbird/core/source` | Source discovery | `inferMediaSourceType`, `resolveMediaSourceType`, `MediaSource`, `MediaSourceOptions`, `MediaSourceType` |
| `@lightbird/core/source` | Request policy | `fetchMediaResource`, `MediaRequestPolicy`, `MediaRequestRule`, `MediaRequest`, `MediaRequestKind` |
| `@lightbird/core/source` | Renewed addresses | `MediaRenewalOptions`, `MediaRenewalRequest`, `RenewMediaSource` |

`createVideoPlayer` selects a player synchronously from a local File or Blob, a known URL, or a typed source option.
Use `await prepareVideoPlayer(url, { type, signal })` to discover extensionless manifests or prepare a remote MKV, AVI, FLV or transport stream.
A host hint takes precedence over the filename, then the local MIME type. Ambiguous network URLs get a bounded,
cancelable signature probe. Ordinary media URLs with known extensions go directly to the browser. If discovery
is inconclusive, the browser gets the URL directly. `DashPlayer` plays DASH through Shaka Player, which loads with
the first such stream. See [MPEG-DASH](../packages/lightbird/README.md#mpeg-dash) for the supported streams.
Smooth Streaming is recognized and rejected as `unsupported`. See [Smooth Streaming](../packages/lightbird/README.md#smooth-streaming).

The `requests` option is a `MediaRequestPolicy`: headers and credentials by exact origin and request kind.
`LightBirdPlayer` has it as a prop and `<lightbird-player>` as a property. `resolveMediaSourceType` resolves to
`native` for a URL it cannot read, but rejects with a `PlaybackError` when a policy covers the URL and access
fails, and for Smooth Streaming. `fetchMediaResource` fetches a file that belongs to a video under the same policy. See
[Headers and credentials](../packages/lightbird/README.md#headers-and-credentials) for the limits.

The `mediaId` and `renewSource` options let a host replace an address that has expired while playback goes on.
`LightBirdPlayer` has `renewSource` as a prop. `<lightbird-player>` has it as a property, and `media-id` as an
attribute. `VideoPlayer.renew` changes the address of a playing URL on the host's own initiative. See
[Addresses that expire](../packages/lightbird/README.md#addresses-that-expire) for the contract.

The `VideoPlayer` interface defines initialization, teardown, and track selection.
The players of streams, `HLSPlayer` and `DashPlayer`, also have its optional methods for quality selection and
the live window. Other engine-specific capabilities, such as MKV cancellation, are exposed on the
corresponding player classes. Subtitle search runtime exports
live in `@lightbird/core/search` to keep them outside the base bundle, and so do
`@lightbird/core/captions` and `@lightbird/core/diagnostics`.

## React

| Entry point | API group | Public surface |
| --- | --- | --- |
| `@lightbird/core/react` | Playback, filters, and progress | `useVideoPlayback`, `useVideoFilters`, `useProgressPersistence`, `useSmoothProgress`, `useABLoop`, `ABLoopState`, `useSeekPreview`, `SeekPreviewState`, `UseSeekPreviewOptions` |
| `@lightbird/core/react` | Subtitles and online search | `useSubtitles`, `UseSubtitlesOptions`, `useSubtitleSearch`, `UseSubtitleSearchOptions`, `UseSubtitleSearchReturn`, `SubtitleSearchStatus`, `SubtitleSearchMode`, `SubtitleSearchRequest`, `SubtitleSearchSource` |
| `@lightbird/core/react` | Input and browser integration | `useKeyboardShortcuts`, `ShortcutHandlers`, `useFullscreen`, `UseFullscreenOptions`, `FullscreenRequest`, `usePictureInPicture`, `useMediaSession`, `UseMediaSessionOptions`, `useTouchGestures`, `TouchGestureHandlers`, `TouchGestureFeedback`, `UseTouchGesturesOptions`, `TouchGesturesState` |
| `@lightbird/core/react` | Playlist, metadata, and source selection | `usePlaylist`, `useVideoInfo`, `useHlsQuality`, `UseHlsQualityReturn`, `useLoadState`, `UseLoadStateOptions`, `UseLoadStateReturn`, `useChapters`, `useMagnet`, `UseMagnetReturn` |
| `@lightbird/player-react` | Drop-in player and custom layouts | `LightBirdPlayer`, `LightBirdPlayerProps`, `LoadingContent`, `ErrorContent`, `PlayerIcons`, `PlayerIconName`, `PlayerControls`, `PlaylistPanel`, `VideoOverlay`, `SubtitleOverlay`, `VideoInfoPanel` |
| `@lightbird/player-react` | Player feedback and settings | `PlayerErrorDisplay`, `PlayerErrorBoundary`, `SubtitleSearchPanel`, `SubtitleSearchPanelProps`, `ShortcutSettingsDialog`, `Toaster`, `FeatureFlagsProvider` |
| `@lightbird/player-react/styles.css`, `@lightbird/player-react/responsive.css` | Stylesheets | Precompiled player styles and standalone responsive styles |

The exported components' declared props are part of their contract. They can
be inferred with `React.ComponentProps<typeof Component>` where a package does
not export a named props type.

Every prop in `LightBirdPlayerProps` is optional. `sourceType` sets the default routing hint for URLs.
A playlist entry can override it with its own `sourceType`. `emptyStateIcon`,
`emptyStateTitle`, `emptyStateDescription`, and `emptyStateHint` replace parts of
the screen shown before a video is loaded. `hideEmptyPlaylist` keeps the playlist out of the way
while no video is open: hidden when it is empty, folded to its strip otherwise.
`onCurrentItemChange` reports the playlist item that
becomes current, and `null` when the video is closed: with Close video, with
Cancel while a file loads, or by removing its item from the playlist. Closing
a video that is streamed from a magnet link also stops the torrent and removes
the torrent's files from the playlist. `diagnostics` takes a `PlaybackDiagnostics`
(see [Playback diagnostics](#playback-diagnostics)). `PlaylistPanel` shows a save button on
torrent items when it gets `onSaveItem`; `savingUrl` marks the one being saved. The
`lb-empty-state-*` class names on the empty state are stable styling hooks.

`LightBirdPlayer` reads its feature flags through `FeatureFlagsProvider` and
must be rendered inside one. Each toast that `Toaster` renders carries the
`data-lightbird-shortcut-scope` attribute, which `useKeyboardShortcuts` treats
as part of the player. `ShortcutSettingsDialog` stores a binding as its key
together with the Ctrl, Shift and Alt modifiers held with it.

## Web Component

`@lightbird/player` exports `LightBirdPlayerElement`, `register`,
`SubtitleSource`, `LightBirdEventDetail`, `PlaylistItem`, `MediaRequestPolicy`,
`MediaRequestRule`, `MediaRequest`, `MediaRequestKind`, `MediaRenewalRequest`, and `RenewMediaSource`.
Importing the package registers `<lightbird-player>` in a browser. `register(tagName?)` allows registration under another name.

- Attributes include `src`, `source-type`, `media-id`, `sources`, `controls`, `nativecontrols`, `autoplay`,
  `muted`, `poster`, `subtitles`, and `asset-base`. The `sources` attribute accepts JSON playlist
  entries and `subtitles` accepts JSON subtitle tracks. Set `source-type="hls"` for a bare URL
  or `type: "hls"` on a playlist entry to skip discovery.
- Read/write properties include `src`, `controls`, `nativeControls`, `autoplay`,
  `muted`, `poster`, `subtitles`, `requests`, `mediaId`, `renewSource`, `assetBase`, `currentTime`, `volume`, and `playbackRate`.
  `duration`, `paused`, `ended`, and `mediaElement` are read-only. `play()` returns
  a `Promise<void>` and `pause()` returns `void`.
- Events include `loadedmetadata`, `loadeddata`, `canplay`, `play`, `playing`,
  `pause`, `timeupdate`, `seeking`, `seeked`, `waiting`, `ended`, `ratechange`,
  `volumechange`, `durationchange`, and `error`. Each `CustomEvent` carries
  `LightBirdEventDetail`. It includes a playback snapshot and an optional error
  message. See the [element README](../packages/web-component/README.md) for usage.

The files `lightbird-player.js`, `lightbird-player.global.js`, `core.js` and `captions.js` in `dist/embed`, the folder `engine`
next to them, the global `LightBird` with `register` and `LightBirdPlayerElement`, and
`@lightbird/player/custom-elements.json` are stable too. The other file names there change with each build.

## Audit notes

- The package `exports` maps define the entry points for ESM, CommonJS, and
  TypeScript consumers. Worker messages, control helpers, adapters, tests, and
  build chunks remain internal.
- Low-level helpers such as `resetFFmpeg`, `getWebTorrentClient`,
  `DISCLAIMER_KEY`, and `ProgressEstimator` are already exported in 1.0 and
  remain supported. Review their usage before any future major-version removal.
  The exported magnet API is available independently of the UI flag.
- The current exports follow the stable 1.0 policy. Future experimental
  additions should carry an explicit `@experimental` JSDoc tag.

### Playback failures

Core initialization can reject with a `PlaybackError`. Subscribe via
`VideoPlayer.onPlaybackError` before initialization to receive terminal HLS
engine errors that occur after setup. `PlaybackErrorDetail` reports the stage,
backend, code, and a safe message. The optional HTTP status is numeric.
`describeNativePlaybackError` maps the browser's numeric error code.
`describePlaybackError` normalizes an exception without copying its message.

The custom element includes `detail.playbackError` for playback failures and
keeps `detail.error` as a readable message. The React player and the hosted
app display the message and offer retry when the failure allows it.

### Playback warnings

A `PlaybackWarning` describes a problem that leaves the video playing. Subscribe
via `VideoPlayer.onPlaybackWarning` before initialization. The callback receives
`null` once the problem is gone, for example after switching to another audio
track, and when the player is destroyed. The checks load after playback has started,
and only for a player with a subscriber.

| Code | Reported when | By |
| --- | --- | --- |
| `audio_unsupported` | Neither the browser nor LightBird's media engine decodes the sound. `codec` names it when it is known. | `MKVPlayer`, and `SimplePlayer` for MP4 files |
| `decoder_slow` | The device does not decode the picture in time. | Every player |
| `network_slow` | Playback keeps stopping for data. | The players of HLS, DASH, remote MKV and direct addresses |

A slow picture or connection is reported after about five bad seconds out of ten, so one
short wait is not. The start of playback and a seek get ten seconds more.

To watch a `<video>` that no LightBird player opened, use the experimental
`watchPlaybackWarnings` from `@lightbird/core/diagnostics`. It ends with its `signal`:

```ts
const closed = new AbortController();
watchPlaybackWarnings(video, warning => show(warning?.message), { network: true, signal: closed.signal });
```

The React player shows warnings as toasts. The custom element shows them in a
dismissible message over the video, which can be styled with `::part(notice)`. For a file
that the browser plays by itself, the element loads the checks only once the video has to
wait or has lost 30 frames.

### Caption settings

`@lightbird/core/captions` is experimental. Both players use it for the Subtitle settings in their
Subtitles menu. For a custom layout, give the same `CaptionSettings` to `SubtitleOverlay` as `settings`
and to `PlayerControls` as `captionSettings`, and call its `setMedia` and `setTrack`. Both props are optional.

- **Timing** is in seconds. Positive is later, negative is earlier. It goes up to 300 seconds either
  way in steps of 0.1. The cues keep their own times: the player looks up those that are due at
  `currentTime` minus the timing. `UniversalSubtitleManager.setOffset` is older, rewrites the
  file, and adds up with it.
- **What is kept.** Look, size, position and the choice to replace styles are one preference for every
  video, in `localStorage` under `lightbird-captions`. The timing is kept for one subtitle of one
  video, for the last 200 of them, under `lightbird-caption-timing`. The video and subtitle are stored
  as a hash, so no file name and no signed address is in there.
- **Which video it is.** A file is known by its name and size, and a stream by its whole address. An
  address that is signed anew on each visit is another video, unless the page names it with
  `media-id` or the `id` of a playlist entry (`<lightbird-player>`). The timing for a `blob:` address
  lasts until another video opens.
- **Position** is in percent of the free room, so captions stay inside the video at each size, zoom and
  rotation. Without one, a cue goes where its WebVTT settings say.

How a subtitle's own style and the viewer's compose:

| Subtitle | Timing | Look, size, position |
| --- | --- | --- |
| WebVTT, SRT and plain text inside a file | Applies | Apply. Bold, italic and underline stay. |
| ASS and SSA inside a file | Applies | Only after the viewer chooses "Replace the style of this subtitle". It then shows as plain text. |
| HLS and DASH subtitles | Applies | Apply |
| HLS that the browser plays itself, as on an iPhone | Not available | Not available. The menu points to the caption settings of the device. |
| Pictures (PGS, VobSub) | The player cannot show these yet. Timing and position are meant to apply, look and size cannot. | |

The browser draws captions itself in picture-in-picture and in the fullscreen video of an iPhone. There
they have its look and their own times. After a seek in a stream with a later timing, a cue from before
the new position can be missing, because a stream only loads subtitles from there on.

### Load state

`@lightbird/core/load-state` is experimental. A `LoadStateTracker` follows one video element and tells what
it waits for. `LightBirdPlayer` and `<lightbird-player>` draw their loading, buffering and error screens from it.

- **The player reports** what the element cannot know: `start()` before it opens a source, `setProgress()`
  during a conversion, `attached()` once the element has the source, `fail()` and `reset()`. `start('switching')`
  is for another audio track. Everything else is read from the element given to `observe()`.
- **`stage`** changes at once. **`visible`** becomes true when a wait has outlasted `delay`, which is
  `DEFAULT_LOADING_DELAY` (500 ms) unless you set another. A wait that goes on through several stages counts as one.
  Until the wait shows, a new source starts the count again, and so does each seek that follows another.
  A wait that shows already stays.
- **`progress`** is a number only while a conversion reports one. Otherwise it is `null`, and a page should
  show that something happens without saying how much.
- **Seeking is not buffering.** `seeking` lasts until the new position has a picture. A seek before the first
  picture, such as to where the viewer left off, belongs to `opening`, and one during `buffering` stays `buffering`. `buffering` is playback
  that has run dry. Neither is reported while the video is paused with a picture, or has ended.
- **A failure** is visible at once, with any delay. It stays until something else is opened, the same
  video loads after all, or `reset()` returns to `idle`.

The stages have no order that a page can rely on, and more can be added.

### Parts, content and fullscreen of the page

Both players let a page change their look, without another source of truth. The names are stable, and listed in
the README of [the element](../packages/web-component/README.md#styling) and [the React player](../packages/ui/README.md#your-own-look).

| | `<lightbird-player>` | `LightBirdPlayer` |
| --- | --- | --- |
| Buttons, timeline | `::part(play-button)`, `::part(timeline)` | `.lb-play-button`, `.lb-timeline` |
| Sizes and colours | `--lb-timeline-*`, `--lb-caption-*`, `--lb-icon-size` | The same |
| Icons | `slot="icon-play"` | `icons={{ play }}` |
| Loading | `slot="loading"` with `loadstatechange` | `renderLoading` |
| Failure | `slot="error"` with `loadstatechange` | `renderError` |
| Taking fullscreen over | `fullscreenrequest`, `reportFullscreen()` | `onFullscreenRequest`, `fullscreen` |

- **Content of the page** shows exactly when the player's own would, from the same [load state](#load-state). The player
  goes on announcing waits and errors, so that content must not be a live region.
- **Fullscreen** is on when the page reports it, when the browser shows the player or its video in fullscreen, or when
  an iPhone plays the video in its own player. A request that is refused changes nothing. Once fullscreen ends, a focus that was lost
  returns to where it was.
- **Escape** asks the page to leave only while the page has reported fullscreen. The browser handles its own.
- **Removal** of the player ends its listeners and drops what the page reported, without a request.

`@lightbird/core/fullscreen` is experimental. Its `FullscreenController` is what both players use. `useFullscreen` wraps it.

### Playback diagnostics

`@lightbird/core/diagnostics` is experimental and opt-in. A `PlaybackDiagnostics` belongs
to one player. Call `start(video, { player, backend, network })` before the source is set, and
`end()` before the player is destroyed. Another `start()` ends the session before it as
`replaced`. `LightBirdPlayer` does this itself when it gets one as its `diagnostics` prop.
The custom element has no such option yet.

- **Privacy.** Events hold fixed codes and numbers. URLs, file and track names, titles, error
  text and the browser's identity are never read into them. The library makes no requests:
  `onEvent` hands each event to the host, and `export()` returns plain data.
- **Startup** runs from `start()` to the first frame on screen, whether or not playback has begun.
- **Stalls** are waits during playback. The cause is `network` when the buffer of a download ran
  empty, `decoder` when at least a second was buffered, and `unknown` otherwise. hls.js nudges
  the position to recover. That belongs to the stall and is not a seek.
- **Seeks** run from `seeking` to `seeked`. Seeks before playback begins are marked `startup`
  and left out of the percentiles: they restore a position or capture a picture.
- **Path** names the engine and what decodes the sound. `softwareVideo` is set while LightBird
  decodes the picture as well, with the codec and the reason. `audioDecoder` is `null` for a player
  of your own that does not report it with `getPlaybackPath()`.
- **A missing value is `null`**, with the reason in `unavailable`. Firefox before version 132 has
  no frame callback, for example, so it has no startup time.

A session keeps its last 500 events and a recording its last 10 sessions. Both limits are
options, and the metrics cover the events that were dropped.

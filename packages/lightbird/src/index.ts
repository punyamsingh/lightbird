/**
 * Stable 1.0 entry point for the player engine. Compatible additions are
 * allowed. Removing exports or changing stable signatures requires a major release.
 * @see docs/public-api.md
 */

// Configuration
export { configureLightBird } from './config'
export type { LightBirdConfig } from './config'

// Player factory + interface
export { createVideoPlayer, prepareVideoPlayer } from './video-processor'
export type { VideoPlayer, ProcessedFile } from './video-processor'

export type {
  MediaSource, MediaSourceOptions, MediaSourceType,
  MediaRenewalOptions, MediaRenewalRequest, RenewMediaSource,
  MediaRequest, MediaRequestKind, MediaRequestPolicy, MediaRequestRule,
} from './source'

// Individual players
export { SimplePlayer } from './players/simple-player'
export type { SimplePlayerFile } from './players/simple-player'
export { MKVPlayer, CancellationError } from './players/mkv-player'
export type { MKVPlayerFile } from './players/mkv-player'
export { HLSPlayer, isHlsUrl } from './players/hls-player'
export { DashPlayer } from './players/dash-player'
export { parseHlsCodec } from './utils/stream-codec'
export type { LiveWindow } from './utils/live-window'

// Subtitle pipeline
export { UniversalSubtitleManager } from './subtitles/subtitle-manager'
export { SubtitleConverter } from './subtitles/subtitle-converter'
export { applyOffsetToVtt, createOffsetVttUrl } from './subtitles/subtitle-offset'
export { ASSRenderer } from './subtitles/ass-renderer'

// Online subtitle search (VLSub-style hash matching) ships as its own entry
// point, `@lightbird/core/search`, to keep it off the budgeted base bundle.
// Only its types are re-exported here, and types cost nothing at runtime.

// Parsers
export { parseChaptersFromFFmpegLog, parseChaptersFromVtt } from './parsers/chapter-parser'
export { exportPlaylist, parseM3U8 } from './parsers/m3u-parser'

// Magnet link player (WebTorrent)
export {
  isMagnetUri,
  isVideoFile,
  getVideoFiles,
  hasAcceptedDisclaimer,
  acceptDisclaimer,
  getWebTorrentClient,
  destroyWebTorrentClient,
  VIDEO_EXTENSIONS,
  DEFAULT_TRACKERS,
  DISCLAIMER_KEY,
} from './magnet-player'

// Feature flags (OpenFeature)
export { FLAG_MAGNET_LINK, LIGHTBIRD_FEATURE_DOMAIN, initFeatureFlags } from './feature-flags'

// Utilities
export { parseMediaError, validateFile } from './utils/media-error'
export type { ParsedMediaError, MediaErrorType } from './utils/media-error'
export { extractNativeMetadata } from './utils/video-info'
export { captureVideoThumbnail, captureFrameAt } from './utils/video-thumbnail'
export { exportVideoFrame, downloadDataUrl, frameExportFilename } from './utils/frame-export'
export type { ExportFrameOptions } from './utils/frame-export'
export {
  loadShortcuts, saveShortcuts, matchesShortcut, isInteractiveElement,
  formatShortcutKey, DEFAULT_SHORTCUTS
} from './utils/keyboard-shortcuts'
export type { ShortcutBinding, ShortcutAction } from './utils/keyboard-shortcuts'
export { ProgressEstimator } from './utils/progress-estimator'
export { getFFmpeg, resetFFmpeg } from './utils/ffmpeg-singleton'
export { getLanguageName } from './utils/language-names'

// All types
export type {
  Chapter,
  PlaylistItem,
  Subtitle,
  SubtitleCue,
  SubtitleSearchResult,
  SubtitleSearchQuery,
  AudioTrack,
  VideoFilters,
  VideoMetadata,
  AudioTrackMeta,
  SubtitleTrackMeta,
  TorrentStatus,
  QualityLevel,
  PlaybackPath,
  HLSPlayerFile,
} from './types'
export { PlaybackError, playbackRequestError, describePlaybackError, describeNativePlaybackError } from './utils/playback-error'
export type { PlaybackAsset, PlaybackErrorCode, PlaybackErrorDetail, PlaybackStage, PlaybackBackend } from './utils/playback-error'
export type { PlaybackWarning } from './utils/playback-warnings'

/**
 * Stable 1.0 React hooks and their public option and result types.
 * Compatible additions are allowed. Breaking changes require a major release.
 */
export { useVideoPlayback } from './use-video-playback'
export { useVideoFilters } from './use-video-filters'
export { useSubtitles } from './use-subtitles'
export type { UseSubtitlesOptions } from './use-subtitles'
export { useSubtitleSearch } from './use-subtitle-search'
export type {
  UseSubtitleSearchOptions,
  UseSubtitleSearchReturn,
  SubtitleSearchStatus,
  SubtitleSearchMode,
  SubtitleSearchRequest,
  SubtitleSearchSource,
} from './use-subtitle-search'
export { usePlaylist } from './use-playlist'
export { useKeyboardShortcuts } from './use-keyboard-shortcuts'
export type { ShortcutHandlers } from './use-keyboard-shortcuts'
export { useFullscreen } from './use-fullscreen'
export type { FullscreenRequest, UseFullscreenOptions } from './use-fullscreen'
export { usePictureInPicture } from './use-picture-in-picture'
export { useLoadState } from './use-load-state'
export type { UseLoadStateOptions, UseLoadStateReturn } from './use-load-state'
export { useProgressPersistence } from './use-progress-persistence'
export { useVideoInfo } from './use-video-info'
export { useHlsQuality } from './use-hls-quality'
export type { UseHlsQualityReturn } from './use-hls-quality'
export { useMediaSession } from './use-media-session'
export type { UseMediaSessionOptions } from './use-media-session'
export { useChapters } from './use-chapters'
export { useMagnet } from './use-magnet'
export type { UseMagnetReturn } from './use-magnet'
export { useSeekPreview } from './use-seek-preview'
export type { SeekPreviewState, UseSeekPreviewOptions } from './use-seek-preview'
export { useABLoop } from './use-ab-loop'
export type { ABLoopState } from './use-ab-loop'
export { useSmoothProgress } from './use-smooth-progress'
export { useTouchGestures } from './use-touch-gestures'
export type {
  TouchGestureHandlers,
  TouchGestureFeedback,
  UseTouchGesturesOptions,
  TouchGesturesState,
} from './use-touch-gestures'

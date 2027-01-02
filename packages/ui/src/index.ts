"use client";

/**
 * Stable 1.0 React components and their consumer-facing props.
 * Compatible additions are allowed. Breaking changes require a major release.
 */

// Full drop-in player
export { default as LightBirdPlayer, type LightBirdPlayerProps, type LoadingContent, type ErrorContent } from './lightbird-player'
export type { PlayerIcons, PlayerIconName } from './player-icons'

// Individual components (for custom layouts)
export { default as PlayerControls } from './player-controls'
export { default as PlaylistPanel } from './playlist-panel'
export { VideoOverlay } from './video-overlay'
export { SubtitleOverlay } from './subtitle-overlay'
export { PlayerErrorDisplay } from './player-error-display'
export { PlayerErrorBoundary } from './player-error-boundary'
export { VideoInfoPanel } from './video-info-panel'
export { SubtitleSearchPanel } from './subtitle-search-panel'
export type { SubtitleSearchPanelProps } from './subtitle-search-panel'
export { ShortcutSettingsDialog } from './shortcut-settings-dialog'

// Toaster (user adds to app root for toast notifications)
export { Toaster } from './primitives/toaster'

// Feature flag provider (wrap app root to enable OpenFeature flags)
export { FeatureFlagsProvider } from './feature-flags-provider'

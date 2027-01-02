/** What the element uses of the core. The standalone builds contain only this much of it. */
export type ElementCore = Pick<typeof import('@lightbird/core'),
  | 'configureLightBird' | 'createVideoPlayer' | 'prepareVideoPlayer' | 'DashPlayer' | 'HLSPlayer'
  | 'SubtitleConverter' | 'describeNativePlaybackError' | 'describePlaybackError'>;

/** What watches a file that the browser plays by itself. */
export type ElementWarnings = Pick<typeof import('@lightbird/core/diagnostics'), 'watchPlaybackWarnings'>;

// The standalone builds replace this file.
/** Loads the engines, with the first source that needs them. */
export const loadCore = (): Promise<ElementCore> => import('@lightbird/core');
/** Loads the checks for slow playback, which do not need the engines. */
export const loadWarnings = (): Promise<ElementWarnings> => import('@lightbird/core/diagnostics');

/** Loads the caption settings, with the first subtitle that the control bar lists. */
export const loadCaptions = (): Promise<typeof import('./captions')> => import('./captions');

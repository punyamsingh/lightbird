/** What the element uses of the core. The standalone builds contain only this much of it. */
export type ElementCore = Pick<typeof import('@lightbird/core'),
  | 'configureLightBird' | 'createVideoPlayer' | 'prepareVideoPlayer' | 'DashPlayer' | 'HLSPlayer'
  | 'SubtitleConverter' | 'describeNativePlaybackError' | 'describePlaybackError'>;

/** Loads the engines, with the first source that needs them. The standalone builds replace this file. */
export const loadCore = (): Promise<ElementCore> => import('@lightbird/core');

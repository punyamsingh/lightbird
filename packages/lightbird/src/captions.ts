/**
 * `@lightbird/core/captions`: how a viewer wants captions to look, where they sit and when they
 * show. Kept out of the base entry, which has a size budget.
 * @experimental
 */
export {
  CaptionSettings, describeCaptionOffset, CAPTION_LOOKS, CAPTION_OFFSET, CAPTION_SIZE,
} from './subtitles/caption-settings';
export type {
  CaptionLook, CaptionMedia, CaptionPosition, CaptionPreferences, CaptionState, CaptionTrack,
} from './subtitles/caption-settings';
export { CaptionView, captionCss, CAPTIONS_DRAWN } from './subtitles/caption-view';

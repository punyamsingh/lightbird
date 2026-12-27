/** The share of the stage that must be on screen for an open video to take the page over. */
export const STAGE_FOCUS_RATIO = 0.5;

/** A device whose only pointer is a finger. home.css moves the video's top bar on the same condition. */
export const TOUCH_ONLY = "(hover: none) and (pointer: coarse)";

/** What the stage holds: nothing, or a video that is paused or playing. */
export type StageVideo = "none" | "paused" | "playing";

/**
 * Whether the page steps back for the video: the navigation leaves and the background scene
 * fades. It does while a video is open and at least half of the stage is on screen, so
 * scrolling down to read the page brings the navigation back.
 *
 * On a touch screen that way out is not there: a swipe over the picture sets the volume or the
 * brightness and scrolls nothing. So there the page steps back only while the video plays, and
 * pausing brings the navigation back.
 */
export function stageHasFocus(video: StageVideo, visibleRatio: number, touchOnly: boolean): boolean {
  if (video === "none" || visibleRatio < STAGE_FOCUS_RATIO) return false;
  return video === "playing" || !touchOnly;
}

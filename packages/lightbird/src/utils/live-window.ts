/** The part of a live stream that can be played now. */
export interface LiveWindow {
  /** Native HLS does not expose its playlist type. */
  kind: 'live' | 'event' | 'unknown';
  start: number;
  edge: number;
  target: number;
  canSeek: boolean;
}

/** Seeks within the window, or without a time to where live playback belongs. */
export function seekInWindow(video: HTMLMediaElement, live: LiveWindow | null, time?: number): void {
  if (!live || live.edge <= live.start) return;
  if (time === undefined) video.currentTime = live.target;
  else if (live.canSeek && Number.isFinite(time)) video.currentTime = Math.max(live.start, Math.min(live.edge, time));
}

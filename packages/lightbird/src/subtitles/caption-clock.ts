/** On a video element: how many seconds later than written its cues are due. */
const OFFSET = Symbol.for('@lightbird/core/caption-offset');
export const OFFSET_CHANGE = 'lightbird:captionoffset';

type TimedVideo = HTMLVideoElement & { [OFFSET]?: number };

/** Longest wait in ms before looking again, for cues that arrive and for changes of speed. */
const LOOK_AGAIN = 250;

export const captionOffset = (video: HTMLVideoElement): number => (video as TimedVideo)[OFFSET] ?? 0;

/** Shows the cues of a video later, or earlier when negative. The cues keep their own times. */
export function setCaptionOffset(video: HTMLVideoElement, seconds: number): void {
  if (captionOffset(video) === seconds) return;
  (video as TimedVideo)[OFFSET] = seconds;
  video.dispatchEvent(new Event(OFFSET_CHANGE));
}

/**
 * Calls back with the cues that are due, at once and after every change. The track has to be
 * `showing` or `hidden`. Returns a function that stops it.
 */
export function watchCues(video: HTMLVideoElement, track: TextTrack, onChange: (cues: TextTrackCue[]) => void): () => void {
  const element = Array.from(video.querySelectorAll('track')).find((candidate) => candidate.track === track);
  let shown: TextTrackCue[] | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const report = (due: TextTrackCue[]) => {
    if (shown?.length === due.length && shown.every((cue, index) => cue === due[index])) return;
    shown = due;
    onChange(due);
  };
  const look = () => {
    clearTimeout(timer);
    const offset = captionOffset(video);
    const time = video.currentTime - offset;
    const cues = Array.from(track.cues ?? track.activeCues ?? []);
    report(track.cues ? cues.filter(({ startTime, endTime }) => startTime <= time && time < endTime) : cues);
    if (!offset) return;
    // The browser only says when cues are due at their own times.
    const next = Math.min(...cues.flatMap(({ startTime, endTime }) => [startTime, endTime]).filter((at) => at > time));
    timer = setTimeout(look, Math.min(LOOK_AGAIN, Math.max(4, (next - time) * 1000 / (video.playbackRate || 1))));
  };
  const onCueChange = () => {
    if (!captionOffset(video)) report(Array.from(track.activeCues ?? []));
  };

  track.addEventListener('cuechange', onCueChange);
  // The browser has not worked out the active cues yet when a file has just loaded.
  element?.addEventListener('load', look);
  video.addEventListener('seeking', look);
  video.addEventListener(OFFSET_CHANGE, look);
  look();
  return () => {
    clearTimeout(timer);
    track.removeEventListener('cuechange', onCueChange);
    element?.removeEventListener('load', look);
    video.removeEventListener('seeking', look);
    video.removeEventListener(OFFSET_CHANGE, look);
  };
}

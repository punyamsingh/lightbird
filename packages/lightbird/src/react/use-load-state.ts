import { useEffect, useState, type RefObject } from "react";
import { DEFAULT_LOADING_DELAY, LoadStateTracker, type LoadState } from "../load-state";

/** @experimental */
export interface UseLoadStateOptions {
  /** Milliseconds before a wait shows. 0 shows it at once, `Infinity` never. Defaults to 500. */
  delay?: number;
}

/** @experimental */
export interface UseLoadStateReturn {
  /** What to show. A wait shows once `visible` is true, and an error at once. */
  state: LoadState;
  /** Tell it what is being loaded. It stays the same object. */
  tracker: LoadStateTracker;
}

/**
 * Tells what the video waits for, without a flash for short waits.
 * @experimental
 */
export function useLoadState(
  videoRef: RefObject<HTMLVideoElement | null>,
  { delay = DEFAULT_LOADING_DELAY }: UseLoadStateOptions = {},
): UseLoadStateReturn {
  const [tracker] = useState(() => new LoadStateTracker());
  const [state, setState] = useState(tracker.state);

  useEffect(() => { tracker.delay = delay; }, [tracker, delay]);

  useEffect(() => {
    setState(tracker.state);
    const unsubscribe = tracker.subscribe(setState);
    const release = videoRef.current ? tracker.observe(videoRef.current) : undefined;
    return () => {
      unsubscribe();
      release?.();
      tracker.reset();
    };
  }, [tracker, videoRef]);

  return { state, tracker };
}

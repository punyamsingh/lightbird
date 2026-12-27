import { useEffect, RefObject } from "react";

const STORAGE_PREFIX = "lightbirdplayer-";
const SAVE_DEBOUNCE_MS = 5000;

export function useProgressPersistence(
  videoRef: RefObject<HTMLVideoElement | null>,
  currentVideoName: string | null
) {
  // Restore saved position when video changes
  useEffect(() => {
    if (!currentVideoName || !videoRef.current) return;
    const saved = localStorage.getItem(`${STORAGE_PREFIX}${currentVideoName}`);
    if (saved) {
      const time = parseFloat(saved);
      if (!isNaN(time)) videoRef.current.currentTime = time;
    }
  }, [currentVideoName, videoRef]);

  // Save current position (debounced); flush immediately on cleanup
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !currentVideoName) return;

    const key = `${STORAGE_PREFIX}${currentVideoName}`;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // The position this video last reported. The element cannot be asked when
    // the video goes away: by then it may already hold the next source, at zero.
    let position: number | null = null;

    const onTimeUpdate = () => {
      position = el.currentTime;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        localStorage.setItem(key, String(position));
      }, SAVE_DEBOUNCE_MS);
    };
    // A video that played to its end starts from the beginning next time.
    // Saved at its end, it would open there and end again at once.
    const onEnded = () => {
      position = 0;
    };

    el.addEventListener("timeupdate", onTimeUpdate);
    el.addEventListener("ended", onEnded);
    return () => {
      el.removeEventListener("timeupdate", onTimeUpdate);
      el.removeEventListener("ended", onEnded);
      if (timer) clearTimeout(timer);
      // Saved as the video goes away, on a switch or an unmount. A video that
      // reported no position keeps the one saved before.
      if (position !== null) localStorage.setItem(key, String(position));
    };
  }, [currentVideoName, videoRef]);
}

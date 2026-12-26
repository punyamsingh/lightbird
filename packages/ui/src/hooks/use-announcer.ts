import { useCallback, useState } from "react";

/**
 * Text for a polite live region. Keyboard shortcuts change playback without
 * moving focus, so nothing else tells a screen reader user what happened.
 * Render `message` inside an element with `role="status"`.
 */
export function useAnnouncer() {
  const [message, setMessage] = useState("");

  const announce = useCallback((text: string) => {
    // Screen readers skip a live region whose text did not change. A trailing
    // no-break space makes a repeated message, such as "Volume 100%" on a
    // second key press, a new string that is spoken the same way.
    setMessage((previous) => (previous === text ? `${text}\u00A0` : text));
  }, []);

  return { message, announce };
}

/** Seconds as `m:ss` or `h:mm:ss`, the way a person would read a position. */
export function spokenTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const ss = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

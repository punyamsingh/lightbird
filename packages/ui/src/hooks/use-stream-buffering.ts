import { useEffect, useState, type RefObject } from "react";

/** `starting` until the first picture is there, `waiting` when playback has run dry. */
export type StreamBuffering = "starting" | "waiting" | null;

/** A gap shorter than this passes without a word. */
const SHOW_AFTER_MS = 400;
const EVENTS = ["loadstart", "waiting", "seeking", "canplay", "playing", "seeked", "timeupdate", "error"];

/** Tells what a stream waits for. `url` is the stream that is open, or null to watch nothing. */
export function useStreamBuffering(videoRef: RefObject<HTMLVideoElement | null>, url: string | null): StreamBuffering {
  const [state, setState] = useState<{ url: string | null; started: boolean; waiting: boolean }>({ url: null, started: false, waiting: false });

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !url) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let started = false;
    setState({ url, started: false, waiting: false });
    const update = () => {
      const ready = video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA || video.ended || Boolean(video.error);
      if (ready) {
        clearTimeout(timer);
        timer = undefined;
        started = true;
        setState((s) => (s.started && !s.waiting && s.url === url ? s : { url, started: true, waiting: false }));
      } else if (started && !timer) {
        timer = setTimeout(() => setState({ url, started: true, waiting: true }), SHOW_AFTER_MS);
      }
    };
    update();
    for (const name of EVENTS) video.addEventListener(name, update);
    return () => {
      clearTimeout(timer);
      for (const name of EVENTS) video.removeEventListener(name, update);
    };
  }, [videoRef, url]);

  if (!url) return null;
  if (state.url !== url || !state.started) return "starting";
  return state.waiting ? "waiting" : null;
}

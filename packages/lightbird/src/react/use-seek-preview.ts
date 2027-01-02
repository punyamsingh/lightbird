import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { PREVIEW, type PreviewableVideo } from "../utils/preview-source";
import { captureFrameAt } from "../utils/video-thumbnail";

export interface SeekPreviewState {
  /** Data URL of the captured frame for the hovered position, or `null`. */
  thumbnail: string | null;
  /** Hovered timestamp (seconds) the preview corresponds to, or `null`. */
  time: number | null;
  /** Request a preview at a hovered timestamp. Debounced and cached. */
  requestPreview: (timeSeconds: number) => void;
  /** Dismiss the preview, e.g. when the pointer leaves the seek bar. */
  clearPreview: () => void;
}

export interface UseSeekPreviewOptions {
  /** Debounce window in ms before a frame is captured. Default `120`. */
  debounceMs?: number;
  /** Captured thumbnail width in pixels. Default `160`. */
  width?: number;
  /** Captured thumbnail height in pixels. Default `90`. */
  height?: number;
}

/** The file of the main video, and the access it is read with. */
function previewSource(main: HTMLVideoElement | null) {
  const src = main?.currentSrc || main?.src || "";
  const crossOrigin = main?.crossOrigin === "use-credentials" ? "use-credentials" : "anonymous";
  return { src, crossOrigin, key: `${crossOrigin} ${src}` };
}

/**
 * Generates thumbnail previews for seek-bar hover.
 *
 * Captures frames from a dedicated offscreen video element kept in sync with
 * the main player's source, so scrubbing the preview never disturbs playback.
 * Captures are debounced and cached per whole second.
 */
export function useSeekPreview(
  videoRef: RefObject<HTMLVideoElement | null>,
  options: UseSeekPreviewOptions = {}
): SeekPreviewState {
  const { debounceMs = 120, width = 160, height = 90 } = options;

  const [thumbnail, setThumbnail] = useState<string | null>(null);
  const [time, setTime] = useState<number | null>(null);

  const offscreenRef = useRef<HTMLVideoElement | null>(null);
  const loadedKeyRef = useRef<string>("");
  const cacheRef = useRef<Map<number, string>>(new Map());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Monotonic counter — lets async captures detect they have been superseded.
  const requestSeqRef = useRef(0);

  const syncOffscreenSource = useCallback((): HTMLVideoElement | null => {
    const { src, crossOrigin, key } = previewSource(videoRef.current);
    if (!src) return null;

    if (!offscreenRef.current) {
      const v = document.createElement("video");
      v.muted = true;
      v.preload = "metadata";
      v.setAttribute("playsinline", "");
      offscreenRef.current = v;
    }

    const offscreen = offscreenRef.current;
    if (loadedKeyRef.current !== key) {
      loadedKeyRef.current = key;
      cacheRef.current.clear();
      // The preview reads the same file as the video, so it needs the same access.
      offscreen.crossOrigin = crossOrigin;
      const attach = (videoRef.current as PreviewableVideo)[PREVIEW];
      if (attach) attach(offscreen);
      else offscreen.src = src;
    }
    return offscreen;
  }, [videoRef]);

  const clearPreview = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    requestSeqRef.current += 1;
    setThumbnail(null);
    setTime(null);
  }, []);

  const requestPreview = useCallback(
    (timeSeconds: number) => {
      const main = videoRef.current;
      if (!main) return;

      const duration = main.duration;
      const hasDuration = !!duration && !Number.isNaN(duration);
      const clamped = hasDuration
        ? Math.max(0, Math.min(timeSeconds, duration))
        : Math.max(0, timeSeconds);
      setTime(clamped);
      if (!hasDuration) return;

      const seq = ++requestSeqRef.current;
      const bucket = Math.round(clamped);

      // The frames of another file, or of other access to it, do not count.
      const cached = loadedKeyRef.current === previewSource(main).key && cacheRef.current.get(bucket);
      if (cached) {
        setThumbnail(cached);
        return;
      }

      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        const offscreen = syncOffscreenSource();
        if (!offscreen) return;
        captureFrameAt(offscreen, bucket, width, height).then((dataUrl) => {
          if (seq !== requestSeqRef.current) return;
          if (dataUrl) {
            cacheRef.current.set(bucket, dataUrl);
            setThumbnail(dataUrl);
          }
        });
      }, debounceMs);
    },
    [videoRef, syncOffscreenSource, debounceMs, width, height]
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      const offscreen = offscreenRef.current;
      if (offscreen) offscreen.removeAttribute("src");
    };
  }, []);

  return { thumbnail, time, requestPreview, clearPreview };
}

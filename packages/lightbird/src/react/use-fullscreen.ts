import { useState, useEffect, useCallback, useRef, type RefObject } from "react";
import { FullscreenController } from "../fullscreen";

/** The player is about to enter or leave fullscreen. */
export interface FullscreenRequest {
  /** `true` to enter, `false` to leave. */
  readonly fullscreen: boolean;
  /** Keeps the player from doing it. The page does it instead, and reports it with `fullscreen`. */
  preventDefault: () => void;
}

export interface UseFullscreenOptions {
  /** Asked before each change that the player makes, but not when the browser leaves fullscreen by itself. */
  onRequest?: (request: FullscreenRequest) => void;
  /** Whether the page makes the player fill the screen right now. */
  fullscreen?: boolean;
}

/** Track and toggle fullscreen for this player, including native Safari video and a fullscreen of the page. */
export function useFullscreen(containerRef: RefObject<HTMLDivElement | null>, { onRequest, fullscreen = false }: UseFullscreenOptions = {}) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isSupported, setIsSupported] = useState(false);
  const controllerRef = useRef<FullscreenController | null>(null);
  const onRequestRef = useRef(onRequest);
  useEffect(() => { onRequestRef.current = onRequest; }, [onRequest]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const controller = controllerRef.current = new FullscreenController({
      container,
      video: container.querySelector("video"),
      onRequest: (wanted) => {
        let taken = false;
        onRequestRef.current?.({ fullscreen: wanted, preventDefault: () => { taken = true; } });
        return taken;
      },
      onChange: setIsFullscreen,
    });
    setIsFullscreen(controller.isFullscreen);
    setIsSupported(controller.isSupported);
    return () => {
      controllerRef.current = null;
      controller.destroy();
    };
  }, [containerRef]);

  // After the effect above, which also starts over when React mounts a component twice.
  useEffect(() => { controllerRef.current?.report(fullscreen); }, [containerRef, fullscreen]);

  const toggle = useCallback(() => controllerRef.current?.toggle(), []);

  return { isFullscreen, isSupported: isSupported || !!onRequest, toggle };
}

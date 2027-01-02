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
  const boundRef = useRef<{ container: HTMLElement; controller: FullscreenController } | null>(null);
  const onRequestRef = useRef(onRequest);
  useEffect(() => { onRequestRef.current = onRequest; }, [onRequest]);
  const reportedRef = useRef(fullscreen);

  /** Follows the element that the ref holds now. It can mount later, or be another one. */
  const bind = useCallback(() => {
    const container = containerRef.current;
    if (container === (boundRef.current?.container ?? null)) return;
    boundRef.current?.controller.destroy();
    boundRef.current = null;
    if (!container) {
      setIsFullscreen(false);
      setIsSupported(false);
      return;
    }
    const controller = new FullscreenController({
      container,
      video: container.querySelector("video"),
      onRequest: (wanted) => {
        let taken = false;
        onRequestRef.current?.({ fullscreen: wanted, preventDefault: () => { taken = true; } });
        return taken;
      },
      onChange: setIsFullscreen,
    });
    boundRef.current = { container, controller };
    controller.report(reportedRef.current);
    setIsFullscreen(controller.isFullscreen);
    setIsSupported(controller.isSupported);
  }, [containerRef]);

  useEffect(() => {
    reportedRef.current = fullscreen;
    boundRef.current?.controller.report(fullscreen);
  }, [fullscreen]);
  // After every render: a ref does not tell when its element changes.
  useEffect(bind);
  useEffect(() => () => {
    boundRef.current?.controller.destroy();
    boundRef.current = null;
  }, []);

  const toggle = useCallback(() => {
    // The element can have mounted without a render of this component.
    bind();
    boundRef.current?.controller.toggle();
  }, [bind]);

  return { isFullscreen, isSupported: isSupported || !!onRequest, toggle };
}

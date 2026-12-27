import type { RunningScene } from "./scene";
import { whenIdle } from "./when-idle";

/** The latest the scene starts loading after the page has rendered, however busy the browser is. */
const LOAD_TIMEOUT = 2000;

/**
 * Loads the scene once the browser is idle and starts it inside `host`. Returns a function that
 * stops it, whichever of those stages it has reached.
 */
function startWhenIdle(host: HTMLElement): () => void {
  let stopped = false;
  let scene: RunningScene | null = null;
  const cancel = whenIdle(() => {
    // The drawing code and its renderer stay out of the page's own bundle.
    import("./scene")
      .then(({ startScene }) => {
        if (!stopped) scene = startScene(host);
      })
      .catch((error: unknown) => {
        // The page is complete without its background, so only a developer needs to hear of it.
        if (process.env.NODE_ENV !== "production") console.warn("The background scene did not start.", error);
      });
  }, LOAD_TIMEOUT);

  return () => {
    stopped = true;
    cancel();
    scene?.dispose();
  };
}

/**
 * Shows the scene inside `host` until the returned function is called. Mounting, unmounting and
 * mounting again, as React does in development, leaves one scene running.
 *
 * A forced-colours theme picks the page's colours itself and may set dark text on a light
 * ground, which a black canvas behind it would undo, so the scene stays off while one is on.
 */
export function mountScene(host: HTMLElement): () => void {
  const forcedColors = window.matchMedia("(forced-colors: active)");
  let stop: (() => void) | null = null;
  const sync = () => {
    stop?.();
    stop = forcedColors.matches ? null : startWhenIdle(host);
  };
  sync();
  forcedColors.addEventListener("change", sync);

  return () => {
    forcedColors.removeEventListener("change", sync);
    stop?.();
  };
}

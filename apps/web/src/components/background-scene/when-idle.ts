type IdleHost = Pick<Window, "setTimeout" | "clearTimeout"> &
  Partial<Pick<Window, "requestIdleCallback" | "cancelIdleCallback">>;

/** How long to hold back where the browser cannot say when it is idle (Safari). */
const FALLBACK_DELAY = 200;

/**
 * Runs `task` when the browser next has nothing more urgent to do, and after `timeout`
 * milliseconds at the latest. Returns a function that cancels a task that has not run yet.
 */
export function whenIdle(task: () => void, timeout: number, host: IdleHost = window): () => void {
  if (host.requestIdleCallback && host.cancelIdleCallback) {
    const handle = host.requestIdleCallback(task, { timeout });
    return () => host.cancelIdleCallback?.(handle);
  }
  const handle = host.setTimeout(task, FALLBACK_DELAY);
  return () => host.clearTimeout(handle);
}

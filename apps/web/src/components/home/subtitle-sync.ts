/** How far one press of Earlier or Later moves the subtitles, in seconds. */
export const SYNC_STEP = 0.5;
/** The furthest the demo shifts the subtitles either way, in seconds. */
export const SYNC_LIMIT = 5;

/** Moves the offset by `delta` seconds and keeps it within the limit. */
export function shiftOffset(offset: number, delta: number): number {
  return Math.min(SYNC_LIMIT, Math.max(-SYNC_LIMIT, offset + delta));
}

/** The offset as the player's menu shows it: "+0.5s", "0.0s", "−1.5s". */
export function formatOffset(offset: number): string {
  const sign = offset > 0 ? "+" : offset < 0 ? "−" : "";
  return `${sign}${Math.abs(offset).toFixed(1)}s`;
}

/** The offset in words, for a screen reader: "0.5 seconds later", "1 second earlier", "In sync". */
export function describeOffset(offset: number): string {
  if (offset === 0) return "In sync";
  const seconds = Math.abs(offset);
  return `${seconds} ${seconds === 1 ? "second" : "seconds"} ${offset > 0 ? "later" : "earlier"}`;
}

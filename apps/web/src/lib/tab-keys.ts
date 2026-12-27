/**
 * The tab a key press moves to in a horizontal tab list: the arrows step and wrap around,
 * Home and End jump to the ends. Any other key returns null and is left to the browser.
 */
export function tabForKey(key: string, current: number, count: number): number | null {
  switch (key) {
    case "ArrowRight":
      return (current + 1) % count;
    case "ArrowLeft":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

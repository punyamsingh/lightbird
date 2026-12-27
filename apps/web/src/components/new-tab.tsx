/** What makes a link open a new tab, without handing that tab a way back to this page. */
export const newTab = { target: "_blank", rel: "noopener noreferrer" } as const;

/** Says in words that a link opens a new tab, for a reader who does not see the page. It closes the link's text. */
export function NewTabNote() {
  return <span className="sr-only"> (opens in a new tab)</span>;
}

/** Whether a drag carries files from the visitor's device, rather than text or a link from a page. */
export function carriesFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes("Files") ?? false;
}

/**
 * Tells `report` when files start being dragged over the window and when they stop, until
 * `signal` aborts. It only listens: every handler is passive and nothing is ever cancelled.
 */
export function watchFileDrag(report: (dragging: boolean) => void, signal: AbortSignal): void {
  // Capturing, so a handler on the page that stops an event cannot keep it from being counted.
  const capturing = { passive: true, capture: true, signal };
  // Entering a child fires before leaving its parent, so count how deep the drag is.
  let depth = 0;
  let dragging = false;

  const set = (next: boolean) => {
    if (!next) depth = 0;
    if (dragging === next) return;
    dragging = next;
    report(next);
  };
  const end = () => set(false);

  window.addEventListener(
    "dragenter",
    (event) => {
      if (!carriesFiles(event)) return;
      depth++;
      set(true);
    },
    capturing,
  );
  window.addEventListener(
    "dragleave",
    (event) => {
      if (carriesFiles(event) && --depth <= 0) end();
    },
    capturing,
  );
  // Neither is followed by a dragleave for the elements the drag was still inside.
  window.addEventListener("drop", end, capturing);
  window.addEventListener("dragend", end, capturing);
}

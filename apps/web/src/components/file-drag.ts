type Drag = { dataTransfer: DataTransfer | null };

/** Whether a drag carries anything the browser would open as a file, dragged images included. */
export function carriesFiles({ dataTransfer }: Drag): boolean {
  return dataTransfer?.types.includes("Files") ?? false;
}

/**
 * Whether a drag carries files from the visitor's device. An image dragged from a page counts as
 * a file too, but brings its markup along.
 */
export function carriesDeviceFiles(drag: Drag): boolean {
  return carriesFiles(drag) && !drag.dataTransfer?.types.includes("text/html");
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
      if (!carriesDeviceFiles(event)) return;
      depth++;
      set(true);
    },
    capturing,
  );
  window.addEventListener(
    "dragleave",
    (event) => {
      if (carriesDeviceFiles(event) && --depth <= 0) end();
    },
    capturing,
  );
  // Neither is followed by a dragleave for the elements the drag was still inside.
  window.addEventListener("drop", end, capturing);
  window.addEventListener("dragend", end, capturing);
}

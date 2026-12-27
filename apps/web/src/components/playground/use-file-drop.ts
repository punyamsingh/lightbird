"use client";

import { useState, type DragEvent } from "react";

/** A file from the visitor's device, rather than text or a link dragged across the page. */
const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

/**
 * Makes an element a place to drop a file: spread `zone` on it. `dragging` is true while a
 * file is held over the element or anything inside it. Other drags are left to the browser.
 */
export function useFileDrop(onFile: (file: File) => void) {
  const [dragging, setDragging] = useState(false);

  const zone = {
    onDragOver(event: DragEvent) {
      if (!carriesFiles(event)) return;
      // Accepts the drop. Left alone, the browser would open the file in place of the page.
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setDragging(true);
    },
    onDragLeave(event: DragEvent) {
      // Moving between the element's own children is not leaving it.
      const { relatedTarget } = event;
      if (!(relatedTarget instanceof Node && event.currentTarget.contains(relatedTarget))) setDragging(false);
    },
    onDrop(event: DragEvent) {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      const file = event.dataTransfer.files[0];
      if (file) onFile(file);
    },
  };

  return { dragging, zone };
}

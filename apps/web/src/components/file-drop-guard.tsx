"use client";

import { useEffect } from "react";
import { carriesFiles, watchFileDrag } from "@/components/file-drag";

/** On the root element while files are dragged over the window. The stylesheet reads it. */
const FILE_DRAG_ATTRIBUTE = "data-file-drag";

/**
 * Keeps a file that misses the player from replacing the site. A browser opens a file dropped
 * on a page that does not take it, and an open video and its playlist would go with the page.
 * Here such a drop is refused, on every page. While files are dragged the root element says
 * so, and the island lets them through to the player under it.
 *
 * Drags of text and links are left to the browser.
 */
export function FileDropGuard() {
  useEffect(() => {
    const root = document.documentElement;
    const listeners = new AbortController();
    const { signal } = listeners;

    // On the window, on the way up: a drop zone has had its turn by now, and has cancelled
    // the events of a drag it takes.
    const refuse = (event: DragEvent) => {
      if (event.defaultPrevented || !carriesFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", refuse, { signal });
    window.addEventListener("drop", refuse, { signal });
    watchFileDrag((dragging) => root.toggleAttribute(FILE_DRAG_ATTRIBUTE, dragging), signal);

    return () => {
      listeners.abort();
      root.removeAttribute(FILE_DRAG_ATTRIBUTE);
    };
  }, []);
  return null;
}

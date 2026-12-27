import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";

/** True for files dragged in from the device. Dragged text, links, and page elements carry other types. */
function carriesFiles(dataTransfer: DataTransfer | null): boolean {
  const types = Array.from(dataTransfer?.types ?? []);
  return types.includes("Files") && !types.includes("text/html");
}

/**
 * An image dragged from a web page also counts as a file, and brings its markup along. It is not
 * a video to play, but left alone it can open in place of the page. Refuses it, if it is one.
 */
function refuseImage(event: DragEvent): void {
  if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "none";
}

/**
 * Turns an element into a drop zone for files. Spread `dropZoneProps` onto it.
 * Drags that carry no files are left alone, so they keep their default
 * behaviour and other drag-and-drop code on the page is unaffected. An image
 * dragged from a web page is refused.
 */
export function useFileDrop<T extends HTMLElement = HTMLElement>(onDrop: (files: FileList) => void) {
  const [isDraggingFiles, setDraggingFiles] = useState(false);
  // dragenter and dragleave fire for every element the pointer crosses, and
  // the next element is entered before the last one is left. The drag is over
  // the zone for as long as one entered element has not been left.
  const entered = useRef(new Set<EventTarget>());

  const endDrag = useCallback(() => {
    entered.current.clear();
    setDraggingFiles(false);
  }, []);

  // No dragleave follows a drop, and none reaches the zone if the drag ends
  // while the element under the pointer is no longer in the page.
  useEffect(() => {
    if (!isDraggingFiles) return;
    window.addEventListener("drop", endDrag);
    window.addEventListener("dragend", endDrag);
    return () => {
      window.removeEventListener("drop", endDrag);
      window.removeEventListener("dragend", endDrag);
    };
  }, [isDraggingFiles, endDrag]);

  const dropZoneProps = {
    onDragEnter: (event: DragEvent<T>) => {
      if (!carriesFiles(event.dataTransfer)) return;
      event.preventDefault();
      entered.current.add(event.target);
      setDraggingFiles(true);
    },
    // A drop only fires on an element that cancels dragover.
    onDragOver: (event: DragEvent<T>) => {
      if (!carriesFiles(event.dataTransfer)) return refuseImage(event);
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (event: DragEvent<T>) => {
      if (!carriesFiles(event.dataTransfer)) return;
      entered.current.delete(event.target);
      // An element removed mid-drag never reports that the pointer left it.
      for (const target of entered.current) {
        if (target instanceof Node && !target.isConnected) entered.current.delete(target);
      }
      if (entered.current.size === 0) setDraggingFiles(false);
    },
    onDrop: (event: DragEvent<T>) => {
      if (!carriesFiles(event.dataTransfer)) return refuseImage(event);
      event.preventDefault();
      endDrag();
      onDrop(event.dataTransfer.files);
    },
  };

  return { isDraggingFiles, dropZoneProps };
}

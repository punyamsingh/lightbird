import { useEffect, type RefObject } from "react";

/** Lay the highlight over the element that matches `current`, or hide it when nothing does. */
function moveHighlight(container: HTMLElement, pill: HTMLElement, current: string, slide: boolean) {
  const target = container.querySelector<HTMLElement>(current);
  if (!target) {
    delete pill.dataset.placed;
    return;
  }
  // A highlight that is just appearing has nowhere to slide from.
  pill.style.transitionDuration = slide && "placed" in pill.dataset ? "" : "0s";
  pill.style.width = `${target.offsetWidth}px`;
  pill.style.height = `${target.offsetHeight}px`;
  pill.style.transform = `translate(${target.offsetLeft}px, ${target.offsetTop}px)`;
  pill.dataset.placed = "";
}

type SlidingHighlight = {
  /** Matches every element inside the container that the highlight can lie on. */
  items: string;
  /** Matches the one it lies on. */
  current: string;
  /** Whatever decides which element is current: the highlight slides when this changes. */
  selection: unknown;
  /**
   * Called with the container each time it or one of its items changes size. Pass a function
   * that keeps its identity between renders, or the container is watched afresh on each one.
   */
  onResize?: (container: HTMLElement) => void;
};

/**
 * A highlight that slides between the items of a row: the links of a navigation, the tabs of
 * a tab list, the buttons of a switch. The server renders the current item highlighted by its
 * own styles; once the pill is measured it carries `data-placed`, which is the stylesheet's
 * cue to show the pill and take the item's own highlight away.
 *
 * The container is the positioned element that the pill and the items are offset from. The
 * pill starts at its top left corner (`position: absolute; top: 0; left: 0`).
 */
export function useSlidingHighlight(
  containerRef: RefObject<HTMLElement | null>,
  pillRef: RefObject<HTMLElement | null>,
  { items, current, selection, onResize }: SlidingHighlight,
) {
  useEffect(() => {
    if (containerRef.current && pillRef.current) moveHighlight(containerRef.current, pillRef.current, current, true);
  }, [containerRef, pillRef, current, selection]);

  // The items change size when the web font arrives or the text is resized, and wrap when the
  // row runs out of room: follow without sliding. A browser without ResizeObserver keeps the
  // highlight where the selection last put it.
  useEffect(() => {
    const container = containerRef.current;
    const pill = pillRef.current;
    if (!container || !pill || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      moveHighlight(container, pill, current, false);
      onResize?.(container);
    });
    observer.observe(container);
    // An item can change size inside a container that keeps its own, as in a row that fills its column.
    for (const item of container.querySelectorAll(items)) observer.observe(item);
    return () => observer.disconnect();
  }, [containerRef, pillRef, items, current, onResize]);
}

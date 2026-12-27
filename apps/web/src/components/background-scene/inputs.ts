/** Set to "true" on the root element while a video plays; the scene steps back for it. */
const FOCUS_ATTRIBUTE = "data-focus-mode";
/** Marks the one element on a page, its main logo, that the icons keep clear of. */
const KEEPER_ATTRIBUTE = "data-scene-keeper";
/** Marks small text that an icon can drift behind. An icon over it does not light up. */
const QUIET_ATTRIBUTE = "data-scene-quiet";

export interface Inputs {
  /** Where the pointer is, in client pixels. Only meaningful while `pointerInside`. */
  readonly pointerX: number;
  readonly pointerY: number;
  readonly pointerInside: boolean;
  /** How far the page is scrolled, as of the last scroll event. */
  readonly scrollY: number;
  /**
   * Counts what may have moved the page under the scene: a scroll, or a change to the
   * document. A measurement of the page holds for as long as this stands still.
   */
  readonly pageMoves: number;
  /** Files are being dragged over the window. */
  readonly dragging: boolean;
  readonly focusMode: boolean;
  readonly reducedMotion: boolean;
  /** The element the icons keep clear of, if the page has one. */
  keeper(): Element | null;
  /** The elements whose text no icon lights up over. */
  quiet(): readonly Element[];
  dispose(): void;
}

function carriesFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes("Files") ?? false;
}

/**
 * Keeps track of everything on the page that the scene reacts to, and calls `onChange` when any
 * of it changes. It only listens: every handler is passive and nothing is ever cancelled.
 */
export function watchInputs(onChange: () => void): Inputs {
  const root = document.documentElement;
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const passive = { passive: true, signal: listeners.signal };
  // Capturing, so a handler on the page that stops an event cannot keep it from the scene.
  const capturing = { ...passive, capture: true };

  let keeper: Element | null = null;
  let keeperStale = true;
  let quiet: readonly Element[] = [];
  let quietStale = true;
  // Entering a child fires before leaving its parent, so count how deep the drag is.
  let dragDepth = 0;

  const inputs = {
    pointerX: 0,
    pointerY: 0,
    pointerInside: false,
    scrollY: window.scrollY,
    pageMoves: 0,
    dragging: false,
    focusMode: root.getAttribute(FOCUS_ATTRIBUTE) === "true",
    reducedMotion: motion.matches,

    keeper() {
      if (keeperStale) {
        keeper = document.querySelector(`[${KEEPER_ATTRIBUTE}]`);
        keeperStale = false;
      }
      return keeper;
    },

    quiet() {
      if (quietStale) {
        quiet = [...document.querySelectorAll(`[${QUIET_ATTRIBUTE}]`)];
        quietStale = false;
      }
      return quiet;
    },

    dispose() {
      listeners.abort();
      pageChanges.disconnect();
    },
  };

  const setDragging = (dragging: boolean) => {
    if (!dragging) dragDepth = 0;
    if (inputs.dragging === dragging) return;
    inputs.dragging = dragging;
    onChange();
  };

  window.addEventListener(
    "pointermove",
    (event) => {
      inputs.pointerX = event.clientX;
      inputs.pointerY = event.clientY;
      inputs.pointerInside = true;
      onChange();
    },
    capturing,
  );
  // Fires on the root when the pointer leaves the window, and when a finger lifts.
  root.addEventListener(
    "pointerleave",
    () => {
      inputs.pointerInside = false;
      onChange();
    },
    passive,
  );
  window.addEventListener(
    "scroll",
    () => {
      inputs.scrollY = window.scrollY;
      inputs.pageMoves++;
      onChange();
    },
    passive,
  );

  window.addEventListener(
    "dragenter",
    (event) => {
      if (!carriesFiles(event)) return;
      dragDepth++;
      setDragging(true);
    },
    capturing,
  );
  window.addEventListener(
    "dragleave",
    (event) => {
      if (carriesFiles(event) && --dragDepth <= 0) setDragging(false);
    },
    capturing,
  );
  window.addEventListener("drop", () => setDragging(false), capturing);

  motion.addEventListener(
    "change",
    () => {
      inputs.reducedMotion = motion.matches;
      onChange();
    },
    passive,
  );

  // The focus flag lives on the root, and the keeper and the quiet text come and go as pages
  // change under the layout, so one observer on the root covers all three.
  const pageChanges = new MutationObserver(() => {
    inputs.focusMode = root.getAttribute(FOCUS_ATTRIBUTE) === "true";
    keeperStale = true;
    quietStale = true;
    inputs.pageMoves++;
    onChange();
  });
  pageChanges.observe(root, {
    attributes: true,
    attributeFilter: [FOCUS_ATTRIBUTE, KEEPER_ATTRIBUTE, QUIET_ATTRIBUTE],
    childList: true,
    subtree: true,
  });

  return inputs;
}

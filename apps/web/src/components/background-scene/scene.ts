import { MAX_STEP, resizeFlock, stepFlock, type Circle, type Point, type Rect } from "@/lib/flock";
import { watchInputs } from "./inputs";
import { createPainter } from "./painter";
import { advanceScene, createSceneModel, type SceneFrame } from "./scene-model";

/** The clear space round the page's main logo is this many times as wide as the logo itself. */
const KEEPER_REACH = 1.05;
/** Unseen seconds at the start, so the icons have made room for the logo before they show. */
const SETTLING_SECONDS = 3;
/**
 * The longest a measurement of the page is kept, in milliseconds, while nothing has announced
 * a change. A transition or a late font moves the logo without a scroll, a resize or a change
 * to the document.
 */
const MEASUREMENT_MAX_AGE = 250;
/**
 * The shortest time between two drawn frames, in milliseconds. A 60 or 90 Hz screen draws every
 * frame. A faster one draws every second or third, which a slow drift does not show and which
 * halves the work.
 */
const MIN_FRAME_MS = 10;

export interface RunningScene {
  dispose(): void;
}

/**
 * Starts the background inside `host`, which must fill the viewport, and keeps it running until
 * disposed. Returns null, having changed nothing, when the browser cannot draw it.
 *
 * Frames are only requested while they would show something new: not while the tab is hidden,
 * not once the scene has faded out behind a video, and under reduced motion only for as long as
 * something is still settling after the page or the pointer moved.
 */
export function startScene(host: HTMLElement): RunningScene | null {
  const bounds = host.getBoundingClientRect();
  let width = bounds.width;
  let height = bounds.height;
  let resized = false;
  let request = 0;
  // The time and scroll position of the previous frame; the time is -1 while the loop is at rest.
  let lastTime = -1;
  let lastScroll = 0;

  const model = createSceneModel(width, height);
  const painter = createPainter(host, model.flock.icons.length, () => wake());
  if (!painter) return null;
  painter.resize(width, height);
  const inputs = watchInputs(() => wake());

  const field: Circle = { x: 0, y: 0, radius: 0 };
  const pointer: Point = { x: 0, y: 0 };

  // The page as last measured: the main logo as a circle and the quiet text as rectangles,
  // both in scene space, with when that was and how far the page had moved by then.
  let keeper: Circle | null = null;
  let quiet: Rect[] = [];
  let measuredAt = -Infinity;
  let measuredMoves = -1;
  let measuredPinned = false;

  /**
   * Measuring forces layout, so a measurement is kept until the page scrolls, the document,
   * the viewport or the motion setting changes, or the measurement has reached its age.
   */
  const measure = (now: number): void => {
    // Under reduced motion the icons stand still while the page scrolls, so the clear space
    // does too: it stays where the logo is with the page at the top. Following the logo up the
    // window would sweep it through icons that cannot drift out of its way.
    const pinned = inputs.reducedMotion;
    if (measuredMoves === inputs.pageMoves && measuredPinned === pinned && now - measuredAt < MEASUREMENT_MAX_AGE) return;
    measuredMoves = inputs.pageMoves;
    measuredPinned = pinned;
    measuredAt = now;

    const box = inputs.keeper()?.getBoundingClientRect();
    if (box && box.width > 0) {
      // Read here, beside the box it belongs with: `inputs.scrollY` is as old as the last
      // scroll event.
      const scrolled = pinned ? window.scrollY : 0;
      field.x = box.left + box.width / 2;
      field.y = height - (box.top + scrolled + box.height / 2);
      field.radius = box.width * KEEPER_REACH;
      keeper = field;
    } else {
      keeper = null;
    }

    quiet = [];
    for (const element of inputs.quiet()) {
      const { left, top, width: wide, height: tall } = element.getBoundingClientRect();
      // Text that is not laid out has no rectangle.
      if (wide > 0 && tall > 0) quiet.push({ left, right: left + wide, bottom: height - top - tall, top: height - top });
    }
  };

  const readPointer = (): Point | null => {
    if (!inputs.pointerInside) return null;
    pointer.x = inputs.pointerX;
    pointer.y = height - inputs.pointerY;
    return pointer;
  };

  // Dated before any frame, so the first frame measures the page as it is by then.
  measure(-Infinity);
  const frame: SceneFrame = {
    dt: MAX_STEP,
    scroll: 0,
    field: keeper,
    quiet,
    pointer: null,
    reducedMotion: inputs.reducedMotion,
    hidden: false,
    excited: false,
  };
  for (let settled = 0; settled < SETTLING_SECONDS; settled += MAX_STEP) stepFlock(model.flock, frame);

  const rest = (): void => {
    cancelAnimationFrame(request);
    request = 0;
    lastTime = -1;
  };

  const draw = (now: number): void => {
    request = 0;
    if (!painter.ready) return rest();
    if (lastTime >= 0 && !resized && now - lastTime < MIN_FRAME_MS) {
      request = requestAnimationFrame(draw);
      return;
    }

    // A new size is applied here, not as it is observed: resizing clears the canvas, and this
    // way the next thing to happen is always a fresh frame.
    if (resized) {
      resized = false;
      resizeFlock(model.flock, width, height);
      painter.resize(width, height);
    }

    const resumed = lastTime < 0;
    frame.dt = resumed ? 0 : (now - lastTime) / 1000;
    frame.scroll = resumed ? 0 : inputs.scrollY - lastScroll;
    measure(now);
    frame.field = keeper;
    frame.quiet = quiet;
    frame.pointer = readPointer();
    frame.reducedMotion = inputs.reducedMotion;
    frame.hidden = inputs.focusMode;
    frame.excited = inputs.dragging;
    lastTime = now;
    lastScroll = inputs.scrollY;

    const more = advanceScene(model, frame);
    painter.draw(model);
    if (more) request = requestAnimationFrame(draw);
    else rest();
  };

  const wake = (): void => {
    if (request !== 0 || document.hidden || !painter.ready) return;
    if (inputs.focusMode && model.presence === 0) return;
    request = requestAnimationFrame(draw);
  };

  const sizes = new ResizeObserver(([entry]) => {
    const box = entry.contentRect;
    if (box.width === width && box.height === height) return;
    width = box.width;
    height = box.height;
    resized = true;
    // The page is laid out afresh in a viewport of another size.
    measuredMoves = -1;
    wake();
  });
  sizes.observe(host);

  const onVisibilityChange = () => (document.hidden ? rest() : wake());
  document.addEventListener("visibilitychange", onVisibilityChange);

  return {
    dispose() {
      rest();
      sizes.disconnect();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      inputs.dispose();
      painter.dispose();
    },
  };
}

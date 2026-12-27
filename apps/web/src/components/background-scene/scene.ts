import { MAX_STEP, resizeFlock, stepFlock, type Circle, type Point } from "@/lib/flock";
import { watchInputs } from "./inputs";
import { createPainter } from "./painter";
import { advanceScene, createSceneModel, type SceneFrame } from "./scene-model";

/** The clear space round the page's main logo is this many times as wide as the logo itself. */
const KEEPER_REACH = 1.05;
/** Unseen seconds at the start, so the icons have made room for the logo before they show. */
const SETTLING_SECONDS = 3;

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

  /** The page's main logo as a circle in scene space. Measures layout, so once per frame only. */
  const readField = (): Circle | null => {
    const box = inputs.keeper()?.getBoundingClientRect();
    if (!box || box.width === 0) return null;
    field.x = box.left + box.width / 2;
    field.y = height - (box.top + box.height / 2);
    field.radius = box.width * KEEPER_REACH;
    return field;
  };

  const readPointer = (): Point | null => {
    if (!inputs.pointerInside) return null;
    pointer.x = inputs.pointerX;
    pointer.y = height - inputs.pointerY;
    return pointer;
  };

  const frame: SceneFrame = {
    dt: MAX_STEP,
    scroll: 0,
    field: readField(),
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
    frame.field = readField();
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

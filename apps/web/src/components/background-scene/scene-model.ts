import { approach, createFlock, stepFlock, stepSeconds, type Flock, type FlockStep } from "@/lib/flock";

/**
 * What the background shows, apart from how it is drawn: the flock, how present the whole scene
 * is, and how excited. No DOM and no renderer here, so the rules for when the scene moves, fades
 * and rests can be checked on their own.
 */
export interface SceneModel {
  readonly flock: Flock;
  /** 0 to 1: the whole scene fades out while a video plays and back in afterwards. */
  presence: number;
  /** 0 to 1: every icon glows a little while files are dragged over the window. */
  excite: number;
}

export interface SceneFrame extends FlockStep {
  /** The page asked the scene to step back, because a video is playing. */
  hidden: boolean;
  /** Files are being dragged over the window. */
  excited: boolean;
}

/** Floats written per icon: centre (2), quad size (1), turn about x, y and z (3), glow, fade. */
export const INSTANCE_STRIDE = 8;
/** The quad is this much larger than the logo it carries, which leaves room for the halo. */
export const QUAD_SCALE = 1.8;

const PRESENCE_RATE = 2.2;
const EXCITE_RATE = 4;

// A lit icon swells slightly. The glow is held below full strength, and dragged files raise it
// only part of the way a hover does.
const HOVER_SWELL = 0.06;
const GLOW_STRENGTH = 0.75;
const EXCITE_GLOW = 0.45;
// The farthest icons are the faintest.
const FAR_OPACITY = 0.55;
// The slow tumble: how far an icon leans about each axis, and how fast it rocks.
const TUMBLE_X = { lean: 0.3, rate: 0.28 };
const TUMBLE_Y = { lean: 0.55, rate: 0.35 };

export function createSceneModel(width: number, height: number, random?: () => number): SceneModel {
  return { flock: createFlock(width, height, random), presence: 0, excite: 0 };
}

/**
 * Moves the scene on by one frame. Returns whether another frame is needed: not once the scene
 * has faded out, and under reduced motion only while something is still settling.
 */
export function advanceScene(scene: SceneModel, frame: SceneFrame): boolean {
  const presenceTarget = frame.hidden ? 0 : 1;
  const exciteTarget = frame.excited ? 1 : 0;
  const dt = stepSeconds(frame.dt);
  scene.presence = approach(scene.presence, presenceTarget, PRESENCE_RATE, dt);
  scene.excite = approach(scene.excite, exciteTarget, EXCITE_RATE, dt);
  const unsettled = stepFlock(scene.flock, frame);

  if (frame.hidden && scene.presence === 0) return false;
  if (!frame.reducedMotion) return true;
  return unsettled || scene.presence !== presenceTarget || scene.excite !== exciteTarget;
}

/**
 * Writes what the renderer needs for each icon into `out` (`INSTANCE_STRIDE` floats apiece) and
 * returns how many icons, counted from the first, there are to draw.
 */
export function packInstances(scene: SceneModel, out: Float32Array): number {
  const { icons, time } = scene.flock;
  if (scene.presence === 0) return 0;

  let drawn = 0;
  for (let i = 0; i < icons.length; i++) {
    const icon = icons[i];
    const at = i * INSTANCE_STRIDE;
    out[at] = icon.x;
    out[at + 1] = icon.y;
    out[at + 2] = icon.size * QUAD_SCALE * (1 + HOVER_SWELL * icon.hover);
    out[at + 3] = Math.cos(time * TUMBLE_X.rate + icon.phase) * TUMBLE_X.lean;
    out[at + 4] = Math.sin(time * TUMBLE_Y.rate + icon.phase) * TUMBLE_Y.lean;
    out[at + 5] = icon.tilt + time * icon.spin;
    out[at + 6] = Math.max(icon.hover, scene.excite * EXCITE_GLOW) * GLOW_STRENGTH;
    out[at + 7] = scene.presence * icon.fade * (FAR_OPACITY + (1 - FAR_OPACITY) * icon.depth);
    if (icon.fade > 0) drawn = i + 1;
  }
  return drawn;
}

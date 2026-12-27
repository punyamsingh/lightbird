/**
 * The small logo icons that drift behind every page, as plain numbers: where each one is, how
 * fast it moves and how brightly the pointer has lit it. Nothing here touches the DOM or the
 * renderer, so the behaviour can be stepped and checked on its own.
 *
 * Positions are in CSS pixels with the origin at the bottom-left of the viewport and y pointing
 * up, so an icon that drifts upward has a positive `vy`.
 */

/** How many icons a wide viewport shows, and how many a narrow one, where 80 would crowd a phone. */
export const FLOCK_SIZE = { wide: 80, narrow: 48 } as const;
/** The viewport width, in CSS pixels, from which the wide flock is used. */
export const WIDE_VIEWPORT = 768;

/** Icons wrap round once they are this far outside the viewport, so they are never seen to jump. */
export const WRAP_MARGIN = 40;
/** No icon travels faster than this, in pixels per second, however hard it was bumped. */
export const MAX_SPEED = 90;
/** The longest time one step may cover, in seconds, so a stalled frame cannot fling the flock. */
export const MAX_STEP = 0.05;

// An icon is SIZE_BASE + SIZE_BY_DEPTH * depth^2 pixels across, scaled down on narrow viewports.
const SIZE_BASE = 13.5;
const SIZE_BY_DEPTH = 27.5;
const FULL_SCALE_WIDTH = 1100;
const MIN_SCALE = 0.6;
// Icons keep a little more room than the logo they draw, so two never quite touch.
const BODY_RADIUS = 0.55;

const MIN_DEPTH = 0.25;
const DRIFT_SIDEWAYS = 28;
const DRIFT_UP_MIN = 6;
const DRIFT_UP_RANGE = 14;
const TILT_RANGE = 0.7;
const SPIN_RANGE = 0.08;

// How quickly a bumped icon returns to its own drift, and how far the page's scroll carries it.
const DRIFT_RETURN_RATE = 0.6;
const PARALLAX_FAR = 0.12;
const PARALLAX_DEPTH = 0.3;

// Two icons that meet bounce apart, and always leave with at least a small push.
const BOUNCE = 0.95;
const NUDGE = 5;

// The clear space pushes icons away from this many radii out, and throws back any that reach it.
const FIELD_REACH = 1.5;
const FIELD_PUSH = 120;
const FIELD_REBOUND = 1.6;
const FIELD_RATE = 3;

// The pointer lights an icon quickly and lets it fade slowly. It counts as over an icon within
// about two thirds of the icon's size from its centre: the reach is that distance, squared.
const HOVER_REACH = 0.42;
const HOVER_IN_RATE = 9;
const HOVER_OUT_RATE = 1.8;
// The halo of a lit icon ends this many times the icon's size from its centre.
const LIT_REACH = 0.9;

const FADE_RATE = 2.2;
/** How many places an icon that is joining is tried in before the bumps are left to make it room. */
const SEAT_TRIES = 12;
/** Eased values land on their target once they are this close: too small a step to see. */
const ARRIVED = 0.001;
/** Contacts shallower than this, in pixels, are corrected without counting as movement. */
const AT_REST = 0.05;

export interface Point {
  x: number;
  y: number;
}

export interface Circle extends Point {
  radius: number;
}

/** A rectangle in the flock's space, where y grows upward: `bottom` is the smaller y. */
export interface Rect {
  left: number;
  right: number;
  bottom: number;
  top: number;
}

export interface Icon {
  /** Centre of the icon. */
  x: number;
  y: number;
  /** Velocity in pixels per second. After a bump it eases back to `driftX`, `driftY`. */
  vx: number;
  vy: number;
  /** Edge length of the drawn logo. */
  size: number;
  /** The room the icon keeps round its centre. */
  radius: number;
  /** 0 to 1: how far the pointer has lit the icon. */
  hover: number;
  /**
   * 0 to 1: fades the icon in or out when the viewport changes how many are shown. Until it is
   * fully shown, the icon gives way to any that is.
   */
  fade: number;
  /** Nearness, from 0.25 to 1. Nearer icons are larger, faster and follow the scroll more. */
  readonly depth: number;
  readonly driftX: number;
  readonly driftY: number;
  /** Resting rotation in radians, how fast it turns, and where the icon is in its tumble. */
  readonly tilt: number;
  readonly spin: number;
  readonly phase: number;
}

export interface Flock {
  /** Every icon the flock can show. The first `population` of them are in play. */
  readonly icons: readonly Icon[];
  population: number;
  width: number;
  height: number;
  /** Seconds of motion so far. It drives the tumble and stands still under reduced motion. */
  time: number;
  /** The clear space round the page's main logo. `strength` eases it open and shut. */
  readonly field: Circle & { strength: number };
}

export interface FlockStep {
  /** Seconds since the previous step. Anything longer than `MAX_STEP` is cut short. */
  dt: number;
  /** Pixels the page has scrolled since the previous step, positive when scrolling down. */
  scroll: number;
  /** The space to keep clear, or null when the page shows no main logo. */
  field: Circle | null;
  /** Where the pointer is, or null when it is not over the page. */
  pointer: Point | null;
  /**
   * Small text on the page that icons drift behind. An icon whose halo would reach into one of
   * these stays unlit under the pointer, so the text keeps its contrast.
   */
  quiet?: readonly Rect[];
  /** Nothing drifts or tumbles; icons only move to stop overlapping or to leave the clear space. */
  reducedMotion: boolean;
}

export interface Overlaps {
  /** Pairs of icons whose drawn logos overlap. */
  pairs: number;
  /** The deepest of those overlaps, in pixels. */
  worst: number;
}

export function flockSizeFor(viewportWidth: number): number {
  return viewportWidth >= WIDE_VIEWPORT ? FLOCK_SIZE.wide : FLOCK_SIZE.narrow;
}

/** The share of a remaining distance that is covered in `dt` seconds at `rate` per second. */
function ease(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt);
}

/** The time one step covers: never negative, and never more than `MAX_STEP`. */
export function stepSeconds(dt: number): number {
  return dt > 0 ? Math.min(dt, MAX_STEP) : 0;
}

/** Eases `value` towards `target` and lands on it exactly once the difference no longer shows. */
export function approach(value: number, target: number, rate: number, dt: number): number {
  const next = value + (target - value) * ease(rate, dt);
  return Math.abs(target - next) < ARRIVED ? target : next;
}

/** Brings a coordinate back inside the margin round the viewport, however far out it went. */
function wrap(value: number, extent: number): number {
  const span = extent + WRAP_MARGIN * 2;
  if (value < -WRAP_MARGIN) return value + span * Math.ceil((-WRAP_MARGIN - value) / span);
  if (value > extent + WRAP_MARGIN) return value - span * Math.ceil((value - extent - WRAP_MARGIN) / span);
  return value;
}

function sizeIcons(flock: Flock): void {
  const scale = Math.min(1, Math.max(MIN_SCALE, flock.width / FULL_SCALE_WIDTH));
  for (const icon of flock.icons) {
    icon.size = (SIZE_BASE + SIZE_BY_DEPTH * icon.depth * icon.depth) * scale;
    icon.radius = icon.size * BODY_RADIUS;
  }
}

/** Whether the halo of `icon`, were it lit, would reach into any of `rects`. */
function reachesInto(icon: Icon, rects: readonly Rect[]): boolean {
  const reach = icon.size * LIT_REACH;
  for (const { left, right, bottom, top } of rects) {
    // From the icon's centre to the nearest point of the rectangle.
    const dx = icon.x - Math.min(Math.max(icon.x, left), right);
    const dy = icon.y - Math.min(Math.max(icon.y, bottom), top);
    if (dx * dx + dy * dy < reach * reach) return true;
  }
  return false;
}

/**
 * Spreads the icons in play over a loose grid that follows the shape of the viewport, each one
 * somewhere in the middle of its own cell. The icons held in reserve are scattered at random,
 * and are found room when they join.
 */
function seatIcons(flock: Flock, random: () => number): void {
  const { icons, population } = flock;
  const spanX = flock.width + WRAP_MARGIN * 2;
  const spanY = flock.height + WRAP_MARGIN * 2;
  const rows = Math.min(population, Math.max(1, Math.round(Math.sqrt((population * spanY) / spanX))));

  let seated = 0;
  for (let row = 0; row < rows; row++) {
    const rowEnd = Math.floor(((row + 1) * population) / rows);
    const columns = rowEnd - seated;
    for (let column = 0; column < columns; column++) {
      const icon = icons[seated++];
      icon.x = ((column + 0.2 + random() * 0.6) / columns) * spanX - WRAP_MARGIN;
      icon.y = ((row + 0.2 + random() * 0.6) / rows) * spanY - WRAP_MARGIN;
    }
  }
  for (; seated < icons.length; seated++) {
    icons[seated].x = random() * spanX - WRAP_MARGIN;
    icons[seated].y = random() * spanY - WRAP_MARGIN;
  }
}

/** Builds a flock for a viewport of the given size. Pass `random` to make it repeatable. */
export function createFlock(width: number, height: number, random: () => number = Math.random): Flock {
  const population = flockSizeFor(width);
  const icons: Icon[] = [];
  for (let index = 0; index < Math.max(FLOCK_SIZE.wide, FLOCK_SIZE.narrow); index++) {
    const depth = MIN_DEPTH + random() * (1 - MIN_DEPTH);
    const driftX = (random() - 0.5) * DRIFT_SIDEWAYS * depth;
    const driftY = (DRIFT_UP_MIN + random() * DRIFT_UP_RANGE) * depth;
    icons.push({
      x: 0,
      y: 0,
      vx: driftX,
      vy: driftY,
      size: 0,
      radius: 0,
      hover: 0,
      fade: index < population ? 1 : 0,
      depth,
      driftX,
      driftY,
      tilt: (random() - 0.5) * TILT_RANGE,
      spin: (random() - 0.5) * SPIN_RANGE,
      phase: random() * Math.PI * 2,
    });
  }

  const flock: Flock = {
    icons,
    population,
    width,
    height,
    time: 0,
    field: { x: 0, y: 0, radius: 0, strength: 0 },
  };
  seatIcons(flock, random);
  sizeIcons(flock);
  return flock;
}

/**
 * Whether the icon at `index`, which is about to join, would fade in undisturbed where it is:
 * touching no icon that takes up room, and beyond the reach of the clear space.
 */
function hasRoom(flock: Flock, index: number): boolean {
  const { icons, field } = flock;
  const icon = icons[index];
  const reach = (field.radius + icon.radius) * field.strength * FIELD_REACH;
  const fromFieldX = icon.x - field.x;
  const fromFieldY = icon.y - field.y;
  if (fromFieldX * fromFieldX + fromFieldY * fromFieldY < reach * reach) return false;

  for (let other = 0; other < icons.length; other++) {
    const neighbour = icons[other];
    // An icon out of play takes up no room, unless it comes earlier in the flock: then it is
    // joining too, and has just been seated.
    if (other === index || (neighbour.fade === 0 && other > index)) continue;
    const dx = neighbour.x - icon.x;
    const dy = neighbour.y - icon.y;
    const room = icon.radius + neighbour.radius;
    if (dx * dx + dy * dy < room * room) return false;
  }
  return true;
}

/**
 * Finds room for the icons that are about to join. Each has been out of play, so it sits
 * wherever it was left, and by now that may be under an icon on show. It keeps its place if
 * there is room and is tried in others if not, then sets off at its own drift.
 */
function seatJoiners(flock: Flock, random: () => number): void {
  const { icons, population } = flock;
  const spanX = flock.width + WRAP_MARGIN * 2;
  const spanY = flock.height + WRAP_MARGIN * 2;
  for (let index = 0; index < population; index++) {
    const icon = icons[index];
    if (icon.fade > 0) continue;
    for (let tries = 0; tries < SEAT_TRIES && !hasRoom(flock, index); tries++) {
      icon.x = random() * spanX - WRAP_MARGIN;
      icon.y = random() * spanY - WRAP_MARGIN;
    }
    icon.vx = icon.driftX;
    icon.vy = icon.driftY;
  }
}

/**
 * Fits the flock to a new viewport. Every icon on show keeps its relative place, so nothing
 * jumps, and the number in play follows the new width: the step fades the difference in or out.
 * Icons that join are found room first. Pass `random` to make their places repeatable.
 */
export function resizeFlock(
  flock: Flock,
  width: number,
  height: number,
  random: () => number = Math.random,
): void {
  const scaleX = (width + WRAP_MARGIN * 2) / (flock.width + WRAP_MARGIN * 2);
  const scaleY = (height + WRAP_MARGIN * 2) / (flock.height + WRAP_MARGIN * 2);
  for (const icon of flock.icons) {
    icon.x = (icon.x + WRAP_MARGIN) * scaleX - WRAP_MARGIN;
    icon.y = (icon.y + WRAP_MARGIN) * scaleY - WRAP_MARGIN;
  }
  flock.width = width;
  flock.height = height;
  flock.population = flockSizeFor(width);
  sizeIcons(flock);
  seatJoiners(flock, random);
}

/**
 * Moves the flock on by one frame. It allocates nothing, so it is safe to call every frame.
 *
 * Returns whether anything other than drift is still in motion: an eased value that has not
 * arrived, or a contact that had to be pushed apart. Under reduced motion there is no drift, so
 * `false` means the next step would change nothing and the caller may stop until its input does.
 */
export function stepFlock(flock: Flock, step: FlockStep): boolean {
  const { icons, field, population, width, height } = flock;
  const dt = stepSeconds(step.dt);
  const travel = step.reducedMotion ? 0 : dt;
  const scroll = step.reducedMotion ? 0 : step.scroll;
  const pointer = step.pointer;
  const quiet = step.quiet;
  flock.time += travel;

  // The clear space follows the page's main logo, and eases shut where the logo was last seen.
  const fieldTarget = step.field ? 1 : 0;
  if (step.field) {
    field.x = step.field.x;
    field.y = step.field.y;
    field.radius = step.field.radius;
  }
  field.strength = approach(field.strength, fieldTarget, FIELD_RATE, dt);
  let unsettled = field.strength !== fieldTarget;

  // 1. Drift. Nearer icons move faster and are carried further when the page scrolls. Icons that
  // leave the margin wrap round here, before the bumps, so one never lands on top of another.
  const driftReturn = ease(DRIFT_RETURN_RATE, dt);
  for (let i = 0; i < icons.length; i++) {
    const icon = icons[i];
    const fadeTarget = i < population ? 1 : 0;
    icon.fade = approach(icon.fade, fadeTarget, FADE_RATE, dt);
    if (icon.fade !== fadeTarget) unsettled = true;
    if (icon.fade === 0) continue;

    icon.vx += (icon.driftX - icon.vx) * driftReturn;
    icon.vy += (icon.driftY - icon.vy) * driftReturn;
    icon.x = wrap(icon.x + icon.vx * travel, width);
    icon.y = wrap(icon.y + icon.vy * travel + scroll * (PARALLAX_FAR + PARALLAX_DEPTH * icon.depth), height);
  }

  // 2. Bumps. Two icons that touch are moved apart and bounce off each other.
  for (let i = 0; i < icons.length; i++) {
    const a = icons[i];
    if (a.fade === 0) continue;
    for (let j = i + 1; j < icons.length; j++) {
      const b = icons[j];
      if (b.fade === 0) continue;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      const room = a.radius + b.radius;
      const gapSquared = dx * dx + dy * dy;
      if (gapSquared >= room * room) continue;

      let gap = Math.sqrt(gapSquared);
      if (room - gap > AT_REST) unsettled = true;
      // Two icons on the same spot have no direction to part in, so pick one.
      if (gap < 0.01) {
        dx = 1;
        dy = 0;
        gap = 1;
      }
      const ux = dx / gap;
      const uy = dy / gap;
      // Each icon takes one half of the parting. But an icon that is still fading in or out
      // gives way to one that is fully shown and takes both halves, so that nothing on show is
      // shoved about by an icon that can hardly be seen yet.
      const aGivesWay = a.fade < 1;
      const aHalves = aGivesWay === b.fade < 1 ? 1 : aGivesWay ? 2 : 0;
      const bHalves = 2 - aHalves;
      const overlap = (room - gap) / 2;
      a.x -= ux * overlap * aHalves;
      a.y -= uy * overlap * aHalves;
      b.x += ux * overlap * bHalves;
      b.y += uy * overlap * bHalves;

      const closing = (b.vx - a.vx) * ux + (b.vy - a.vy) * uy;
      const kick = (closing < 0 ? -closing * BOUNCE : 0) + NUDGE;
      a.vx -= ux * kick * aHalves;
      a.vy -= uy * kick * aHalves;
      b.vx += ux * kick * bHalves;
      b.vy += uy * kick * bHalves;
    }
  }

  // 3. The clear space, the speed limit and the pointer.
  for (let i = 0; i < icons.length; i++) {
    const icon = icons[i];
    if (icon.fade === 0) {
      icon.hover = 0;
      continue;
    }

    const keep = (field.radius + icon.radius) * field.strength;
    if (keep > 1) {
      const reach = keep * FIELD_REACH;
      let ex = icon.x - field.x;
      let ey = icon.y - field.y;
      let distance = Math.sqrt(ex * ex + ey * ey);
      if (distance < reach) {
        if (keep - distance > AT_REST) unsettled = true;
        // An icon on the very centre has no way out of its own, so send it upward.
        if (distance < 0.01) {
          ex = 0;
          ey = 1;
          distance = 1;
        }
        const ox = ex / distance;
        const oy = ey / distance;
        const push = 1 - Math.max(0, distance - keep) / (reach - keep);
        icon.vx += ox * FIELD_PUSH * push * dt;
        icon.vy += oy * FIELD_PUSH * push * dt;
        if (distance < keep) {
          icon.x = field.x + ox * keep;
          icon.y = field.y + oy * keep;
          const inward = icon.vx * ox + icon.vy * oy;
          if (inward < 0) {
            icon.vx -= ox * inward * FIELD_REBOUND;
            icon.vy -= oy * inward * FIELD_REBOUND;
          }
        }
      }
    }

    // An icon that is held still would store every push and bump as speed, and dart off with it
    // when motion returns.
    if (step.reducedMotion) {
      icon.vx = icon.driftX;
      icon.vy = icon.driftY;
    }

    const speed = Math.sqrt(icon.vx * icon.vx + icon.vy * icon.vy);
    if (speed > MAX_SPEED) {
      icon.vx *= MAX_SPEED / speed;
      icon.vy *= MAX_SPEED / speed;
    }

    let over = 0;
    if (pointer) {
      const px = pointer.x - icon.x;
      const py = pointer.y - icon.y;
      const under = px * px + py * py < icon.size * icon.size * HOVER_REACH;
      if (under && !(quiet && reachesInto(icon, quiet))) over = 1;
    }
    icon.hover = approach(icon.hover, over, over ? HOVER_IN_RATE : HOVER_OUT_RATE, dt);
    if (icon.hover !== over) unsettled = true;
  }

  return unsettled;
}

/** Counts the icons in play whose drawn logos overlap, taking each logo as a disc. */
export function measureOverlaps(flock: Flock): Overlaps {
  const { icons } = flock;
  let pairs = 0;
  let worst = 0;
  for (let i = 0; i < icons.length; i++) {
    const a = icons[i];
    if (a.fade === 0) continue;
    for (let j = i + 1; j < icons.length; j++) {
      const b = icons[j];
      if (b.fade === 0) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const touching = (a.size + b.size) / 2;
      const gapSquared = dx * dx + dy * dy;
      if (gapSquared >= touching * touching) continue;
      pairs++;
      worst = Math.max(worst, touching - Math.sqrt(gapSquared));
    }
  }
  return { pairs, worst };
}

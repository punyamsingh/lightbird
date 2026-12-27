import {
  FLOCK_SIZE,
  MAX_SPEED,
  MAX_STEP,
  WIDE_VIEWPORT,
  WRAP_MARGIN,
  approach,
  createFlock,
  flockSizeFor,
  measureOverlaps,
  resizeFlock,
  stepFlock,
  stepSeconds,
  type Circle,
  type Flock,
  type FlockStep,
  type Icon,
} from "../src/lib/flock";

const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const FRAME = 1 / 60;

/** A small repeatable generator (mulberry32), so every run sees the same flock. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wideFlock(seed = 1): Flock {
  return createFlock(WIDE.width, WIDE.height, seeded(seed));
}

function frame(overrides: Partial<FlockStep> = {}): FlockStep {
  return { dt: FRAME, scroll: 0, field: null, pointer: null, reducedMotion: false, ...overrides };
}

/** Steps the flock through `seconds` of 60 fps frames, calling `each` after every one. */
function run(flock: Flock, seconds: number, step: FlockStep, each?: () => void): void {
  for (let elapsed = 0; elapsed < seconds; elapsed += step.dt) {
    stepFlock(flock, step);
    each?.();
  }
}

function inPlay(flock: Flock): Icon[] {
  return flock.icons.filter((icon) => icon.fade > 0);
}

/** Takes every icon but the first `count` out of play, so a test can stage a small encounter. */
function isolate(flock: Flock, count: number): Icon[] {
  flock.population = count;
  flock.icons.slice(count).forEach((icon) => (icon.fade = 0));
  return flock.icons.slice(0, count);
}

function places(flock: Flock): Array<[number, number]> {
  return flock.icons.map((icon) => [icon.x, icon.y]);
}

function distance(icon: Icon, point: { x: number; y: number }): number {
  return Math.hypot(icon.x - point.x, icon.y - point.y);
}

function speed(icon: Icon): number {
  return Math.hypot(icon.vx, icon.vy);
}

/** How far the worst icon in play sits outside the margin round the viewport. */
function overshoot(flock: Flock): number {
  return Math.max(
    ...inPlay(flock).map((icon) =>
      Math.max(
        -WRAP_MARGIN - icon.x,
        icon.x - flock.width - WRAP_MARGIN,
        -WRAP_MARGIN - icon.y,
        icon.y - flock.height - WRAP_MARGIN,
      ),
    ),
  );
}

describe("flockSizeFor", () => {
  it("shows the full flock from the wide breakpoint up and the smaller one below it", () => {
    expect(FLOCK_SIZE).toEqual({ wide: 80, narrow: 48 });
    expect(WIDE_VIEWPORT).toBe(768);
    expect(flockSizeFor(1440)).toBe(80);
    expect(flockSizeFor(768)).toBe(80);
    expect(flockSizeFor(767)).toBe(48);
    expect(flockSizeFor(390)).toBe(48);
  });
});

describe("createFlock", () => {
  it("puts 80 icons in play on a wide viewport", () => {
    const flock = wideFlock();
    expect(flock.icons).toHaveLength(80);
    expect(flock.population).toBe(80);
    expect(inPlay(flock)).toHaveLength(80);
  });

  it("puts 48 in play on a phone and holds the rest in reserve", () => {
    const flock = createFlock(PHONE.width, PHONE.height, seeded(1));
    expect(flock.icons).toHaveLength(80);
    expect(flock.population).toBe(48);
    expect(flock.icons.slice(0, 48).every((icon) => icon.fade === 1)).toBe(true);
    expect(flock.icons.slice(48).every((icon) => icon.fade === 0)).toBe(true);
  });

  it.each([WIDE, PHONE])("seats every icon inside the margin round a $width px viewport", ({ width, height }) => {
    const flock = createFlock(width, height, seeded(3));
    for (const icon of flock.icons) {
      expect(icon.x).toBeGreaterThanOrEqual(-WRAP_MARGIN);
      expect(icon.x).toBeLessThanOrEqual(width + WRAP_MARGIN);
      expect(icon.y).toBeGreaterThanOrEqual(-WRAP_MARGIN);
      expect(icon.y).toBeLessThanOrEqual(height + WRAP_MARGIN);
    }
  });

  it.each([WIDE, PHONE])("spreads the icons over a $width px viewport without any overlap", ({ width, height }) => {
    const flock = createFlock(width, height, seeded(4));
    expect(measureOverlaps(flock)).toEqual({ pairs: 0, worst: 0 });

    const share = flock.population / 4;
    for (const right of [false, true]) {
      for (const upper of [false, true]) {
        const inQuadrant = inPlay(flock).filter(
          (icon) => icon.x > width / 2 === right && icon.y > height / 2 === upper,
        );
        expect(inQuadrant.length).toBeGreaterThan(share * 0.6);
        expect(inQuadrant.length).toBeLessThan(share * 1.4);
      }
    }
  });

  it("gives every icon a depth that sets its size, its room and its drift", () => {
    for (const icon of wideFlock(5).icons) {
      expect(icon.depth).toBeGreaterThanOrEqual(0.25);
      expect(icon.depth).toBeLessThanOrEqual(1);
      expect(icon.size).toBeCloseTo(13.5 + 27.5 * icon.depth ** 2, 10);
      expect(icon.radius).toBeCloseTo(icon.size * 0.55, 10);

      // Always upward, a little to either side, and faster the nearer the icon is.
      expect(icon.driftY).toBeGreaterThanOrEqual(6 * icon.depth);
      expect(icon.driftY).toBeLessThanOrEqual(20 * icon.depth);
      expect(Math.abs(icon.driftX)).toBeLessThanOrEqual(14 * icon.depth);
      expect([icon.vx, icon.vy]).toEqual([icon.driftX, icon.driftY]);

      expect(Math.abs(icon.tilt)).toBeLessThanOrEqual(0.35);
      expect(Math.abs(icon.spin)).toBeLessThanOrEqual(0.04);
      expect(icon.hover).toBe(0);
    }
  });

  it.each([
    [1440, 1],
    [1100, 1],
    [880, 0.8],
    [660, 0.6],
    [390, 0.6],
  ])("scales the icons for a %i px wide viewport by %f", (width, scale) => {
    for (const icon of createFlock(width, 800, seeded(6)).icons) {
      expect(icon.size).toBeCloseTo((13.5 + 27.5 * icon.depth ** 2) * scale, 10);
    }
  });

  it("builds the same flock from the same random source, and another from another", () => {
    expect(wideFlock(7)).toEqual(wideFlock(7));
    expect(places(wideFlock(7))).not.toEqual(places(wideFlock(8)));
  });

  it("uses Math.random when no source is given", () => {
    const flock = createFlock(WIDE.width, WIDE.height);
    expect(flock.icons).toHaveLength(80);
    expect(measureOverlaps(flock).pairs).toBe(0);
  });
});

describe("stepFlock: drift", () => {
  it("moves each icon along its own drift", () => {
    const flock = wideFlock();
    const before = places(flock);
    stepFlock(flock, frame());
    flock.icons.forEach((icon, index) => {
      expect(icon.x).toBeCloseTo(before[index][0] + icon.driftX * FRAME, 10);
      expect(icon.y).toBeCloseTo(before[index][1] + icon.driftY * FRAME, 10);
      expect(icon.y).toBeGreaterThan(before[index][1]);
    });
    expect(flock.time).toBeCloseTo(FRAME, 10);
  });

  it("carries nearer icons further when the page scrolls", () => {
    const flock = wideFlock();
    const before = places(flock);
    stepFlock(flock, frame({ dt: 0, scroll: 10 }));
    flock.icons.forEach((icon, index) => {
      expect(icon.x).toBe(before[index][0]);
      expect(icon.y).toBeCloseTo(before[index][1] + 10 * (0.12 + 0.3 * icon.depth), 10);
    });
  });

  it("brings a bumped icon back to its own drift", () => {
    const flock = wideFlock();
    const [icon] = isolate(flock, 1);
    icon.vx = 60;
    icon.vy = -40;
    run(flock, 1, frame());
    expect(Math.hypot(icon.vx - icon.driftX, icon.vy - icon.driftY)).toBeGreaterThan(20);
    run(flock, 12, frame());
    expect(icon.vx).toBeCloseTo(icon.driftX, 1);
    expect(icon.vy).toBeCloseTo(icon.driftY, 1);
  });
});

describe("stepFlock: wrapping", () => {
  it("keeps every icon within a bump of the margin while they wrap round", () => {
    const flock = wideFlock(2);
    const largestRadius = Math.max(...flock.icons.map((icon) => icon.radius));
    const lastY = flock.icons.map((icon) => icon.y);
    let wraps = 0;
    let worst = 0;
    run(flock, 120, frame(), () => {
      worst = Math.max(worst, overshoot(flock));
      flock.icons.forEach((icon, index) => {
        if (icon.y < lastY[index] - flock.height / 2) wraps++;
        lastY[index] = icon.y;
      });
    });
    expect(wraps).toBeGreaterThan(40);
    expect(worst).toBeLessThan(largestRadius);
  });

  it.each([1e6, -1e6, 12345.678, -98765.4])("lands inside the margin after a scroll jump of %f px", (scroll) => {
    const flock = wideFlock(3);
    stepFlock(flock, frame({ scroll }));
    expect(overshoot(flock)).toBeLessThan(Math.max(...flock.icons.map((icon) => icon.radius)));
  });
});

describe("stepFlock: bumps", () => {
  it.each([1, 2, 3])("never lets two icons overlap while they drift (seed %i)", (seed) => {
    const flock = wideFlock(seed);
    let overlapping = 0;
    run(flock, 60, frame(), () => {
      overlapping += measureOverlaps(flock).pairs;
    });
    expect(overlapping).toBe(0);
  });

  it("never lets two icons overlap on a phone", () => {
    const flock = createFlock(PHONE.width, PHONE.height, seeded(1));
    let overlapping = 0;
    run(flock, 60, frame(), () => {
      overlapping += measureOverlaps(flock).pairs;
    });
    expect(overlapping).toBe(0);
  });

  it("moves two touching icons apart and bounces them off each other", () => {
    const flock = wideFlock();
    const [a, b] = isolate(flock, 2);
    const room = a.radius + b.radius;
    Object.assign(a, { x: 500, y: 500, vx: 20, vy: 0 });
    Object.assign(b, { x: 500 + room / 2, y: 500, vx: -20, vy: 0 });

    stepFlock(flock, frame({ dt: 0 }));

    expect(b.x - a.x).toBeCloseTo(room, 10);
    expect([a.y, b.y]).toEqual([500, 500]);
    // They closed at 40 px/s: each leaves with 95% of that, plus the small constant push.
    expect(a.vx).toBeCloseTo(20 - (40 * 0.95 + 5), 10);
    expect(b.vx).toBeCloseTo(-20 + (40 * 0.95 + 5), 10);
  });

  it("gives icons that are already parting only the small push", () => {
    const flock = wideFlock();
    const [a, b] = isolate(flock, 2);
    Object.assign(a, { x: 500, y: 500, vx: -10, vy: 0 });
    Object.assign(b, { x: 500 + (a.radius + b.radius) / 2, y: 500, vx: 10, vy: 0 });

    stepFlock(flock, frame({ dt: 0 }));

    expect(a.vx).toBeCloseTo(-15, 10);
    expect(b.vx).toBeCloseTo(15, 10);
  });

  it.each([
    { fading: 0, shown: 1 },
    { fading: 1, shown: 0 },
  ])("has a fading icon give way altogether to one that is fully shown (icon $fading fading)", ({ fading, shown }) => {
    const flock = wideFlock();
    const pair = isolate(flock, 2);
    const [a, b] = pair;
    const room = a.radius + b.radius;
    Object.assign(a, { x: 500, y: 500, vx: 20, vy: 0 });
    Object.assign(b, { x: 500 + room / 2, y: 500, vx: -20, vy: 0 });
    pair[fading].fade = 0.5;
    const before = { x: pair[shown].x, vx: pair[shown].vx };
    const away = fading === 0 ? -1 : 1;

    stepFlock(flock, frame({ dt: 0 }));

    // The one on show carries on as if nothing were there.
    expect({ x: pair[shown].x, vx: pair[shown].vx }).toEqual(before);
    // The other makes all the room, and takes the bounce for both of them.
    expect(b.x - a.x).toBeCloseTo(room, 10);
    expect(pair[fading].vx).toBeCloseTo(-away * 20 + away * 2 * (40 * 0.95 + 5), 10);
  });

  it("shares the bump as usual between two icons that are both fading", () => {
    const flock = wideFlock();
    const [a, b] = isolate(flock, 2);
    const room = a.radius + b.radius;
    Object.assign(a, { x: 500, y: 500, vx: 20, vy: 0, fade: 0.3 });
    Object.assign(b, { x: 500 + room / 2, y: 500, vx: -20, vy: 0, fade: 0.7 });

    stepFlock(flock, frame({ dt: 0 }));

    expect(a.x).toBeCloseTo(500 - room / 4, 10);
    expect(b.x).toBeCloseTo(500 + (room * 3) / 4, 10);
    expect(a.vx).toBeCloseTo(20 - (40 * 0.95 + 5), 10);
    expect(b.vx).toBeCloseTo(-20 + (40 * 0.95 + 5), 10);
  });

  it("separates two icons that sit on exactly the same spot", () => {
    const flock = wideFlock();
    const [a, b] = isolate(flock, 2);
    Object.assign(a, { x: 500, y: 500 });
    Object.assign(b, { x: 500, y: 500 });

    run(flock, 0.1, frame());

    expect(distance(a, b)).toBeGreaterThanOrEqual(a.radius + b.radius - 1e-9);
    expect(measureOverlaps(flock).pairs).toBe(0);
  });
});

describe("stepFlock: speed limit", () => {
  it("slows an icon that was sent off too fast", () => {
    const flock = wideFlock();
    const [icon] = isolate(flock, 1);
    icon.vx = 600;
    icon.vy = -800;
    stepFlock(flock, frame());
    expect(speed(icon)).toBeCloseTo(MAX_SPEED, 6);
    // Slowed, not turned.
    expect(icon.vx / icon.vy).toBeCloseTo(600 / -800, 1);
  });

  it("holds for every icon through bumps, the clear space and hard scrolling", () => {
    const flock = wideFlock(4);
    const field = { x: 720, y: 540, radius: 126 };
    const step = frame({ field });
    let fastest = 0;
    let frames = 0;
    run(flock, 30, step, () => {
      step.scroll = frames++ % 120 < 30 ? 60 : 0;
      fastest = Math.max(fastest, ...flock.icons.map(speed));
    });
    expect(fastest).toBeGreaterThan(MAX_SPEED * 0.9);
    expect(fastest).toBeLessThanOrEqual(MAX_SPEED + 1e-9);
  });
});

describe("stepFlock: long and broken frames", () => {
  it("treats a stalled frame as one step of the longest length", () => {
    const stalled = wideFlock(5);
    const steady = wideFlock(5);
    stepFlock(stalled, frame({ dt: 30 }));
    stepFlock(steady, frame({ dt: MAX_STEP }));
    expect(stalled).toEqual(steady);
    expect(stalled.time).toBe(MAX_STEP);
  });

  it.each([0, -1, Number.NaN])("changes nothing for a step of %f seconds", (dt) => {
    const flock = wideFlock(5);
    const untouched = wideFlock(5);
    stepFlock(flock, frame({ dt }));
    expect(flock).toEqual(untouched);
  });

  it("limits a step to between nothing and MAX_STEP", () => {
    expect(MAX_STEP).toBe(0.05);
    expect(stepSeconds(FRAME)).toBe(FRAME);
    expect(stepSeconds(2)).toBe(MAX_STEP);
    expect(stepSeconds(-1)).toBe(0);
    expect(stepSeconds(Number.NaN)).toBe(0);
  });
});

describe("stepFlock: the clear space", () => {
  const field: Circle = { x: 720, y: 540, radius: 126 };

  function clearance(flock: Flock): number {
    return Math.min(...inPlay(flock).map((icon) => distance(icon, field) - (field.radius + icon.radius)));
  }

  it("opens gradually and then stays clear of every icon", () => {
    const flock = wideFlock(6);
    expect(clearance(flock)).toBeLessThan(0);

    stepFlock(flock, frame({ field }));
    expect(flock.field.strength).toBeGreaterThan(0);
    expect(flock.field.strength).toBeLessThan(0.1);

    run(flock, 3, frame({ field }));
    expect(flock.field.strength).toBe(1);

    let tightest = Infinity;
    let overlapping = 0;
    run(flock, 40, frame({ field }), () => {
      tightest = Math.min(tightest, clearance(flock));
      overlapping += measureOverlaps(flock).pairs;
    });
    expect(tightest).toBeGreaterThan(-1e-9);
    expect(overlapping).toBe(0);
  });

  it("throws out an icon that turns up inside", () => {
    const flock = wideFlock(6);
    run(flock, 3, frame({ field }));
    const [icon] = flock.icons;
    Object.assign(icon, { x: field.x + 30, y: field.y, vx: -50, vy: 0 });

    stepFlock(flock, frame({ field, dt: 0 }));

    expect(icon.x).toBeCloseTo(field.x + field.radius + icon.radius, 10);
    expect(icon.y).toBeCloseTo(field.y, 10);
    // It was heading inward at 50 px/s and leaves outward at 1.6 times that, less what it had.
    expect(icon.vx).toBeCloseTo(30, 10);
  });

  it("sends an icon on its very centre upward", () => {
    const flock = wideFlock(6);
    run(flock, 3, frame({ field }));
    const [icon] = flock.icons;
    Object.assign(icon, { x: field.x, y: field.y });

    stepFlock(flock, frame({ field, dt: 0 }));

    expect(icon.x).toBeCloseTo(field.x, 10);
    expect(icon.y).toBeCloseTo(field.y + field.radius + icon.radius, 10);
  });

  it("nudges an approaching icon away before it arrives", () => {
    const flock = wideFlock(6);
    const [icon] = isolate(flock, 1);
    run(flock, 3, frame({ field }));
    const keep = field.radius + icon.radius;
    Object.assign(icon, { x: field.x - keep * 1.2, y: field.y, vx: 0, vy: 0 });

    stepFlock(flock, frame({ field }));
    expect(icon.vx).toBeLessThan(0);

    // Beyond one and a half times the kept distance the icon is left alone.
    Object.assign(icon, { x: field.x - keep * 1.6, y: field.y, vx: 0, vy: 0 });
    stepFlock(flock, frame({ field }));
    expect(icon.vx).toBeCloseTo(icon.driftX * (1 - Math.exp(-0.6 * FRAME)), 10);
  });

  it("follows the logo and eases shut where it was last seen", () => {
    const flock = wideFlock(6);
    run(flock, 3, frame({ field }));
    stepFlock(flock, frame({ field: { x: 300, y: 200, radius: 90 } }));
    expect(flock.field).toEqual({ x: 300, y: 200, radius: 90, strength: 1 });

    stepFlock(flock, frame());
    expect(flock.field).toMatchObject({ x: 300, y: 200, radius: 90 });
    expect(flock.field.strength).toBeLessThan(1);
    expect(flock.field.strength).toBeGreaterThan(0.9);

    run(flock, 3, frame());
    expect(flock.field.strength).toBe(0);
  });
});

describe("stepFlock: reduced motion", () => {
  it("holds every icon still, whatever the clock or the scroll does", () => {
    const flock = wideFlock(7);
    const before = places(flock);
    const step = frame({ reducedMotion: true, scroll: 80 });
    let moving = false;
    for (let frames = 0; frames < 600; frames++) moving = stepFlock(flock, step) || moving;
    expect(places(flock)).toEqual(before);
    expect(flock.time).toBe(0);
    expect(moving).toBe(false);
  });

  it("still moves icons out of the clear space, and only those", () => {
    const flock = wideFlock(7);
    const field: Circle = { x: 720, y: 540, radius: 126 };
    const before = places(flock);
    const step = frame({ reducedMotion: true, field });

    let frames = 0;
    while (stepFlock(flock, step)) expect(++frames).toBeLessThan(600);

    const keep = field.radius + Math.max(...flock.icons.map((icon) => icon.radius));
    const moved = flock.icons.filter((icon, index) => icon.x !== before[index][0] || icon.y !== before[index][1]);
    expect(moved.length).toBeGreaterThan(0);
    flock.icons.forEach((icon, index) => {
      const startedAt = Math.hypot(before[index][0] - field.x, before[index][1] - field.y);
      if (startedAt > keep * 2) expect([icon.x, icon.y]).toEqual(before[index]);
      expect(distance(icon, field)).toBeGreaterThan(field.radius + icon.radius - 1e-9);
    });
    expect(measureOverlaps(flock).pairs).toBe(0);

    // Once it reports that it has settled, further steps change nothing that is drawn.
    const settled = places(flock);
    run(flock, 2, step);
    expect(places(flock)).toEqual(settled);
  });

  it("stores no speed in an icon it holds still, so none darts off when motion returns", () => {
    const flock = wideFlock(7);
    const field: Circle = { x: 720, y: 540, radius: 126 };
    const step = frame({ reducedMotion: true, field });

    // The icons within reach of the clear space are pushed on every step, and go nowhere.
    let frames = 0;
    while (stepFlock(flock, step)) expect(++frames).toBeLessThan(600);
    run(flock, 2, step);

    for (const icon of inPlay(flock)) expect([icon.vx, icon.vy]).toEqual([icon.driftX, icon.driftY]);
  });

  it("still lights the icon under the pointer", () => {
    const flock = wideFlock(7);
    const [icon] = flock.icons;
    const step = frame({ reducedMotion: true, pointer: { x: icon.x, y: icon.y } });
    expect(stepFlock(flock, step)).toBe(true);
    run(flock, 1, step);
    expect(icon.hover).toBe(1);
    expect(stepFlock(flock, step)).toBe(false);
  });
});

describe("stepFlock: hover", () => {
  it("lights the icon under the pointer quickly and lets it fade slowly", () => {
    const flock = wideFlock(8);
    const [icon, ...others] = flock.icons;
    const pointer = { x: icon.x, y: icon.y };
    const follow = () => Object.assign(pointer, { x: icon.x, y: icon.y });

    run(flock, 0.25, frame({ pointer }), follow);
    expect(icon.hover).toBeGreaterThan(0.85);
    run(flock, 0.75, frame({ pointer }), follow);
    expect(icon.hover).toBe(1);
    expect(others.every((other) => other.hover === 0)).toBe(true);

    run(flock, 0.25, frame());
    expect(icon.hover).toBeGreaterThan(0.6);
    run(flock, 0.75, frame());
    expect(icon.hover).toBeGreaterThan(0.1);
    run(flock, 3.5, frame());
    expect(icon.hover).toBe(0);
  });

  it("reaches a little beyond the logo itself", () => {
    const flock = wideFlock(8);
    const [icon] = isolate(flock, 1);

    stepFlock(flock, frame({ pointer: { x: icon.x + icon.size * 0.6, y: icon.y } }));
    expect(icon.hover).toBeGreaterThan(0);

    icon.hover = 0;
    stepFlock(flock, frame({ pointer: { x: icon.x + icon.size * 0.7, y: icon.y } }));
    expect(icon.hover).toBe(0);
  });

  describe("over quiet text", () => {
    /** A row of text `gap` icon sizes to the right of the icon's centre, and far taller than the icon. */
    const rowBeside = (icon: Icon, gap: number) => ({
      left: icon.x + icon.size * gap,
      right: icon.x + icon.size * gap + 300,
      bottom: icon.y - 200,
      top: icon.y + 200,
    });

    it("leaves the icon under the pointer dark while its halo would reach the text", () => {
      const flock = wideFlock(8);
      const [icon] = isolate(flock, 1);
      const pointer = { x: icon.x, y: icon.y };

      // The pointer is on the logo, not on the text: it is the halo that would cross the row.
      stepFlock(flock, frame({ pointer, quiet: [rowBeside(icon, 0.8)] }));
      expect(icon.hover).toBe(0);

      stepFlock(flock, frame({ pointer, quiet: [rowBeside(icon, 1)] }));
      expect(icon.hover).toBeGreaterThan(0);
    });

    it("counts an icon that lies inside the text, and one that only touches its corner", () => {
      const flock = wideFlock(8);
      const [icon] = isolate(flock, 1);
      const pointer = { x: icon.x, y: icon.y };
      const around = { left: icon.x - 300, right: icon.x + 300, bottom: icon.y - 10, top: icon.y + 10 };
      const reach = icon.size * 0.6;
      const corner = { left: icon.x + reach, right: icon.x + reach + 300, bottom: icon.y + reach, top: icon.y + reach + 20 };

      stepFlock(flock, frame({ pointer, quiet: [around] }));
      expect(icon.hover).toBe(0);
      stepFlock(flock, frame({ pointer, quiet: [corner] }));
      expect(icon.hover).toBe(0);

      // Beside the corner on both axes, the same distance along each is further away than along one.
      const further = icon.size * 0.7;
      const clear = { left: icon.x + further, right: icon.x + further + 300, bottom: icon.y + further, top: icon.y + further + 20 };
      stepFlock(flock, frame({ pointer, quiet: [clear] }));
      expect(icon.hover).toBeGreaterThan(0);
    });

    it("looks at every row, and lights icons that are clear of them all", () => {
      const flock = wideFlock(8);
      const [first, second] = isolate(flock, 2);
      const rows = [rowBeside(first, 50), rowBeside(first, 0.5)];

      stepFlock(flock, frame({ pointer: { x: first.x, y: first.y }, quiet: rows }));
      expect(first.hover).toBe(0);

      // Rows far from the second icon leave it free to light up.
      const far = [{ left: second.x + 5000, right: second.x + 5300, bottom: second.y, top: second.y + 20 }];
      stepFlock(flock, frame({ pointer: { x: second.x, y: second.y }, quiet: far }));
      expect(second.hover).toBeGreaterThan(0);
    });

    it("lets an icon that was lit fade once it drifts over the text", () => {
      const flock = wideFlock(8);
      const [icon] = isolate(flock, 1);
      const pointer = { x: icon.x, y: icon.y };
      const follow = () => Object.assign(pointer, { x: icon.x, y: icon.y });
      run(flock, 1, frame({ pointer }), follow);
      expect(icon.hover).toBe(1);

      const quiet = [{ left: -10000, right: 10000, bottom: -10000, top: 10000 }];
      run(flock, 5, frame({ pointer, quiet }), follow);
      expect(icon.hover).toBe(0);
    });
  });
});

describe("resizeFlock", () => {
  it("keeps every icon in the same relative place", () => {
    const flock = wideFlock(9);
    const relative = (viewport: { width: number; height: number }) =>
      flock.icons.map((icon) => [
        (icon.x + WRAP_MARGIN) / (viewport.width + WRAP_MARGIN * 2),
        (icon.y + WRAP_MARGIN) / (viewport.height + WRAP_MARGIN * 2),
      ]);
    const before = relative(WIDE);

    resizeFlock(flock, 1024, 1366);

    expect(flock).toMatchObject({ width: 1024, height: 1366, population: 80 });
    relative({ width: 1024, height: 1366 }).forEach(([x, y], index) => {
      expect(x).toBeCloseTo(before[index][0], 10);
      expect(y).toBeCloseTo(before[index][1], 10);
    });
  });

  it("resizes the icons for the new width", () => {
    const flock = wideFlock(9);
    resizeFlock(flock, 880, 900);
    for (const icon of flock.icons) {
      expect(icon.size).toBeCloseTo((13.5 + 27.5 * icon.depth ** 2) * 0.8, 10);
      expect(icon.radius).toBeCloseTo(icon.size * 0.55, 10);
    }
  });

  it("fades the extra icons out on a narrow viewport and back in on a wide one", () => {
    const flock = wideFlock(9);
    const extra = flock.icons.slice(FLOCK_SIZE.narrow);

    resizeFlock(flock, PHONE.width, PHONE.height);
    expect(flock.population).toBe(48);
    expect(extra.every((icon) => icon.fade === 1)).toBe(true);

    stepFlock(flock, frame());
    expect(extra.every((icon) => icon.fade > 0.9 && icon.fade < 1)).toBe(true);
    run(flock, 4, frame());
    expect(extra.every((icon) => icon.fade === 0)).toBe(true);
    expect(inPlay(flock)).toHaveLength(48);

    resizeFlock(flock, WIDE.width, WIDE.height, seeded(10));
    stepFlock(flock, frame());
    expect(extra.every((icon) => icon.fade > 0 && icon.fade < 0.1)).toBe(true);
    run(flock, 4, frame());
    expect(inPlay(flock)).toHaveLength(80);
    expect(flock.icons.every((icon) => icon.fade === 1)).toBe(true);
  });

  it("leaves icons that are out of play alone", () => {
    const flock = createFlock(PHONE.width, PHONE.height, seeded(9));
    const reserve = flock.icons[FLOCK_SIZE.narrow];
    const [first] = flock.icons;
    Object.assign(reserve, { x: first.x, y: first.y, hover: 0.5 });
    const before = [first.x, first.y];

    stepFlock(flock, frame({ dt: 0, pointer: { x: first.x, y: first.y } }));

    expect([first.x, first.y]).toEqual(before);
    expect([reserve.x, reserve.y]).toEqual(before);
    expect(reserve.hover).toBe(0);
    expect(measureOverlaps(flock).pairs).toBe(0);
  });
});

describe("resizeFlock: icons joining at the wide breakpoint", () => {
  const NARROW = { width: WIDE_VIEWPORT - 1, height: 1024 };
  const BROAD = { width: WIDE_VIEWPORT, height: 1024 };
  /** How much the one extra pixel of width spreads the icons out, margin included. */
  const SPREAD = (BROAD.width + WRAP_MARGIN * 2) / (NARROW.width + WRAP_MARGIN * 2);

  /** A flock just under the breakpoint that has drifted for a while, as on a real page. */
  function narrowFlock(seed: number): Flock {
    const flock = createFlock(NARROW.width, NARROW.height, seeded(seed));
    run(flock, 5, frame());
    return flock;
  }

  function reserve(flock: Flock): Icon[] {
    return flock.icons.slice(FLOCK_SIZE.narrow);
  }

  /** How many of the reserve sit closer to another icon in play than the room the two keep. */
  function crowded(flock: Flock): number {
    const playing = flock.icons.slice(0, flock.population);
    return reserve(flock).filter((icon) =>
      playing.some((other) => other !== icon && distance(icon, other) < icon.radius + other.radius - 1e-9),
    ).length;
  }

  it.each([1, 2, 3, 4, 5])("finds every icon that joins room among those on show (seed %i)", (seed) => {
    const flock = narrowFlock(seed);
    // Wherever the rest of the reserve was left, one of it sits right under an icon on show.
    Object.assign(reserve(flock)[0], { x: flock.icons[0].x, y: flock.icons[0].y });

    resizeFlock(flock, BROAD.width, BROAD.height, seeded(seed + 100));

    expect(flock.population).toBe(FLOCK_SIZE.wide);
    expect(crowded(flock)).toBe(0);
    for (const icon of reserve(flock)) {
      expect(icon.x).toBeGreaterThanOrEqual(-WRAP_MARGIN);
      expect(icon.x).toBeLessThanOrEqual(BROAD.width + WRAP_MARGIN);
      expect(icon.y).toBeGreaterThanOrEqual(-WRAP_MARGIN);
      expect(icon.y).toBeLessThanOrEqual(BROAD.height + WRAP_MARGIN);
    }
  });

  it.each([1, 2, 3])("lets no icon that joins move one that is already on show (seed %i)", (seed) => {
    const grown = narrowFlock(seed);
    const alone = narrowFlock(seed);
    resizeFlock(grown, BROAD.width, BROAD.height, seeded(seed + 100));
    resizeFlock(alone, BROAD.width, BROAD.height, seeded(seed + 100));
    // The same flock on the same viewport, with nobody joining.
    alone.population = FLOCK_SIZE.narrow;
    // Even an icon that no room was found for, and that starts right on top of one on show.
    Object.assign(reserve(grown)[0], { x: grown.icons[0].x + 1, y: grown.icons[0].y });

    const onShow = (flock: Flock) =>
      flock.icons.slice(0, FLOCK_SIZE.narrow).map(({ x, y, vx, vy }) => ({ x, y, vx, vy }));
    run(grown, 3, frame(), () => {
      stepFlock(alone, frame());
      expect(onShow(grown)).toEqual(onShow(alone));
    });

    // That was all but the end of the fade, and it leaves nothing overlapping.
    expect(reserve(grown).every((icon) => icon.fade > 0.99 && icon.fade < 1)).toBe(true);
    expect(measureOverlaps(grown).pairs).toBe(0);
  });

  it("keeps an icon that joins in its place when there is room, and starts it at its own drift", () => {
    const flock = createFlock(NARROW.width, NARROW.height, seeded(11));
    // Everything else is lined up along the bottom edge, well away from it.
    flock.icons.forEach((icon, index) => Object.assign(icon, { x: index * 10, y: -WRAP_MARGIN }));
    const [joiner] = reserve(flock);
    Object.assign(joiner, { x: 400, y: 600, vx: 50, vy: -30 });

    resizeFlock(flock, BROAD.width, BROAD.height, seeded(12));

    expect(joiner.x).toBeCloseTo((400 + WRAP_MARGIN) * SPREAD - WRAP_MARGIN, 10);
    expect(joiner.y).toBeCloseTo(600, 10);
    expect([joiner.vx, joiner.vy]).toEqual([joiner.driftX, joiner.driftY]);
  });

  it("seats an icon that joins beyond the reach of the clear space", () => {
    const field: Circle = { x: 384, y: 540, radius: 126 };
    const flock = createFlock(NARROW.width, NARROW.height, seeded(13));
    run(flock, 3, frame({ field }));
    expect(flock.field.strength).toBe(1);
    for (const icon of reserve(flock)) Object.assign(icon, { x: field.x + 20, y: field.y - 20 });

    resizeFlock(flock, BROAD.width, BROAD.height, seeded(14));

    // Out to one and a half times the kept distance the clear space would push it as it fades in.
    for (const icon of reserve(flock)) {
      expect(distance(icon, field)).toBeGreaterThanOrEqual((field.radius + icon.radius) * 1.5);
    }
    expect(crowded(flock)).toBe(0);
  });

  it("does not move icons that are still fading out when the viewport widens again", () => {
    const flock = wideFlock(15);
    resizeFlock(flock, NARROW.width, NARROW.height, seeded(16));
    run(flock, 0.5, frame());
    const leaving = reserve(flock);
    expect(leaving.every((icon) => icon.fade > 0 && icon.fade < 1)).toBe(true);
    // One of them is in the middle of a bump, which is for the next step to settle.
    Object.assign(leaving[0], { x: flock.icons[0].x + 2, y: flock.icons[0].y, vx: 40, vy: -25 });
    const before = places(flock);
    const random = jest.fn(seeded(17));

    resizeFlock(flock, BROAD.width, BROAD.height, random);

    flock.icons.forEach((icon, index) => {
      expect(icon.x).toBeCloseTo((before[index][0] + WRAP_MARGIN) * SPREAD - WRAP_MARGIN, 10);
      expect(icon.y).toBeCloseTo(before[index][1], 10);
    });
    expect([leaving[0].vx, leaving[0].vy]).toEqual([40, -25]);
    expect(random).not.toHaveBeenCalled();
  });

  /** Widens a flock in which one of the reserve was left right under an icon on show. */
  function widened(random?: () => number): Flock {
    const flock = narrowFlock(18);
    Object.assign(reserve(flock)[0], { x: flock.icons[0].x, y: flock.icons[0].y });
    resizeFlock(flock, BROAD.width, BROAD.height, random);
    return flock;
  }

  it("seats them the same way from the same random source, and another way from another", () => {
    expect(widened(seeded(19))).toEqual(widened(seeded(19)));
    expect(places(widened(seeded(19)))).not.toEqual(places(widened(seeded(20))));
  });

  it("uses Math.random when no source is given", () => {
    const source = jest.spyOn(Math, "random");
    try {
      expect(crowded(widened())).toBe(0);
      expect(source).toHaveBeenCalled();
    } finally {
      source.mockRestore();
    }
  });
});

describe("measureOverlaps", () => {
  it("counts logos that overlap, taking each as a disc as wide as the logo", () => {
    const flock = wideFlock();
    const [a, b] = isolate(flock, 2);
    const touching = (a.size + b.size) / 2;

    Object.assign(a, { x: 0, y: 300 });
    Object.assign(b, { x: touching, y: 300 });
    expect(measureOverlaps(flock)).toEqual({ pairs: 0, worst: 0 });

    b.x = touching - 4;
    const overlaps = measureOverlaps(flock);
    expect(overlaps.pairs).toBe(1);
    expect(overlaps.worst).toBeCloseTo(4, 10);
  });
});

describe("approach", () => {
  it("closes the gap by the same share whatever the frame rate", () => {
    let fine = 0;
    for (let i = 0; i < 60; i++) fine = approach(fine, 1, 2, 1 / 60);
    let coarse = 0;
    for (let i = 0; i < 20; i++) coarse = approach(coarse, 1, 2, 1 / 20);
    expect(fine).toBeCloseTo(1 - Math.exp(-2), 10);
    expect(coarse).toBeCloseTo(fine, 10);
  });

  it("lands exactly on the target instead of creeping up on it for ever", () => {
    let value = 0;
    let steps = 0;
    while (value !== 1) {
      value = approach(value, 1, 3, FRAME);
      expect(++steps).toBeLessThan(600);
    }
    expect(approach(0.9995, 1, 3, 0)).toBe(1);
    expect(approach(0.5, 1, 3, 0)).toBe(0.5);
  });
});

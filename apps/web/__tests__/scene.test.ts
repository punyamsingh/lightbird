import { createPainter, type Painter } from "../src/components/background-scene/painter";
import { startScene } from "../src/components/background-scene/scene";
import type { SceneModel } from "../src/components/background-scene/scene-model";
import { FLOCK_SIZE, type Icon } from "../src/lib/flock";

// Drawing needs WebGL. These tests are about everything round it: when the scene asks for a
// frame, what it reads from the page, and what it leaves behind. The page is a stand-in that
// only moves when a test says so.
jest.mock("../src/components/background-scene/painter", () => ({ createPainter: jest.fn() }));

const createPainterMock = jest.mocked(createPainter);
const FRAME = 1000 / 60;

/** A small seeded generator, so every run seats the same flock. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Box = { left: number; top: number; width: number; height: number };

function fakePage({ width = 1440, height = 900, reducedMotion = false, webgl = true } = {}) {
  const attributes = new Map<string, string>();
  const root = Object.assign(new EventTarget(), { getAttribute: (name: string) => attributes.get(name) ?? null });
  const motion = Object.assign(new EventTarget(), { matches: reducedMotion });
  const window = Object.assign(new EventTarget(), { scrollY: 0, matchMedia: jest.fn(() => motion) });

  const keeper = { box: null as Box | null, getBoundingClientRect: jest.fn((): Box | null => keeper.box) };
  // Rows of small text that the icons pass behind, each with the box layout gave it.
  let quiet: { getBoundingClientRect: jest.Mock<Box, []> }[] = [];
  const document = Object.assign(new EventTarget(), {
    hidden: false,
    documentElement: root,
    querySelector: jest.fn(() => (keeper.box ? keeper : null)),
    querySelectorAll: jest.fn(() => quiet),
  });

  const frames = new Map<number, (now: number) => void>();
  let requests = 0;
  let now = 0;

  const mutationWatchers = new Set<() => void>();
  const sizeWatchers = new Set<(entries: { contentRect: { width: number; height: number } }[]) => void>();
  class FakeMutationObserver {
    constructor(private readonly changed: () => void) {}
    observe() {
      mutationWatchers.add(this.changed);
    }
    disconnect() {
      mutationWatchers.delete(this.changed);
    }
  }
  class FakeResizeObserver {
    constructor(private readonly resized: (entries: { contentRect: { width: number; height: number } }[]) => void) {}
    observe() {
      sizeWatchers.add(this.resized);
    }
    disconnect() {
      sizeWatchers.delete(this.resized);
    }
  }

  Object.assign(globalThis, {
    window,
    document,
    MutationObserver: FakeMutationObserver,
    ResizeObserver: FakeResizeObserver,
    requestAnimationFrame: (callback: (now: number) => void) => {
      frames.set(++requests, callback);
      return requests;
    },
    cancelAnimationFrame: (request: number) => frames.delete(request),
  });

  const painter = { ready: false, resize: jest.fn(), draw: jest.fn(), dispose: jest.fn() };
  let announce = () => {};
  createPainterMock.mockImplementation((_host, _capacity, onReady) => {
    announce = onReady;
    return webgl ? (painter as Painter) : null;
  });

  const host = { getBoundingClientRect: jest.fn(() => ({ width, height })) };

  const page = {
    host: host as unknown as HTMLElement,
    painter,
    keeper,
    document,
    window,
    get pendingFrames() {
      return frames.size;
    },
    get watchers() {
      return mutationWatchers.size + sizeWatchers.size;
    },
    /** The scene as the painter was last given it. */
    get model(): SceneModel {
      const calls = painter.draw.mock.calls;
      if (calls.length === 0) throw new Error("nothing has been drawn yet");
      return calls[calls.length - 1][0] as SceneModel;
    },
    get icons(): readonly Icon[] {
      return page.model.flock.icons.slice(0, page.model.flock.population);
    },
    logoArrives() {
      painter.ready = true;
      announce();
    },
    /** Lets the clock run on without the page being drawn, as it does in a background tab. */
    wait(milliseconds: number) {
      now += milliseconds;
    },
    /** Runs the next `count` frames, `step` milliseconds apart, or as many as the scene asks for. */
    frame(count = 1, step = FRAME) {
      for (let i = 0; i < count && frames.size > 0; i++) {
        now += step;
        const callbacks = [...frames.values()];
        frames.clear();
        callbacks.forEach((callback) => callback(now));
      }
    },
    /** Runs frames until the scene stops asking for them, and returns how many that took. */
    untilRest() {
      let count = 0;
      while (frames.size > 0) {
        if (++count > 2000) throw new Error("the scene never came to rest");
        page.frame();
      }
      return count;
    },
    /** Something in the document changed: an attribute of the root, or its tree. */
    mutate() {
      mutationWatchers.forEach((changed) => changed());
    },
    setFocusMode(on: boolean) {
      if (on) attributes.set("data-focus-mode", "true");
      else attributes.delete("data-focus-mode");
      page.mutate();
    },
    setKeeper(box: Box | null) {
      keeper.box = box;
      page.mutate();
    },
    /** Moves the logo the way a transition does: nothing in the document says so. */
    slideKeeper(box: Box) {
      keeper.box = box;
    },
    /** Puts rows of quiet text on the page, and returns them. */
    setQuiet(...boxes: Box[]) {
      quiet = boxes.map((box) => ({ getBoundingClientRect: jest.fn(() => box) }));
      page.mutate();
      return quiet;
    },
    resizeTo(nextWidth: number, nextHeight: number) {
      sizeWatchers.forEach((resized) => resized([{ contentRect: { width: nextWidth, height: nextHeight } }]));
    },
    setHidden(hidden: boolean) {
      document.hidden = hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    },
    setReducedMotion(reduced: boolean) {
      motion.matches = reduced;
      motion.dispatchEvent(new Event("change"));
    },
    movePointer(clientX: number, clientY: number) {
      window.dispatchEvent(Object.assign(new Event("pointermove"), { clientX, clientY }));
    },
    /** Puts the pointer on an icon. The scene's y axis points up; the page's points down. */
    pointAt(icon: Icon) {
      page.movePointer(icon.x, page.model.flock.height - icon.y);
    },
    pointerLeaves() {
      root.dispatchEvent(new Event("pointerleave"));
    },
    scrollTo(scrollY: number) {
      window.scrollY = scrollY;
      window.dispatchEvent(new Event("scroll"));
    },
    drag(type: "dragenter" | "dragleave" | "drop" | "dragend", types: string[] = ["Files"]) {
      window.dispatchEvent(Object.assign(new Event(type), { dataTransfer: { types } }));
    },
  };
  return page;
}

type Page = ReturnType<typeof fakePage>;

/** Starts the scene on `page` and brings it to its first frame. */
function running(page: Page) {
  const scene = startScene(page.host);
  if (!scene) throw new Error("the scene did not start");
  page.logoArrives();
  page.frame();
  return scene;
}

/** A page with the scene running under reduced motion, faded in and at rest. */
function atRest(options?: Parameters<typeof fakePage>[0]) {
  const page = fakePage({ ...options, reducedMotion: true });
  const scene = running(page);
  page.untilRest();
  return { page, scene };
}

const places = (icons: readonly Icon[]) => icons.map(({ x, y }) => ({ x, y }));

/** How many icons moved by more than `tolerance` pixels between two readings. */
function moved(before: { x: number; y: number }[], after: readonly Icon[], tolerance = 0.5): number {
  return before.filter((was, i) => Math.hypot(after[i].x - was.x, after[i].y - was.y) > tolerance).length;
}

beforeEach(() => {
  jest.spyOn(Math, "random").mockImplementation(seeded(7));
});

afterEach(() => {
  jest.restoreAllMocks();
  createPainterMock.mockReset();
  for (const name of ["window", "document", "MutationObserver", "ResizeObserver", "requestAnimationFrame", "cancelAnimationFrame"]) {
    Reflect.deleteProperty(globalThis, name);
  }
});

describe("starting the scene", () => {
  it("returns nothing, and watches nothing, where the scene cannot be drawn", () => {
    const page = fakePage({ webgl: false });
    expect(startScene(page.host)).toBeNull();
    expect(page.watchers).toBe(0);
    expect(page.pendingFrames).toBe(0);

    page.movePointer(10, 10);
    page.scrollTo(200);
    expect(page.pendingFrames).toBe(0);
  });

  it("sizes the drawing to the viewport and makes room for every icon", () => {
    const page = fakePage({ width: 1280, height: 720 });
    startScene(page.host);
    expect(createPainterMock).toHaveBeenCalledWith(page.host, FLOCK_SIZE.wide, expect.any(Function));
    expect(page.painter.resize).toHaveBeenCalledWith(1280, 720);
  });

  it("draws nothing until the logo has loaded", () => {
    const page = fakePage();
    startScene(page.host);
    page.movePointer(10, 10);
    expect(page.pendingFrames).toBe(0);
    expect(page.painter.draw).not.toHaveBeenCalled();

    page.logoArrives();
    expect(page.pendingFrames).toBe(1);
    page.frame();
    expect(page.painter.draw).toHaveBeenCalledTimes(1);
  });

  it("has cleared the space round the main logo before anything shows", () => {
    const page = fakePage();
    page.keeper.box = { left: 620, top: 350, width: 200, height: 200 };
    running(page);

    const { field } = page.model.flock;
    expect(page.model.presence).toBe(0);
    expect(field).toMatchObject({ x: 720, y: 450, strength: 1 });
    expect(field.radius).toBeCloseTo(210, 6);
    for (const icon of page.icons) {
      expect(Math.hypot(icon.x - field.x, icon.y - field.y)).toBeGreaterThan(field.radius + icon.radius - 0.5);
    }
  });
});

describe("the running scene", () => {
  it("draws every frame while the icons drift, fading in as it goes", () => {
    const page = fakePage();
    running(page);
    page.frame(120);

    expect(page.painter.draw).toHaveBeenCalledTimes(121);
    expect(page.pendingFrames).toBe(1);
    expect(page.model.presence).toBeGreaterThan(0.95);
  });

  it.each([
    ["a 60 Hz screen", 60, 60],
    ["a 90 Hz screen", 90, 90],
    ["a 120 Hz screen", 120, 60],
    ["a 144 Hz screen", 144, 72],
    ["a 240 Hz screen", 240, 80],
  ])("draws %s at a pace the drift needs, and no faster", (_screen, refreshRate, drawn) => {
    const page = fakePage();
    running(page);
    const before = page.painter.draw.mock.calls.length;

    page.frame(refreshRate, 1000 / refreshRate);

    expect(page.painter.draw.mock.calls.length - before).toBe(drawn);
    expect(page.pendingFrames).toBe(1);
  });

  it("moves the icons as far in a second on a fast screen as on a slow one", () => {
    const travelled = [60, 120].map((refreshRate) => {
      jest.spyOn(Math, "random").mockImplementation(seeded(7));
      const page = fakePage();
      running(page);
      const before = places(page.icons);
      page.frame(refreshRate, 1000 / refreshRate);
      return page.icons.reduce((sum, icon, i) => sum + Math.hypot(icon.x - before[i].x, icon.y - before[i].y), 0);
    });

    expect(travelled[1]).toBeGreaterThan(0);
    expect(travelled[1] / travelled[0]).toBeCloseTo(1, 1);
  });

  it("keeps its measurement of the main logo while the page holds still", () => {
    const page = fakePage();
    page.keeper.box = { left: 620, top: 350, width: 200, height: 200 };
    running(page);
    const measured = page.keeper.getBoundingClientRect.mock.calls.length;
    const searched = page.document.querySelector.mock.calls.length;

    // A sixth of a second with the pointer moving: nothing that moves the page.
    page.movePointer(300, 300);
    page.frame(10);

    expect(page.keeper.getBoundingClientRect).toHaveBeenCalledTimes(measured);
    // The logo is looked up again only when the document changes.
    expect(page.document.querySelector).toHaveBeenCalledTimes(searched);
    expect(page.document.querySelector).toHaveBeenCalledWith("[data-scene-keeper]");
    expect(page.host.getBoundingClientRect).toHaveBeenCalledTimes(1);
  });

  it("measures the main logo again, once a frame, when the page scrolls, changes or is resized", () => {
    const page = fakePage();
    page.keeper.box = { left: 620, top: 350, width: 200, height: 200 };
    running(page);
    const measure = page.keeper.getBoundingClientRect;
    let measured = measure.mock.calls.length;

    for (const move of [() => page.scrollTo(40), () => page.mutate(), () => page.resizeTo(1280, 720)]) {
      move();
      page.frame(3);
      expect(measure).toHaveBeenCalledTimes(++measured);
    }
  });

  it("follows a logo that moved without a word within a quarter of a second", () => {
    const page = fakePage();
    page.keeper.box = { left: 620, top: 350, width: 200, height: 200 };
    running(page);

    page.slideKeeper({ left: 420, top: 350, width: 200, height: 200 });
    page.frame(5);
    expect(page.model.flock.field.x).toBe(720);

    page.frame(15);
    expect(page.model.flock.field.x).toBeLessThan(720);
    page.frame(300);
    expect(page.model.flock.field.x).toBeCloseTo(520, 0);
  });

  it("moves the clear space with the logo, and closes it on a page without one", () => {
    const { page } = atRest();
    page.setKeeper({ left: 100, top: 100, width: 120, height: 120 });
    page.untilRest();
    expect(page.model.flock.field).toMatchObject({ x: 160, y: 740, strength: 1 });
    expect(page.model.flock.field.radius).toBeCloseTo(126, 6);

    page.setKeeper(null);
    page.untilRest();
    expect(page.model.flock.field.strength).toBe(0);
  });

  it("keeps no space clear for a logo that is not laid out", () => {
    const { page } = atRest();
    page.setKeeper({ left: 0, top: 0, width: 0, height: 0 });
    page.untilRest();
    expect(page.model.flock.field.strength).toBe(0);
  });

  it("carries the icons along as the page scrolls, the nearer ones further", () => {
    const page = fakePage();
    running(page);
    page.frame(30);

    const before = places(page.icons);
    page.scrollTo(100);
    page.frame();

    // An icon that bumps another or wraps round the edge lands elsewhere; nearly all do neither.
    const carried = page.icons.filter((icon, i) => {
      const expected = 100 * (0.12 + 0.3 * icon.depth) + icon.vy * (FRAME / 1000);
      return Math.abs(icon.y - before[i].y - expected) < 0.5;
    });
    expect(carried.length).toBeGreaterThan(FLOCK_SIZE.wide * 0.85);
  });

  it("applies a new viewport size with the next frame, to the flock and the drawing together", () => {
    const page = fakePage();
    running(page);

    page.resizeTo(1440, 900);
    page.frame();
    expect(page.painter.resize).toHaveBeenCalledTimes(1);

    page.resizeTo(390, 844);
    expect(page.painter.resize).toHaveBeenCalledTimes(1);
    page.frame();
    expect(page.painter.resize).toHaveBeenLastCalledWith(390, 844);
    expect(page.model.flock).toMatchObject({ width: 390, height: 844, population: FLOCK_SIZE.narrow });
  });
});

describe("resting", () => {
  it("asks for no frames while the tab is hidden, and takes up where it left off", () => {
    const page = fakePage();
    running(page);
    page.frame(30);
    const { time } = page.model.flock;

    page.setHidden(true);
    expect(page.pendingFrames).toBe(0);
    page.movePointer(10, 10);
    page.scrollTo(5000);
    expect(page.pendingFrames).toBe(0);

    page.wait(60_000);
    const before = places(page.icons);
    page.setHidden(false);
    expect(page.pendingFrames).toBe(1);

    // The first frame back covers no time and no scrolling, so nothing leaps.
    page.frame();
    expect(page.model.flock.time).toBe(time);
    expect(moved(before, page.icons)).toBe(0);

    page.frame();
    expect(page.model.flock.time).toBeCloseTo(time + FRAME / 1000, 6);
  });

  it("fades out behind a video, then stops drawing until the video ends", () => {
    const page = fakePage();
    running(page);
    page.frame(120);

    page.setFocusMode(true);
    const frames = page.untilRest();
    expect(page.model.presence).toBe(0);
    // A little over three seconds: long enough to read as a fade, short enough to be gone.
    expect(frames).toBeGreaterThan(60);
    expect(frames).toBeLessThan(300);

    page.movePointer(10, 10);
    page.scrollTo(300);
    page.resizeTo(1200, 800);
    page.mutate();
    expect(page.pendingFrames).toBe(0);

    page.setFocusMode(false);
    expect(page.pendingFrames).toBe(1);
    page.frame(240);
    expect(page.model.presence).toBe(1);
    expect(page.painter.resize).toHaveBeenLastCalledWith(1200, 800);
  });

  it("does not start drawing behind a video that was already playing", () => {
    const page = fakePage();
    page.setFocusMode(true);
    startScene(page.host);
    page.logoArrives();
    expect(page.pendingFrames).toBe(0);

    page.setFocusMode(false);
    expect(page.pendingFrames).toBe(1);
  });
});

describe("under reduced motion", () => {
  it("fades in, then draws only when something changes", () => {
    const page = fakePage({ reducedMotion: true });
    running(page);
    page.untilRest();

    expect(page.model.presence).toBe(1);
    const drawn = page.painter.draw.mock.calls.length;
    const before = places(page.icons);

    // Scrolling is drawn once, and carries nothing along.
    page.scrollTo(400);
    expect(page.pendingFrames).toBe(1);
    page.untilRest();
    expect(page.painter.draw).toHaveBeenCalledTimes(drawn + 1);
    expect(moved(before, page.icons, 0)).toBe(0);

    page.resizeTo(1440, 800);
    expect(page.pendingFrames).toBe(1);
    page.untilRest();
    expect(page.painter.resize).toHaveBeenLastCalledWith(1440, 800);

    // The tumble never started.
    expect(page.model.flock.time).toBe(0);
  });

  it("keeps the clear space in its place while the page scrolls its logo away, so no icon is moved", () => {
    const { page } = atRest();
    page.setKeeper({ left: 660, top: 200, width: 120, height: 120 });
    page.untilRest();
    const before = places(page.icons);
    const { x, y } = page.model.flock.field;

    // The page scrolls 150 pixels, and its logo rides up the window with it.
    page.slideKeeper({ left: 660, top: 50, width: 120, height: 120 });
    page.scrollTo(150);
    page.untilRest();

    expect(moved(before, page.icons, 0)).toBe(0);
    expect(page.model.flock.field).toMatchObject({ x, y });
  });

  it("moves the clear space to where the logo stands at the top of the page, as soon as the setting is switched on", () => {
    const page = fakePage();
    // The page was opened 150 pixels down, so its logo stands that much higher in the window.
    page.window.scrollY = 150;
    page.keeper.box = { left: 660, top: 50, width: 120, height: 120 };
    running(page);
    page.frame(240);
    // With motion the clear space follows the logo up the window. It has just been measured
    // again, so only the setting can ask for another look.
    page.mutate();
    page.frame();
    expect(page.model.flock.field.y).toBe(790);

    page.setReducedMotion(true);
    page.frame();
    // It now lies where the logo stands when the page is at the top, and scrolling leaves it there.
    expect(page.model.flock.field.y).toBe(640);
  });

  it("still lights the icon under the pointer, and lets it fade when the pointer leaves", () => {
    const { page } = atRest();
    const [icon] = page.icons;

    page.pointAt(icon);
    expect(page.pendingFrames).toBe(1);
    page.untilRest();
    expect(icon.hover).toBe(1);
    expect(page.icons.filter(({ hover }) => hover > 0)).toEqual([icon]);

    page.pointerLeaves();
    const frames = page.untilRest();
    expect(icon.hover).toBe(0);
    // Out is slower than in: a few seconds, not a blink.
    expect(frames).toBeGreaterThan(120);
  });

  it("leaves an icon dark while it lies over a row of quiet text, and lights it once the row is gone", () => {
    const { page } = atRest();
    const icon = page.icons[7];
    const top = page.model.flock.height - icon.y;
    const [row] = page.setQuiet({ left: icon.x - 200, top: top - 10, width: 400, height: 20 });
    page.untilRest();

    page.pointAt(icon);
    page.untilRest();
    expect(page.document.querySelectorAll).toHaveBeenCalledWith("[data-scene-quiet]");
    expect(row.getBoundingClientRect).toHaveBeenCalled();
    expect(page.icons.every(({ hover }) => hover === 0)).toBe(true);

    page.setQuiet();
    page.untilRest();
    expect(page.icons[7].hover).toBe(1);
  });

  it("takes quiet text that has no box as no text at all", () => {
    const { page } = atRest();
    const icon = page.icons[7];
    // A row that is hidden or empty still measures as a place, with nothing in it to keep readable.
    page.setQuiet({ left: icon.x, top: page.model.flock.height - icon.y, width: 0, height: 0 });
    page.untilRest();

    page.pointAt(icon);
    page.untilRest();
    expect(icon.hover).toBe(1);
  });

  it("follows the setting when it changes while the page is open", () => {
    const page = fakePage();
    running(page);
    page.frame(240);
    expect(page.pendingFrames).toBe(1);

    page.setReducedMotion(true);
    page.untilRest();
    const { time } = page.model.flock;

    page.setReducedMotion(false);
    page.frame(60);
    expect(page.pendingFrames).toBe(1);
    expect(page.model.flock.time).toBeGreaterThan(time + 0.9);
  });
});

describe("files dragged over the window", () => {
  it("make every icon glow until they are dropped", () => {
    const { page } = atRest();

    page.drag("dragenter");
    page.untilRest();
    expect(page.model.excite).toBe(1);

    page.drag("drop");
    page.untilRest();
    expect(page.model.excite).toBe(0);
  });

  it("stop the glow when the drag is called off, whatever it was still over", () => {
    const { page } = atRest();

    page.drag("dragenter");
    page.drag("dragenter");
    page.drag("dragend");
    page.untilRest();
    expect(page.model.excite).toBe(0);

    // The count starts afresh with the next drag.
    page.drag("dragenter");
    page.drag("dragleave");
    page.untilRest();
    expect(page.model.excite).toBe(0);
  });

  it("keep the glow while the drag passes from one element to the next", () => {
    const { page } = atRest();

    // Entering a child is reported before leaving its parent.
    page.drag("dragenter");
    page.drag("dragenter");
    page.drag("dragleave");
    page.untilRest();
    expect(page.model.excite).toBe(1);

    page.drag("dragleave");
    page.untilRest();
    expect(page.model.excite).toBe(0);
  });

  it("are the only thing dragged that counts", () => {
    const { page } = atRest();

    page.drag("dragenter", ["text/plain"]);
    expect(page.pendingFrames).toBe(0);
    page.drag("dragleave", ["text/plain"]);
    expect(page.model.excite).toBe(0);
  });
});

describe("disposing the scene", () => {
  it("stops the frames, the watching and the painter", () => {
    const page = fakePage();
    const scene = running(page);
    page.frame(10);

    scene.dispose();

    expect(page.pendingFrames).toBe(0);
    expect(page.watchers).toBe(0);
    expect(page.painter.dispose).toHaveBeenCalledTimes(1);

    page.movePointer(10, 10);
    page.pointerLeaves();
    page.scrollTo(300);
    page.drag("dragenter");
    page.setReducedMotion(true);
    page.setHidden(true);
    page.setHidden(false);
    expect(page.pendingFrames).toBe(0);
  });

  it("leaves a second scene on the same page running on its own", () => {
    const page = fakePage();
    running(page).dispose();
    const draws = page.painter.draw.mock.calls.length;

    running(page);
    page.frame(5);

    expect(page.pendingFrames).toBe(1);
    expect(page.watchers).toBe(2);
    expect(page.painter.draw).toHaveBeenCalledTimes(draws + 6);
  });
});

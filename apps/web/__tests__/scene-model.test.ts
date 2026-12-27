import {
  INSTANCE_STRIDE,
  QUAD_SCALE,
  advanceScene,
  createSceneModel,
  packInstances,
  type SceneFrame,
  type SceneModel,
} from "../src/components/background-scene/scene-model";
import { FLOCK_SIZE, MAX_STEP, resizeFlock } from "../src/lib/flock";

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

function wideScene(): SceneModel {
  return createSceneModel(1440, 900, seeded(1));
}

function frame(overrides: Partial<SceneFrame> = {}): SceneFrame {
  return {
    dt: FRAME,
    scroll: 0,
    field: null,
    pointer: null,
    reducedMotion: false,
    hidden: false,
    excited: false,
    ...overrides,
  };
}

/** Advances frame by frame until the scene asks for no more, and returns how long that took. */
function secondsUntilRest(scene: SceneModel, step: SceneFrame): number {
  let frames = 0;
  while (advanceScene(scene, step)) expect(++frames).toBeLessThan(1200);
  return frames * step.dt;
}

function instance(out: Float32Array, index: number): number[] {
  return Array.from(out.subarray(index * INSTANCE_STRIDE, (index + 1) * INSTANCE_STRIDE));
}

describe("createSceneModel", () => {
  it("starts with the full flock, invisible and calm", () => {
    const scene = wideScene();
    expect(scene.flock.icons).toHaveLength(FLOCK_SIZE.wide);
    expect(scene.presence).toBe(0);
    expect(scene.excite).toBe(0);
  });
});

describe("advanceScene", () => {
  it("fades the scene in and keeps asking for frames while the icons drift", () => {
    const scene = wideScene();
    expect(advanceScene(scene, frame())).toBe(true);
    expect(scene.presence).toBeGreaterThan(0);
    expect(scene.presence).toBeLessThan(0.05);

    let asked = true;
    for (let frames = 0; frames < 240; frames++) asked = advanceScene(scene, frame()) && asked;
    expect(scene.presence).toBe(1);
    expect(asked).toBe(true);
    expect(scene.flock.time).toBeGreaterThan(4);
  });

  it("fades out behind a video and then asks for no more frames", () => {
    const scene = wideScene();
    scene.presence = 1;

    expect(advanceScene(scene, frame({ hidden: true }))).toBe(true);
    expect(scene.presence).toBeLessThan(1);
    expect(scene.presence).toBeGreaterThan(0.95);

    const seconds = secondsUntilRest(scene, frame({ hidden: true }));
    expect(scene.presence).toBe(0);
    expect(seconds).toBeGreaterThan(2);
    expect(seconds).toBeLessThan(4);
    expect(advanceScene(scene, frame({ hidden: true }))).toBe(false);
  });

  it("comes back when the video ends", () => {
    const scene = wideScene();
    expect(advanceScene(scene, frame({ hidden: true }))).toBe(false);

    expect(advanceScene(scene, frame())).toBe(true);
    expect(scene.presence).toBeGreaterThan(0);
  });

  it("glows while files are dragged over the window and calms down afterwards", () => {
    const scene = wideScene();
    advanceScene(scene, frame({ excited: true }));
    expect(scene.excite).toBeGreaterThan(0);
    expect(scene.excite).toBeLessThan(0.1);

    for (let frames = 0; frames < 120; frames++) advanceScene(scene, frame({ excited: true }));
    expect(scene.excite).toBe(1);
    for (let frames = 0; frames < 120; frames++) advanceScene(scene, frame());
    expect(scene.excite).toBe(0);
  });

  it("does not let a stalled frame jump the fade", () => {
    const stalled = wideScene();
    const steady = wideScene();
    advanceScene(stalled, frame({ dt: 30 }));
    advanceScene(steady, frame({ dt: MAX_STEP }));
    expect(stalled).toEqual(steady);
    expect(stalled.presence).toBeLessThan(0.15);
  });

  describe("under reduced motion", () => {
    const still = (overrides: Partial<SceneFrame> = {}) => frame({ reducedMotion: true, ...overrides });

    it("asks for frames only until the scene has faded in", () => {
      const scene = wideScene();
      const seconds = secondsUntilRest(scene, still());
      expect(scene.presence).toBe(1);
      expect(seconds).toBeGreaterThan(2);
      expect(seconds).toBeLessThan(4);
      expect(scene.flock.time).toBe(0);
      expect(advanceScene(scene, still())).toBe(false);
    });

    it("wakes for the pointer and rests again once the icon is lit", () => {
      const scene = wideScene();
      secondsUntilRest(scene, still());
      const [icon] = scene.flock.icons;
      const hovering = still({ pointer: { x: icon.x, y: icon.y } });

      expect(advanceScene(scene, hovering)).toBe(true);
      secondsUntilRest(scene, hovering);
      expect(icon.hover).toBe(1);

      expect(advanceScene(scene, still())).toBe(true);
      secondsUntilRest(scene, still());
      expect(icon.hover).toBe(0);
    });

    it("wakes for dragged files and for a video starting", () => {
      const scene = wideScene();
      secondsUntilRest(scene, still());

      expect(advanceScene(scene, still({ excited: true }))).toBe(true);
      secondsUntilRest(scene, still({ excited: true }));
      expect(scene.excite).toBe(1);

      expect(advanceScene(scene, still({ excited: true, hidden: true }))).toBe(true);
      secondsUntilRest(scene, still({ excited: true, hidden: true }));
      expect(scene.presence).toBe(0);
    });
  });
});

describe("packInstances", () => {
  const out = new Float32Array(FLOCK_SIZE.wide * INSTANCE_STRIDE);

  function shownScene(): SceneModel {
    const scene = wideScene();
    scene.presence = 1;
    scene.flock.time = 12.5;
    return scene;
  }

  it("uses eight floats per icon and a quad 1.8 times the logo", () => {
    expect(INSTANCE_STRIDE).toBe(8);
    expect(QUAD_SCALE).toBe(1.8);
  });

  it("draws nothing while the scene is faded out", () => {
    expect(packInstances(wideScene(), out)).toBe(0);
  });

  it("writes where each icon is, how large, how it is turned and how visible", () => {
    const scene = shownScene();
    expect(packInstances(scene, out)).toBe(FLOCK_SIZE.wide);

    scene.flock.icons.forEach((icon, index) => {
      const [x, y, quad, turnX, turnY, turnZ, glow, fade] = instance(out, index);
      expect(x).toBeCloseTo(icon.x, 3);
      expect(y).toBeCloseTo(icon.y, 3);
      expect(quad).toBeCloseTo(icon.size * 1.8, 4);
      expect(turnX).toBeCloseTo(Math.cos(12.5 * 0.28 + icon.phase) * 0.3, 5);
      expect(turnY).toBeCloseTo(Math.sin(12.5 * 0.35 + icon.phase) * 0.55, 5);
      expect(turnZ).toBeCloseTo(icon.tilt + 12.5 * icon.spin, 5);
      expect(glow).toBe(0);
      expect(fade).toBeCloseTo(0.55 + 0.45 * icon.depth, 5);
    });
  });

  it("swells a lit icon a little and glows it at three quarters of full strength", () => {
    const scene = shownScene();
    const [lit, half] = scene.flock.icons;
    lit.hover = 1;
    half.hover = 0.5;
    packInstances(scene, out);

    expect(instance(out, 0)[2]).toBeCloseTo(lit.size * 1.8 * 1.06, 4);
    expect(instance(out, 0)[6]).toBeCloseTo(0.75, 6);
    expect(instance(out, 1)[2]).toBeCloseTo(half.size * 1.8 * 1.03, 4);
    expect(instance(out, 1)[6]).toBeCloseTo(0.375, 6);
  });

  it("glows every icon slightly for dragged files, and a hovered one no less than before", () => {
    const scene = shownScene();
    scene.excite = 1;
    scene.flock.icons[0].hover = 1;
    packInstances(scene, out);

    expect(instance(out, 0)[6]).toBeCloseTo(0.75, 6);
    for (let index = 1; index < FLOCK_SIZE.wide; index++) {
      expect(instance(out, index)[6]).toBeCloseTo(0.45 * 0.75, 6);
    }
  });

  it("fades each icon with the scene and with its own place in the flock", () => {
    const scene = shownScene();
    scene.presence = 0.5;
    const [icon] = scene.flock.icons;
    icon.fade = 0.5;
    packInstances(scene, out);
    expect(instance(out, 0)[7]).toBeCloseTo(0.25 * (0.55 + 0.45 * icon.depth), 6);
  });

  it("draws only the icons in play on a phone", () => {
    const scene = createSceneModel(390, 844, seeded(1));
    scene.presence = 1;
    expect(packInstances(scene, out)).toBe(FLOCK_SIZE.narrow);
  });

  it("keeps drawing icons that are leaving until they have faded", () => {
    const scene = shownScene();
    resizeFlock(scene.flock, 390, 844);
    advanceScene(scene, frame());
    expect(packInstances(scene, out)).toBe(FLOCK_SIZE.wide);

    for (let frames = 0; frames < 300; frames++) advanceScene(scene, frame());
    expect(packInstances(scene, out)).toBe(FLOCK_SIZE.narrow);
  });

  it("holds every icon in one pose under reduced motion", () => {
    const scene = shownScene();
    scene.flock.time = 0;
    packInstances(scene, out);
    const before = Array.from(out);

    for (let frames = 0; frames < 120; frames++) advanceScene(scene, frame({ reducedMotion: true }));
    packInstances(scene, out);
    expect(Array.from(out)).toEqual(before);
  });
});

import { createPainter } from "../src/components/background-scene/painter";
import { INSTANCE_STRIDE, createSceneModel, type SceneModel } from "../src/components/background-scene/scene-model";
import { fragmentShader, vertexShader } from "../src/components/background-scene/shaders";
import { FLOCK_SIZE } from "../src/lib/flock";

// three ships as ES modules only, which this Jest setup does not load, and a node environment
// has no WebGL for it to draw with. These stand-ins keep whatever the painter hands the library,
// so the tests can read back what it was asked for. What reaches the screen needs a browser.
jest.mock("three", () => {
  class BufferAttribute {
    constructor(
      readonly array: ArrayLike<number>,
      readonly itemSize: number,
    ) {}
  }
  class InstancedInterleavedBuffer {
    usage = "static";
    needsUpdate = false;
    constructor(
      readonly array: Float32Array,
      readonly stride: number,
    ) {}
    setUsage(usage: string) {
      this.usage = usage;
      return this;
    }
  }
  class InterleavedBufferAttribute {
    constructor(
      readonly data: InstancedInterleavedBuffer,
      readonly itemSize: number,
      readonly offset: number,
    ) {}
  }
  class InstancedBufferGeometry {
    index: number[] = [];
    attributes: Record<string, unknown> = {};
    instanceCount = Infinity;
    dispose = jest.fn();
    setIndex(index: number[]) {
      this.index = index;
    }
    setAttribute(name: string, attribute: unknown) {
      this.attributes[name] = attribute;
    }
  }
  class Texture {
    image: unknown = null;
    needsUpdate = false;
    dispose = jest.fn();
  }
  class ShaderMaterial {
    dispose = jest.fn();
    constructor(readonly parameters: unknown) {}
  }
  class Mesh {
    frustumCulled = true;
    constructor(
      readonly geometry: unknown,
      readonly material: unknown,
    ) {}
  }
  class Scene {
    children: unknown[] = [];
    add(child: unknown) {
      this.children.push(child);
    }
  }
  class OrthographicCamera {
    updateProjectionMatrix = jest.fn();
    constructor(
      public left: number,
      public right: number,
      public top: number,
      public bottom: number,
    ) {}
  }
  type Ground = { color: number; alpha: number };
  type Listening = {
    addEventListener(type: string, listener: () => void): void;
    removeEventListener(type: string, listener: () => void): void;
  };
  // As in the library, a context that has alpha is cleared to nothing until told otherwise.
  const NO_GROUND: Ground = { color: 0x000000, alpha: 0 };
  class WebGLRenderer {
    static made: WebGLRenderer[] = [];
    static broken = false;
    sortObjects = true;
    /** What the canvas is cleared to next. */
    ground = NO_GROUND;
    /** The ground under everything painted so far, whether a frame or a bare clear. */
    painted: Ground[] = [];
    setClearColor = jest.fn((color: number, alpha: number) => {
      this.ground = { color, alpha };
    });
    clearColor = jest.fn(() => {
      this.painted.push(this.ground);
    });
    render = jest.fn(() => {
      this.painted.push(this.ground);
    });
    setPixelRatio = jest.fn();
    setSize = jest.fn();
    dispose = jest.fn(() => this.parameters.canvas.removeEventListener("webglcontextrestored", this.startAfresh));
    forceContextLoss = jest.fn();
    constructor(readonly parameters: { canvas: Listening }) {
      if (WebGLRenderer.broken) throw new Error("The graphics context could not be used.");
      // The library listens before anyone else can, and rebuilds its state when a lost context
      // returns, which forgets the ground it was given.
      parameters.canvas.addEventListener("webglcontextrestored", this.startAfresh);
      WebGLRenderer.made.push(this);
    }
    private readonly startAfresh = () => {
      this.ground = NO_GROUND;
    };
  }

  return {
    DynamicDrawUsage: "dynamic",
    Float32BufferAttribute: BufferAttribute,
    InstancedBufferAttribute: BufferAttribute,
    InstancedBufferGeometry,
    InstancedInterleavedBuffer,
    InterleavedBufferAttribute,
    Mesh,
    OrthographicCamera,
    Scene,
    ShaderMaterial,
    Texture,
    WebGLRenderer,
  };
});

type Spy = jest.Mock;
type InstanceBuffer = { array: Float32Array; stride: number; usage: string; needsUpdate: boolean };
type Attribute = { array: ArrayLike<number>; itemSize: number; offset?: number; data?: InstanceBuffer };
type Geometry = { index: number[]; attributes: Record<string, Attribute>; instanceCount: number; dispose: Spy };
type Logo = { image: unknown; needsUpdate: boolean; dispose: Spy };
type Material = { parameters: Record<string, unknown> & { uniforms: { map: { value: Logo } } }; dispose: Spy };
type Camera = { left: number; right: number; top: number; bottom: number; updateProjectionMatrix: Spy };
type Ground = { color: number; alpha: number };
type Renderer = {
  parameters: { canvas: unknown; context: unknown };
  sortObjects: boolean;
  ground: Ground;
  painted: Ground[];
  setClearColor: Spy;
  clearColor: Spy;
  setPixelRatio: Spy;
  setSize: Spy;
  render: Spy;
  dispose: Spy;
  forceContextLoss: Spy;
};

const three = jest.requireMock<{ DynamicDrawUsage: string; WebGLRenderer: { made: Renderer[]; broken: boolean } }>("three");

function fakeCanvas(context: object | null) {
  const listeners = new Map<string, Set<() => void>>();
  return {
    style: { cssText: "", opacity: "" },
    attributes: {} as Record<string, string>,
    getContext: jest.fn(() => context),
    setAttribute(name: string, value: string) {
      this.attributes[name] = value;
    },
    addEventListener(type: string, listener: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)?.add(listener);
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener);
    },
    remove: jest.fn(),
    listening: (type: string) => listeners.get(type)?.size ?? 0,
    dispatch: (type: string) => listeners.get(type)?.forEach((listener) => listener()),
  };
}

type FakeImage = { onload: (() => void) | null; src: string };

function setUp({ webgl = true, devicePixelRatio = 1 } = {}) {
  const context = webgl ? {} : null;
  const canvas = fakeCanvas(context);
  const images: FakeImage[] = [];
  const host = { append: jest.fn() };
  const onReady = jest.fn();

  Object.assign(globalThis, {
    window: { devicePixelRatio },
    document: { createElement: () => canvas },
    Image: class {
      onload = null;
      src = "";
      constructor() {
        images.push(this);
      }
    },
  });

  const painter = createPainter(host as unknown as HTMLElement, FLOCK_SIZE.wide, onReady);
  const { made } = three.WebGLRenderer;
  return { painter, context, canvas, images, host, onReady, renderer: made[made.length - 1] };
}

function readyPainter(options?: Parameters<typeof setUp>[0]) {
  const all = setUp(options);
  if (!all.painter) throw new Error("the painter was not created");
  all.images[0].onload?.();
  return { ...all, painter: all.painter };
}

/** What the renderer was last asked to draw. */
function drawn(renderer: Renderer) {
  const calls = renderer.render.mock.calls;
  const [scene, camera] = calls[calls.length - 1] as [
    { children: { geometry: Geometry; material: Material; frustumCulled: boolean }[] },
    Camera,
  ];
  const [mesh] = scene.children;
  return { scene, camera, mesh, geometry: mesh.geometry, material: mesh.material };
}

function shownScene(width = 1440, height = 900): SceneModel {
  const scene = createSceneModel(width, height);
  scene.presence = 1;
  return scene;
}

afterEach(() => {
  three.WebGLRenderer.made.length = 0;
  three.WebGLRenderer.broken = false;
  for (const name of ["window", "document", "Image"]) Reflect.deleteProperty(globalThis, name);
});

describe("createPainter", () => {
  it("returns nothing, and leaves the page alone, where WebGL 2 is missing", () => {
    const { painter, canvas, host } = setUp({ webgl: false });
    expect(painter).toBeNull();
    expect(canvas.getContext).toHaveBeenCalledWith("webgl2", expect.anything());
    expect(three.WebGLRenderer.made).toHaveLength(0);
    expect(host.append).not.toHaveBeenCalled();
  });

  it("returns nothing where the renderer cannot use the context", () => {
    three.WebGLRenderer.broken = true;
    const { painter, host } = setUp();
    expect(painter).toBeNull();
    expect(host.append).not.toHaveBeenCalled();
  });

  it("asks for a frugal context: low power, no depth, stencil or multisampling", () => {
    const { canvas } = setUp();
    expect(canvas.getContext).toHaveBeenCalledWith("webgl2", expect.objectContaining({
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
    }));
  });

  it("asks for no context at all where the browser would draw in software", () => {
    const { canvas } = setUp();
    expect(canvas.getContext).toHaveBeenCalledWith("webgl2", expect.objectContaining({ failIfMajorPerformanceCaveat: true }));
  });

  it("hands the renderer that canvas and context, and has it paint an opaque black ground", () => {
    const { renderer, canvas, context } = setUp();
    expect(three.WebGLRenderer.made).toHaveLength(1);
    expect(renderer.parameters).toEqual({ canvas, context });
    expect(renderer.setClearColor).toHaveBeenCalledWith(0x000000, 1);
  });

  it("adds one canvas that fills its host and is hidden from assistive technology", () => {
    const { canvas, host } = setUp();
    expect(host.append).toHaveBeenCalledTimes(1);
    expect(host.append).toHaveBeenCalledWith(canvas);
    expect(canvas.attributes["aria-hidden"]).toBe("true");
    expect(canvas.style.cssText).toContain("display:block;width:100%;height:100%");
  });

  it("is ready once the logo has loaded from the site's own origin", () => {
    const { painter, images, onReady } = setUp();
    expect(images).toHaveLength(1);
    expect(images[0].src).toBe("/lightbird-logo.png");
    expect(painter?.ready).toBe(false);
    expect(onReady).not.toHaveBeenCalled();

    images[0].onload?.();

    expect(painter?.ready).toBe(true);
    expect(onReady).toHaveBeenCalledTimes(1);
  });
});

describe("what the painter draws", () => {
  function firstFrame() {
    const all = readyPainter();
    all.painter.resize(1440, 900);
    all.painter.draw(shownScene());
    return { ...all, ...drawn(all.renderer) };
  }

  it("is a single mesh: one quad, drawn once for every icon", () => {
    const { renderer, scene, mesh, geometry } = firstFrame();
    expect(scene.children).toHaveLength(1);
    expect(geometry.index).toEqual([0, 1, 2, 2, 1, 3]);
    expect(Array.from(geometry.attributes.position.array)).toEqual([-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0]);
    // The shader places the icons, so neither culling nor sorting has anything to go by.
    expect(mesh.frustumCulled).toBe(false);
    expect(renderer.sortObjects).toBe(false);
  });

  it("feeds the shader every attribute it declares, at the size it declares", () => {
    const { geometry } = firstFrame();
    const declared = Object.fromEntries(
      [...vertexShader.matchAll(/attribute (float|vec[234]) (\w+);/g)].map(([, type, name]) => [
        name,
        type === "float" ? 1 : Number(type.slice(3)),
      ]),
    );
    const { position, ...fed } = Object.fromEntries(
      Object.entries(geometry.attributes).map(([name, attribute]) => [name, attribute.itemSize]),
    );

    expect(declared).toEqual({ aCenter: 2, aSize: 1, aTurn: 3, aTint: 3, aGlow: 2 });
    expect(fed).toEqual(declared);
    // The library declares the quad's own corners.
    expect(position).toBe(3);
  });

  it("keeps the values that change every frame in one interleaved buffer", () => {
    const { geometry } = firstFrame();
    const { aCenter, aSize, aTurn, aGlow } = geometry.attributes;
    expect([aCenter.offset, aSize.offset, aTurn.offset, aGlow.offset]).toEqual([0, 2, 3, 6]);

    expect(new Set([aCenter.data, aSize.data, aTurn.data, aGlow.data]).size).toBe(1);
    expect(aCenter.data?.stride).toBe(INSTANCE_STRIDE);
    expect(aCenter.data?.array).toHaveLength(FLOCK_SIZE.wide * INSTANCE_STRIDE);
    expect(aCenter.data?.usage).toBe(three.DynamicDrawUsage);
  });

  it("gives the icons six quiet tints in turn, as the plain colour values", () => {
    const { geometry } = firstFrame();
    const tints = Array.from(geometry.attributes.aTint.array);
    const tintOf = (icon: number) => tints.slice(icon * 3, icon * 3 + 3);

    expect(tints).toHaveLength(FLOCK_SIZE.wide * 3);
    expect(tintOf(0)[0]).toBeCloseTo(0x14 / 255, 6);
    expect(tintOf(0)[1]).toBeCloseTo(0x1c / 255, 6);
    expect(tintOf(0)[2]).toBeCloseTo(0x26 / 255, 6);
    expect(new Set([0, 1, 2, 3, 4, 5].map((icon) => tintOf(icon).join())).size).toBe(6);
    expect(tintOf(6)).toEqual(tintOf(0));
  });

  it("blends premultiplied colour, without depth, through the scene's two shaders", () => {
    const { material, images } = firstFrame();
    expect(material.parameters).toMatchObject({
      vertexShader,
      fragmentShader,
      transparent: true,
      premultipliedAlpha: true,
      depthTest: false,
      depthWrite: false,
    });
    const logo = material.parameters.uniforms.map.value;
    expect(logo.image).toBe(images[0]);
    expect(logo.needsUpdate).toBe(true);
  });
});

describe("the shaders", () => {
  const varyings = (source: string) =>
    [...source.matchAll(/varying (\w+) (\w+);/g)].map(([, type, name]) => `${type} ${name}`).sort();

  it("agree on what the vertex shader passes to the fragment shader", () => {
    expect(varyings(vertexShader)).toEqual(["float vFade", "float vHover", "vec2 vUv", "vec3 vTint"]);
    expect(varyings(fragmentShader)).toEqual(varyings(vertexShader));
  });

  it("write the size of the quad as a float, which the shading language insists on", () => {
    expect(fragmentShader).toContain("(vUv - 0.5) * 1.8 + 0.5");
  });
});

describe("painter.resize", () => {
  it("sizes the drawing in CSS pixels, at no more than twice the density", () => {
    const sharp = readyPainter({ devicePixelRatio: 3 });
    sharp.painter.resize(800, 600);
    expect(sharp.renderer.setPixelRatio).toHaveBeenLastCalledWith(2);
    // The stylesheet sizes the canvas; the renderer only sizes the drawing buffer.
    expect(sharp.renderer.setSize).toHaveBeenLastCalledWith(800, 600, false);

    const plain = readyPainter({ devicePixelRatio: 1 });
    plain.painter.resize(800, 600);
    expect(plain.renderer.setPixelRatio).toHaveBeenLastCalledWith(1);
  });

  it("makes one unit of the scene one CSS pixel, from the bottom-left corner", () => {
    const { painter, renderer } = readyPainter();
    painter.resize(800, 600);
    painter.draw(shownScene(800, 600));

    const { camera } = drawn(renderer);
    expect([camera.left, camera.right, camera.bottom, camera.top]).toEqual([0, 800, 0, 600]);
    expect(camera.updateProjectionMatrix).toHaveBeenCalledTimes(1);
  });
});

describe("painter.draw", () => {
  it("renders once a frame, with every icon in play", () => {
    const { painter, renderer } = readyPainter();
    painter.resize(1440, 900);
    painter.draw(shownScene());

    expect(renderer.render).toHaveBeenCalledTimes(1);
    expect(drawn(renderer).geometry.instanceCount).toBe(FLOCK_SIZE.wide);
  });

  it("draws only the icons in play on a phone, and none once the scene has faded out", () => {
    const { painter, renderer } = readyPainter();
    painter.resize(390, 844);
    painter.draw(shownScene(390, 844));
    expect(drawn(renderer).geometry.instanceCount).toBe(FLOCK_SIZE.narrow);

    painter.draw(createSceneModel(390, 844));
    // The frame is still rendered: it is what clears the canvas to the bare ground.
    expect(renderer.render).toHaveBeenCalledTimes(2);
    expect(drawn(renderer).geometry.instanceCount).toBe(0);
  });

  it("sends the icons' new places to the graphics card on every frame", () => {
    const { painter, renderer } = readyPainter();
    const scene = shownScene();
    const [icon] = scene.flock.icons;
    painter.resize(1440, 900);
    painter.draw(scene);

    const instances = drawn(renderer).geometry.attributes.aCenter.data;
    if (!instances) throw new Error("the icons have no instance buffer");
    expect(instances.needsUpdate).toBe(true);
    expect(Array.from(instances.array.slice(0, 2))).toEqual([Math.fround(icon.x), Math.fround(icon.y)]);

    instances.needsUpdate = false;
    icon.x += 10;
    painter.draw(scene);
    expect(instances.needsUpdate).toBe(true);
    expect(instances.array[0]).toBe(Math.fround(icon.x));
  });

  it("follows the window onto a screen of another density", () => {
    const { painter, renderer } = readyPainter({ devicePixelRatio: 1 });
    painter.resize(800, 600);
    painter.draw(shownScene());
    expect(renderer.setPixelRatio).toHaveBeenLastCalledWith(1);

    (globalThis as unknown as { window: { devicePixelRatio: number } }).window.devicePixelRatio = 2;
    painter.draw(shownScene());
    expect(renderer.setPixelRatio).toHaveBeenLastCalledWith(2);
  });

  it("keeps the canvas unseen until its first frame, then lets it ease in", () => {
    const { painter, canvas } = readyPainter();
    expect(canvas.style.cssText).toContain("opacity:0");
    expect(canvas.style.cssText).toContain("transition:opacity");
    expect(canvas.style.opacity).toBe("");

    painter.resize(1440, 900);
    painter.draw(shownScene());
    expect(canvas.style.opacity).toBe("1");
  });
});

describe("a lost graphics context", () => {
  const BLACK: Ground = { color: 0x000000, alpha: 1 };

  it("makes the painter wait, and announces when it can draw again", () => {
    const { painter, canvas, onReady } = readyPainter();
    expect(onReady).toHaveBeenCalledTimes(1);

    canvas.dispatch("webglcontextlost");
    expect(painter.ready).toBe(false);

    canvas.dispatch("webglcontextrestored");
    expect(painter.ready).toBe(true);
    expect(onReady).toHaveBeenCalledTimes(2);
  });

  it("does not announce a restored context before the logo has loaded", () => {
    const { painter, canvas, onReady } = setUp();
    canvas.dispatch("webglcontextlost");
    canvas.dispatch("webglcontextrestored");
    expect(painter?.ready).toBe(false);
    expect(onReady).not.toHaveBeenCalled();
  });

  it("paints the black ground again the moment the context comes back", () => {
    const { painter, canvas, renderer } = readyPainter();
    painter.resize(1440, 900);
    painter.draw(shownScene());
    expect(renderer.painted).toEqual([BLACK]);

    canvas.dispatch("webglcontextlost");
    canvas.dispatch("webglcontextrestored");

    // It does not wait for a frame: behind a video the scene has faded out and draws none.
    expect(renderer.render).toHaveBeenCalledTimes(1);
    expect(renderer.painted).toEqual([BLACK, BLACK]);
  });

  it("keeps the black ground under the frames that follow", () => {
    const { painter, canvas, renderer } = readyPainter();
    painter.resize(1440, 900);
    canvas.dispatch("webglcontextlost");
    canvas.dispatch("webglcontextrestored");

    painter.draw(shownScene());
    painter.draw(shownScene());

    expect(renderer.render).toHaveBeenCalledTimes(2);
    expect(renderer.painted).toEqual([BLACK, BLACK, BLACK]);
  });
});

describe("painter.dispose", () => {
  it("frees what it made, gives the context back and takes its canvas away", () => {
    const { painter, renderer, canvas } = readyPainter();
    painter.resize(1440, 900);
    painter.draw(shownScene());
    const { geometry, material } = drawn(renderer);

    painter.dispose();

    expect(geometry.dispose).toHaveBeenCalledTimes(1);
    expect(material.dispose).toHaveBeenCalledTimes(1);
    expect(material.parameters.uniforms.map.value.dispose).toHaveBeenCalledTimes(1);
    expect(renderer.dispose).toHaveBeenCalledTimes(1);
    expect(renderer.forceContextLoss).toHaveBeenCalledTimes(1);
    expect(canvas.remove).toHaveBeenCalledTimes(1);
    expect(canvas.listening("webglcontextlost")).toBe(0);
    expect(canvas.listening("webglcontextrestored")).toBe(0);
  });

  it("stops waiting for a logo that has not arrived", () => {
    const { painter, images, onReady } = setUp();
    painter?.dispose();
    expect(images[0].onload).toBeNull();
    expect(onReady).not.toHaveBeenCalled();
  });

  it("does not ask for a context that is already lost to be lost again", () => {
    const { painter, renderer, canvas } = readyPainter();
    canvas.dispatch("webglcontextlost");
    painter.dispose();
    expect(renderer.forceContextLoss).not.toHaveBeenCalled();
    expect(canvas.remove).toHaveBeenCalledTimes(1);
  });
});

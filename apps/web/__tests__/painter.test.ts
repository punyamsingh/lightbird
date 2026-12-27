import { createPainter } from "../src/components/background-scene/painter";
import { INSTANCE_STRIDE, createSceneModel, type SceneModel } from "../src/components/background-scene/scene-model";
import { fragmentShader, vertexShader } from "../src/components/background-scene/shaders";
import { FLOCK_SIZE } from "../src/lib/flock";

type Listener = (event: { preventDefault(): void }) => void;
type Call = [name: string, ...args: unknown[]];

/**
 * A node environment has no WebGL. This stand-in keeps every call the painter makes, in order, so
 * the tests can read back what it asked for. What reaches the screen needs a browser.
 */
function fakeContext({ links = true } = {}) {
  const calls: Call[] = [];
  const loseContext = jest.fn();
  const attributes: string[] = [];
  const answers: Record<string, (...args: never[]) => unknown> = {
    getProgramParameter: () => links,
    getAttribLocation: (_program: unknown, name: string) => {
      if (!attributes.includes(name)) attributes.push(name);
      return attributes.indexOf(name);
    },
    getUniformLocation: (_program: unknown, name: string) => ({ uniform: name }),
    getExtension: () => ({ loseContext }),
    // The painter reuses its array, so the values are copied as they are sent.
    bufferSubData: () => undefined,
  };
  const gl = new Proxy({} as Record<string, unknown>, {
    get(_target, key: string) {
      if (key === key.toUpperCase()) return key;
      return (...args: unknown[]) => {
        calls.push([key, ...args.map((arg) => (arg instanceof Float32Array ? arg.slice() : arg))]);
        return answers[key] ? answers[key](...(args as never[])) : key.startsWith("create") ? { made: key } : undefined;
      };
    },
  });
  const named = (name: string) => calls.filter(([called]) => called === name).map(([, ...args]) => args);
  return { gl, calls, named, attributes, loseContext };
}

function fakeCanvas(context: object | null) {
  const listeners = new Map<string, Set<Listener>>();
  return {
    width: 300,
    height: 150,
    style: { cssText: "", opacity: "" },
    attributes: {} as Record<string, string>,
    getContext: jest.fn(() => context),
    setAttribute(name: string, value: string) {
      this.attributes[name] = value;
    },
    addEventListener(type: string, listener: Listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)?.add(listener);
    },
    removeEventListener(type: string, listener: Listener) {
      listeners.get(type)?.delete(listener);
    },
    remove: jest.fn(),
    listening: (type: string) => listeners.get(type)?.size ?? 0,
    dispatch(type: string) {
      const event = { preventDefault: jest.fn() };
      listeners.get(type)?.forEach((listener) => listener(event));
      return event;
    },
  };
}

type FakeImage = { onload: (() => void) | null; src: string };

function setUp({ webgl = true, links = true, devicePixelRatio = 1 } = {}) {
  const context = fakeContext({ links });
  const canvas = fakeCanvas(webgl ? context.gl : null);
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
  return { ...context, painter, canvas, images, host, onReady };
}

function readyPainter(options?: Parameters<typeof setUp>[0]) {
  const all = setUp(options);
  if (!all.painter) throw new Error("the painter was not created");
  all.images[0].onload?.();
  return { ...all, painter: all.painter };
}

function shownScene(width = 1440, height = 900): SceneModel {
  const scene = createSceneModel(width, height);
  scene.presence = 1;
  return scene;
}

afterEach(() => {
  for (const name of ["window", "document", "Image"]) Reflect.deleteProperty(globalThis, name);
});

describe("createPainter", () => {
  it("returns nothing, and leaves the page alone, where WebGL 2 is missing", () => {
    const { painter, canvas, host } = setUp({ webgl: false });
    expect(painter).toBeNull();
    expect(canvas.getContext).toHaveBeenCalledWith("webgl2", expect.anything());
    expect(host.append).not.toHaveBeenCalled();
  });

  it("returns nothing where the shaders cannot be used", () => {
    const { painter, host } = setUp({ links: false });
    expect(painter).toBeNull();
    expect(host.append).not.toHaveBeenCalled();
  });

  it("asks for a frugal context, and for none where the browser would draw in software", () => {
    const { canvas } = setUp();
    expect(canvas.getContext).toHaveBeenCalledWith("webgl2", {
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
      failIfMajorPerformanceCaveat: true,
    });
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

describe("what the painter sets up", () => {
  it("feeds the shader every attribute it declares, at the size it declares", () => {
    const { attributes, named } = setUp();
    const declared = Object.fromEntries(
      [...vertexShader.matchAll(/attribute (float|vec[234]) (\w+);/g)].map(([, type, name]) => [
        name,
        type === "float" ? 1 : Number(type.slice(3)),
      ]),
    );
    const fed = Object.fromEntries(named("vertexAttribPointer").map(([at, size]) => [attributes[at as number], size]));

    expect(declared).toEqual({ aCorner: 2, aCenter: 2, aSize: 1, aTurn: 3, aTint: 3, aGlow: 2 });
    expect(fed).toEqual(declared);
    expect(named("enableVertexAttribArray")).toHaveLength(6);
  });

  it("steps through everything but the corners once for each icon", () => {
    const { attributes, named } = setUp();
    const stepped = named("vertexAttribDivisor").map(([at, step]) => [attributes[at as number], step]);
    expect(Object.fromEntries(stepped)).toEqual({ aCenter: 1, aSize: 1, aTurn: 1, aTint: 1, aGlow: 1 });
  });

  it("keeps the values that change every frame in one interleaved buffer", () => {
    const { attributes, named } = setUp();
    const places = Object.fromEntries(
      named("vertexAttribPointer").map(([at, , , , stride, offset]) => [attributes[at as number], [stride, offset]]),
    );
    const stride = INSTANCE_STRIDE * 4;
    expect(places).toMatchObject({ aCenter: [stride, 0], aSize: [stride, 8], aTurn: [stride, 12], aGlow: [stride, 24] });
    expect(named("bufferData")).toContainEqual(["ARRAY_BUFFER", FLOCK_SIZE.wide * stride, "DYNAMIC_DRAW"]);
  });

  it("gives the icons six quiet tints in turn, as the plain colour values", () => {
    const { named } = setUp();
    const sent = named("bufferData").map(([, data]) => data);
    const tints = sent.find((data): data is Float32Array => data instanceof Float32Array && data.length === FLOCK_SIZE.wide * 3);
    const tintOf = (icon: number) => Array.from(tints ?? []).slice(icon * 3, icon * 3 + 3);

    expect(tintOf(0)[0]).toBeCloseTo(0x14 / 255, 6);
    expect(tintOf(0)[1]).toBeCloseTo(0x1c / 255, 6);
    expect(tintOf(0)[2]).toBeCloseTo(0x26 / 255, 6);
    expect(new Set([0, 1, 2, 3, 4, 5].map((icon) => tintOf(icon).join())).size).toBe(6);
    expect(tintOf(6)).toEqual(tintOf(0));
  });

  it("blends premultiplied colour over an opaque black ground, through the scene's two shaders", () => {
    const { named } = setUp();
    expect(named("shaderSource").map(([, source]) => source)).toEqual([vertexShader, fragmentShader]);
    expect(named("enable")).toEqual([["BLEND"]]);
    expect(named("blendFunc")).toEqual([["ONE", "ONE_MINUS_SRC_ALPHA"]]);
    expect(named("clearColor")).toEqual([[0, 0, 0, 1]]);
  });

  it("sends the logo upright, with the smaller copies that the halo is read from", () => {
    const { calls, named, images } = readyPainter();
    expect(named("pixelStorei")).toContainEqual(["UNPACK_FLIP_Y_WEBGL", true]);
    expect(named("texImage2D")).toEqual([["TEXTURE_2D", 0, "RGBA8", "RGBA", "UNSIGNED_BYTE", images[0]]]);
    expect(named("texParameteri")).toContainEqual(["TEXTURE_2D", "TEXTURE_MIN_FILTER", "LINEAR_MIPMAP_LINEAR"]);
    const order = calls.map(([name]) => name);
    expect(order.indexOf("generateMipmap")).toBeGreaterThan(order.indexOf("texImage2D"));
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

  it("name their precision, without which a fragment shader does not compile", () => {
    expect(fragmentShader.trim()).toMatch(/^precision highp float;/);
  });
});

describe("painter.resize", () => {
  it.each([
    [1, 800, 600],
    [1.5, 1200, 900],
    [3, 1600, 1200],
  ])("draws at a density of %s, and at no more than twice the CSS size", (devicePixelRatio, across, down) => {
    const { painter, canvas, named } = readyPainter({ devicePixelRatio });
    painter.resize(800, 600);
    expect([canvas.width, canvas.height]).toEqual([across, down]);
    expect(named("viewport")).toEqual([[0, 0, across, down]]);
  });

  it("makes one unit of the scene one CSS pixel, whatever the density", () => {
    const { painter, named } = readyPainter({ devicePixelRatio: 2 });
    painter.resize(800, 600);
    painter.draw(shownScene(800, 600));
    expect(named("uniform2f")).toEqual([[{ uniform: "viewport" }, 800, 600]]);
  });
});

describe("painter.draw", () => {
  it("clears once and draws once a frame, with every icon in play", () => {
    const { painter, named } = readyPainter();
    painter.resize(1440, 900);
    painter.draw(shownScene());
    expect(named("clear")).toHaveLength(1);
    expect(named("drawArraysInstanced")).toEqual([["TRIANGLE_STRIP", 0, 4, FLOCK_SIZE.wide]]);
  });

  it("draws only the icons in play on a phone, and clears to the ground once the scene has faded out", () => {
    const { painter, named } = readyPainter();
    painter.resize(390, 844);
    painter.draw(shownScene(390, 844));
    expect(named("drawArraysInstanced")).toEqual([["TRIANGLE_STRIP", 0, 4, FLOCK_SIZE.narrow]]);

    painter.draw(createSceneModel(390, 844));
    expect(named("clear")).toHaveLength(2);
    expect(named("drawArraysInstanced")).toHaveLength(1);
  });

  it("sends the icons' new places to the graphics card on every frame", () => {
    const { painter, named } = readyPainter();
    const scene = shownScene();
    const [icon] = scene.flock.icons;
    painter.resize(1440, 900);
    const from = icon.x;
    painter.draw(scene);
    icon.x += 10;
    painter.draw(scene);

    const sent = named("bufferSubData").map(([, , data]) => (data as Float32Array)[0]);
    expect(sent).toEqual([Math.fround(from), Math.fround(from + 10)]);
  });

  it("follows the window onto a screen of another density, and leaves the canvas alone otherwise", () => {
    const { painter, canvas, named } = readyPainter();
    painter.resize(800, 600);
    painter.draw(shownScene());
    expect(named("viewport")).toHaveLength(1);

    (globalThis as unknown as { window: { devicePixelRatio: number } }).window.devicePixelRatio = 2;
    painter.draw(shownScene());
    expect([canvas.width, canvas.height]).toEqual([1600, 1200]);
    expect(named("viewport")).toHaveLength(2);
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
  it("makes the painter wait, and announces when it can draw again", () => {
    const { painter, canvas, onReady } = readyPainter();
    // A loss that is not cancelled is final.
    expect(canvas.dispatch("webglcontextlost").preventDefault).toHaveBeenCalled();
    expect(painter.ready).toBe(false);

    canvas.dispatch("webglcontextrestored");
    expect(painter.ready).toBe(true);
    expect(onReady).toHaveBeenCalledTimes(2);
  });

  it("is set up again in full, and painted black without waiting for a frame", () => {
    const { painter, canvas, calls } = readyPainter();
    painter.resize(1440, 900);
    canvas.dispatch("webglcontextlost");
    calls.length = 0;
    canvas.dispatch("webglcontextrestored");

    const again = calls.map(([name]) => name);
    for (const step of ["linkProgram", "bufferData", "blendFunc", "texImage2D"]) expect(again).toContain(step);
    expect(calls).toContainEqual(["viewport", 0, 0, 1440, 900]);
    expect(again.indexOf("clear")).toBeGreaterThan(again.indexOf("clearColor"));
  });

  it("does not announce a restored context before the logo has loaded", () => {
    const { painter, canvas, onReady } = setUp();
    canvas.dispatch("webglcontextlost");
    canvas.dispatch("webglcontextrestored");
    expect(painter?.ready).toBe(false);
    expect(onReady).not.toHaveBeenCalled();
  });

  it("gets a logo that arrived in the meantime once it is back", () => {
    const { painter, canvas, images, onReady, named } = setUp();
    canvas.dispatch("webglcontextlost");
    images[0].onload?.();
    expect(named("texImage2D")).toHaveLength(0);
    expect(onReady).not.toHaveBeenCalled();

    canvas.dispatch("webglcontextrestored");
    expect(named("texImage2D")).toHaveLength(1);
    expect(painter?.ready).toBe(true);
    expect(onReady).toHaveBeenCalledTimes(1);
  });
});

describe("painter.dispose", () => {
  it("gives the context back and takes its canvas away", () => {
    const { painter, canvas, loseContext } = readyPainter();
    painter.dispose();
    expect(loseContext).toHaveBeenCalledTimes(1);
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
    const { painter, canvas, loseContext } = readyPainter();
    canvas.dispatch("webglcontextlost");
    painter.dispose();
    expect(loseContext).not.toHaveBeenCalled();
    expect(canvas.remove).toHaveBeenCalledTimes(1);
  });
});

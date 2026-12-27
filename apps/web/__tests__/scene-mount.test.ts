import { mountScene } from "../src/components/background-scene/mount";
import { startScene } from "../src/components/background-scene/scene";

// The scene itself needs a browser. These tests are about when it is loaded, started and stopped.
jest.mock("../src/components/background-scene/scene", () => ({ startScene: jest.fn() }));

const startSceneMock = jest.mocked(startScene);
const host = {} as HTMLElement;

/** A window that reports a forced-colours theme and says it is idle only when told to. */
function fakeWindow({ forcedColors = false } = {}) {
  const waiting = new Map<number, () => void>();
  let handles = 0;
  const theme = Object.assign(new EventTarget(), { matches: forcedColors });
  const window = {
    matchMedia: jest.fn(() => theme),
    requestIdleCallback: jest.fn((task: () => void) => {
      waiting.set(++handles, task);
      return handles;
    }),
    cancelIdleCallback: jest.fn((handle: number) => waiting.delete(handle)),
  };
  Object.assign(globalThis, { window });

  return {
    window,
    /** Lets everything that waited for an idle browser run, and the scene's code arrive. */
    async idle() {
      const tasks = [...waiting.values()];
      waiting.clear();
      tasks.forEach((task) => task());
      await new Promise((resolve) => setImmediate(resolve));
    },
    setForcedColors(active: boolean) {
      theme.matches = active;
      theme.dispatchEvent(new Event("change"));
    },
  };
}

function runningScene() {
  const scene = { dispose: jest.fn() };
  startSceneMock.mockReturnValue(scene);
  return scene;
}

afterEach(() => {
  jest.restoreAllMocks();
  startSceneMock.mockReset();
  Reflect.deleteProperty(globalThis, "window");
});

describe("mountScene", () => {
  it("loads and starts nothing until the browser is idle", async () => {
    const page = fakeWindow();
    runningScene();
    mountScene(host);

    expect(page.window.requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), { timeout: 2000 });
    expect(startScene).not.toHaveBeenCalled();

    await page.idle();
    expect(startScene).toHaveBeenCalledTimes(1);
    expect(startScene).toHaveBeenCalledWith(host);
  });

  it("stops the scene when it is unmounted", async () => {
    const page = fakeWindow();
    const scene = runningScene();
    const unmount = mountScene(host);
    await page.idle();

    unmount();
    expect(scene.dispose).toHaveBeenCalledTimes(1);
  });

  it("leaves one scene running after mounting, unmounting and mounting again", async () => {
    const page = fakeWindow();
    const scene = runningScene();

    mountScene(host)();
    const unmount = mountScene(host);
    await page.idle();

    expect(startScene).toHaveBeenCalledTimes(1);
    expect(scene.dispose).not.toHaveBeenCalled();

    unmount();
    expect(scene.dispose).toHaveBeenCalledTimes(1);
  });

  it("starts nothing when it is unmounted while the scene is still loading", async () => {
    const page = fakeWindow();
    runningScene();
    const unmount = mountScene(host);

    const loaded = page.idle();
    unmount();
    await loaded;

    expect(startScene).not.toHaveBeenCalled();
  });

  it("copes with a browser that cannot draw the scene", async () => {
    const page = fakeWindow();
    startSceneMock.mockReturnValue(null);
    const unmount = mountScene(host);
    await page.idle();

    expect(unmount).not.toThrow();
  });

  it("stays off under a forced-colours theme, and follows the theme as it changes", async () => {
    const page = fakeWindow({ forcedColors: true });
    const scene = runningScene();
    const unmount = mountScene(host);

    expect(page.window.matchMedia).toHaveBeenCalledWith("(forced-colors: active)");
    await page.idle();
    expect(startScene).not.toHaveBeenCalled();

    page.setForcedColors(false);
    await page.idle();
    expect(startScene).toHaveBeenCalledTimes(1);

    page.setForcedColors(true);
    expect(scene.dispose).toHaveBeenCalledTimes(1);

    unmount();
    page.setForcedColors(false);
    await page.idle();
    expect(startScene).toHaveBeenCalledTimes(1);
  });

  it("tells a developer, and nobody else, when the scene fails to start", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const failure = new Error("The scene could not be set up.");
    startSceneMock.mockImplementation(() => {
      throw failure;
    });

    const page = fakeWindow();
    mountScene(host);
    await page.idle();
    expect(warn).toHaveBeenCalledWith("The background scene did not start.", failure);

    warn.mockClear();
    jest.replaceProperty(process.env, "NODE_ENV", "production");
    mountScene(host);
    await page.idle();
    expect(warn).not.toHaveBeenCalled();
  });
});

import { whenIdle } from "../src/components/background-scene/when-idle";

type IdleHost = NonNullable<Parameters<typeof whenIdle>[2]>;

/** A stand-in for the window that records what was scheduled instead of running it. */
function fakeHost({ idleCallbacks }: { idleCallbacks: boolean }) {
  const host = {
    setTimeout: jest.fn(() => 7),
    clearTimeout: jest.fn(),
    requestIdleCallback: idleCallbacks ? jest.fn(() => 3) : undefined,
    cancelIdleCallback: idleCallbacks ? jest.fn() : undefined,
  };
  return { host, asWindow: host as unknown as IdleHost };
}

describe("whenIdle", () => {
  it("waits for an idle moment, with a deadline", () => {
    const { host, asWindow } = fakeHost({ idleCallbacks: true });
    const task = jest.fn();

    whenIdle(task, 2000, asWindow);

    expect(host.requestIdleCallback).toHaveBeenCalledWith(task, { timeout: 2000 });
    expect(host.setTimeout).not.toHaveBeenCalled();
    expect(task).not.toHaveBeenCalled();
  });

  it("cancels an idle task that has not run", () => {
    const { host, asWindow } = fakeHost({ idleCallbacks: true });

    const cancel = whenIdle(jest.fn(), 2000, asWindow);
    expect(host.cancelIdleCallback).not.toHaveBeenCalled();
    cancel();

    expect(host.cancelIdleCallback).toHaveBeenCalledWith(3);
    expect(host.clearTimeout).not.toHaveBeenCalled();
  });

  it("falls back to a short timer where the browser has no idle callbacks", () => {
    const { host, asWindow } = fakeHost({ idleCallbacks: false });
    const task = jest.fn();

    const cancel = whenIdle(task, 2000, asWindow);

    expect(host.setTimeout).toHaveBeenCalledTimes(1);
    const [scheduled, delay] = host.setTimeout.mock.calls[0] as unknown as [() => void, number];
    expect(scheduled).toBe(task);
    expect(delay).toBeGreaterThan(0);
    expect(delay).toBeLessThan(2000);

    cancel();
    expect(host.clearTimeout).toHaveBeenCalledWith(7);
  });
});

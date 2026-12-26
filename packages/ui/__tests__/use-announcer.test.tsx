import { act, renderHook } from "@testing-library/react";
import { useAnnouncer, spokenTime } from "../src/hooks/use-announcer";

describe("useAnnouncer", () => {
  it("starts silent", () => {
    const { result } = renderHook(() => useAnnouncer());
    expect(result.current.message).toBe("");
  });

  it("exposes the latest message", () => {
    const { result } = renderHook(() => useAnnouncer());
    act(() => result.current.announce("Paused"));
    expect(result.current.message).toBe("Paused");
    act(() => result.current.announce("Playing"));
    expect(result.current.message).toBe("Playing");
  });

  it("changes the string when the same message repeats, so it is spoken again", () => {
    const { result } = renderHook(() => useAnnouncer());
    act(() => result.current.announce("Volume 100%"));
    const first = result.current.message;
    act(() => result.current.announce("Volume 100%"));
    const second = result.current.message;
    expect(second).not.toBe(first);
    expect(second.trim()).toBe("Volume 100%");
    act(() => result.current.announce("Volume 100%"));
    expect(result.current.message).toBe(first);
  });

  it("keeps a stable announce callback", () => {
    const { result, rerender } = renderHook(() => useAnnouncer());
    const first = result.current.announce;
    rerender();
    expect(result.current.announce).toBe(first);
  });
});

describe("spokenTime", () => {
  it.each([
    [0, "0:00"],
    [5.9, "0:05"],
    [65, "1:05"],
    [3725, "1:02:05"],
    [NaN, "0:00"],
    [-3, "0:00"],
    [Infinity, "0:00"],
  ])("formats %p as %s", (seconds, expected) => {
    expect(spokenTime(seconds)).toBe(expected);
  });
});

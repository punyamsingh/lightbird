import { renderHook, act } from "@testing-library/react";
import { useFullscreen, type FullscreenRequest } from "../../src/react/use-fullscreen";

describe("useFullscreen", () => {
  const originalFullscreenElement = Object.getOwnPropertyDescriptor(
    document,
    "fullscreenElement"
  );

  beforeEach(() => {
    Object.defineProperty(document, "fullscreenElement", {
      value: null,
      writable: true,
      configurable: true,
    });
    document.exitFullscreen = jest.fn().mockResolvedValue(undefined);
  });

  afterEach(() => {
    if (originalFullscreenElement) {
      Object.defineProperty(document, "fullscreenElement", originalFullscreenElement);
    }
    jest.restoreAllMocks();
  });

  it("starts with isFullscreen false", () => {
    const ref = { current: document.createElement("div") };
    const { result } = renderHook(() => useFullscreen(ref));
    expect(result.current.isFullscreen).toBe(false);
  });

  it("toggle calls requestFullscreen when not in fullscreen", () => {
    const div = document.createElement("div");
    div.requestFullscreen = jest.fn().mockResolvedValue(undefined);
    const ref = { current: div };
    const { result } = renderHook(() => useFullscreen(ref));

    act(() => result.current.toggle());
    expect(div.requestFullscreen).toHaveBeenCalled();
  });

  it("toggle calls exitFullscreen when already in fullscreen", () => {
    const div = document.createElement("div");
    Object.defineProperty(document, "fullscreenElement", {
      value: div,
      writable: true,
      configurable: true,
    });
    const ref = { current: div };
    const { result } = renderHook(() => useFullscreen(ref));

    act(() => result.current.toggle());
    expect(document.exitFullscreen).toHaveBeenCalled();
  });

  it("isFullscreen updates on fullscreenchange event", () => {
    const ref = { current: document.createElement("div") };
    const { result } = renderHook(() => useFullscreen(ref));

    act(() => {
      Object.defineProperty(document, "fullscreenElement", {
        value: ref.current,
        writable: true,
        configurable: true,
      });
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    expect(result.current.isFullscreen).toBe(true);

    act(() => {
      Object.defineProperty(document, "fullscreenElement", {
        value: null,
        writable: true,
        configurable: true,
      });
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    expect(result.current.isFullscreen).toBe(false);
  });

  it("does nothing when ref is null", () => {
    const ref = { current: null };
    const { result } = renderHook(() => useFullscreen(ref));
    // Should not throw
    act(() => result.current.toggle());
  });
  it("falls back to native video fullscreen on Safari and tracks native events", () => {
    const div = document.createElement("div");
    const video = document.createElement("video") as HTMLVideoElement & { webkitEnterFullscreen: jest.Mock; webkitDisplayingFullscreen: boolean; webkitExitFullscreen: jest.Mock };
    video.webkitEnterFullscreen = jest.fn();
    video.webkitExitFullscreen = jest.fn();
    div.append(video);
    const { result } = renderHook(() => useFullscreen({ current: div }));
    expect(result.current.isSupported).toBe(true);
    act(() => result.current.toggle());
    expect(video.webkitEnterFullscreen).toHaveBeenCalled();
    act(() => { video.webkitDisplayingFullscreen = true; video.dispatchEvent(new Event("webkitbeginfullscreen")); });
    expect(result.current.isFullscreen).toBe(true);
    act(() => result.current.toggle());
    expect(video.webkitExitFullscreen).toHaveBeenCalled();
    act(() => { video.webkitDisplayingFullscreen = false; video.dispatchEvent(new Event("webkitendfullscreen")); });
    expect(result.current.isFullscreen).toBe(false);
  });
  it("does not throw when neither fullscreen API exists", () => {
    const { result } = renderHook(() => useFullscreen({ current: document.createElement("div") }));
    expect(result.current.isSupported).toBe(false);
    expect(() => act(() => result.current.toggle())).not.toThrow();
  });

  it("does not treat another player's fullscreen as its own or exit it", () => {
    const other = document.createElement("div");
    Object.defineProperty(document, "fullscreenElement", { value: other, configurable: true });
    const div = document.createElement("div");
    div.requestFullscreen = jest.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useFullscreen({ current: div }));
    expect(result.current.isFullscreen).toBe(false);
    act(() => result.current.toggle());
    expect(document.exitFullscreen).not.toHaveBeenCalled();
    expect(div.requestFullscreen).toHaveBeenCalledTimes(1);
  });
  it("tries native video fullscreen when the standard request rejects", async () => {
    const div = document.createElement("div");
    div.requestFullscreen = jest.fn().mockRejectedValue(new Error("unsupported container"));
    const video = document.createElement("video");
    const nativeFullscreen = jest.fn();
    Object.assign(video, { webkitEnterFullscreen: nativeFullscreen });
    div.append(video);
    const { result } = renderHook(() => useFullscreen({ current: div }));
    await act(async () => { result.current.toggle(); });
    expect(nativeFullscreen).toHaveBeenCalledTimes(1);
  });

  it("lets the page take a request over, and follows what it sets", () => {
    const div = document.createElement("div");
    div.requestFullscreen = jest.fn().mockResolvedValue(undefined);
    const ref = { current: div };
    const onRequest = jest.fn((request: FullscreenRequest) => request.preventDefault());
    const { result, rerender } = renderHook(({ fullscreen }) => useFullscreen(ref, { onRequest, fullscreen }), { initialProps: { fullscreen: false } });
    act(() => result.current.toggle());
    expect(onRequest).toHaveBeenLastCalledWith(expect.objectContaining({ fullscreen: true }));
    expect(div.requestFullscreen).not.toHaveBeenCalled();
    expect(result.current.isFullscreen).toBe(false);

    rerender({ fullscreen: true });
    expect(result.current.isFullscreen).toBe(true);
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })); });
    expect(onRequest).toHaveBeenLastCalledWith(expect.objectContaining({ fullscreen: false }));
    rerender({ fullscreen: false });
    expect(result.current.isFullscreen).toBe(false);
  });

  it("finds a container that mounts later, and one that takes its place", () => {
    const make = () => Object.assign(document.createElement("div"), { requestFullscreen: jest.fn().mockResolvedValue(undefined) });
    const [first, second] = [make(), make()];
    const ref: { current: HTMLDivElement | null } = { current: null };
    const { result, rerender } = renderHook(() => useFullscreen(ref, { fullscreen: true }));
    expect(result.current.isFullscreen).toBe(false);
    ref.current = first;
    rerender();
    expect([result.current.isSupported, result.current.isFullscreen]).toEqual([true, true]);
    ref.current = null;
    rerender();
    expect([result.current.isSupported, result.current.isFullscreen]).toEqual([false, false]);

    const later = renderHook(() => useFullscreen(ref));
    ref.current = second;
    act(() => later.result.current.toggle());
    expect(second.requestFullscreen).toHaveBeenCalledTimes(1);
  });

  it("uses the browser when the page only listens", () => {
    const div = document.createElement("div");
    div.requestFullscreen = jest.fn().mockResolvedValue(undefined);
    const onRequest = jest.fn();
    const { result } = renderHook(() => useFullscreen({ current: div }, { onRequest }));
    act(() => result.current.toggle());
    expect(onRequest).toHaveBeenCalledTimes(1);
    expect(div.requestFullscreen).toHaveBeenCalledTimes(1);
  });

  it("offers the button for a fullscreen of the page where the browser has none", () => {
    const { result } = renderHook(() => useFullscreen({ current: document.createElement("div") }, { onRequest: () => {} }));
    expect(result.current.isSupported).toBe(true);
  });
});

import { renderHook, act } from "@testing-library/react";

jest.mock("../../src/utils/video-thumbnail", () => ({
  captureFrameAt: jest.fn(),
}));

import { useSeekPreview } from "../../src/react/use-seek-preview";
import { PREVIEW, type PreviewableVideo } from "../../src/utils/preview-source";
import { captureFrameAt } from "../../src/utils/video-thumbnail";

const mockCapture = captureFrameAt as jest.MockedFunction<typeof captureFrameAt>;

function makeMainVideo(duration: number = 120, src = "blob:main"): HTMLVideoElement {
  const el = document.createElement("video");
  Object.defineProperty(el, "duration", { value: duration, writable: true, configurable: true });
  Object.defineProperty(el, "currentSrc", { value: src, writable: true, configurable: true });
  return el;
}

// Lets pending debounce timers + the mocked capture promise settle.
const flush = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("useSeekPreview", () => {
  it("asks for the picture when the address of the video only works for the video", async () => {
    const main = makeMainVideo(120) as PreviewableVideo;
    const attach = jest.fn();
    main[PREVIEW] = attach;
    const { result } = renderHook(() => useSeekPreview({ current: main }, { debounceMs: 0 }));
    act(() => result.current.requestPreview(30));
    await act(async () => { await flush(); });
    const [offscreen] = mockCapture.mock.calls[0];
    expect(attach).toHaveBeenCalledWith(offscreen);
    expect(offscreen.hasAttribute("src")).toBe(false);
  });

  beforeEach(() => {
    mockCapture.mockReset();
    mockCapture.mockResolvedValue("data:image/jpeg;base64,FRAME");
  });

  it("reports the hovered time immediately on requestPreview", () => {
    const ref = { current: makeMainVideo(120) };
    const { result } = renderHook(() => useSeekPreview(ref, { debounceMs: 0 }));

    act(() => result.current.requestPreview(42));
    expect(result.current.time).toBe(42);
  });

  it("clamps the hovered time to the video duration", () => {
    const ref = { current: makeMainVideo(60) };
    const { result } = renderHook(() => useSeekPreview(ref, { debounceMs: 0 }));

    act(() => result.current.requestPreview(9999));
    expect(result.current.time).toBe(60);

    act(() => result.current.requestPreview(-10));
    expect(result.current.time).toBe(0);
  });

  it("captures and exposes a thumbnail after the debounce window", async () => {
    const ref = { current: makeMainVideo(120) };
    const { result } = renderHook(() => useSeekPreview(ref, { debounceMs: 0 }));

    act(() => result.current.requestPreview(30));
    await act(async () => {
      await flush();
    });

    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(result.current.thumbnail).toBe("data:image/jpeg;base64,FRAME");
  });

  it.each([
    ["use-credentials", "use-credentials"],
    ["anonymous", "anonymous"],
    [null, "anonymous"],
  ])("loads the preview with the access of a video whose crossorigin is %s", async (main, expected) => {
    const ref = { current: makeMainVideo(120) };
    if (main) ref.current.setAttribute("crossorigin", main);
    const { result } = renderHook(() => useSeekPreview(ref, { debounceMs: 0 }));

    act(() => result.current.requestPreview(30));
    await act(async () => { await flush(); });

    expect(mockCapture.mock.calls[0][0]).toHaveAttribute("crossorigin", expected);
  });

  it("reuses a cached thumbnail for the same whole-second bucket", async () => {
    const ref = { current: makeMainVideo(120) };
    const { result } = renderHook(() => useSeekPreview(ref, { debounceMs: 0 }));

    act(() => result.current.requestPreview(30.2));
    await act(async () => {
      await flush();
    });
    expect(mockCapture).toHaveBeenCalledTimes(1);

    // Same rounded bucket (30) — should hit the cache, not re-capture.
    act(() => result.current.requestPreview(30.4));
    await act(async () => {
      await flush();
    });
    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(result.current.thumbnail).toBe("data:image/jpeg;base64,FRAME");
  });

  it("takes new frames when the same video is opened with other access", async () => {
    const main = makeMainVideo(120);
    const ref = { current: main };
    const { result } = renderHook(() => useSeekPreview(ref, { debounceMs: 0 }));
    act(() => result.current.requestPreview(30));
    await act(async () => { await flush(); });

    main.crossOrigin = "use-credentials";
    act(() => result.current.requestPreview(30));
    await act(async () => { await flush(); });

    expect(mockCapture).toHaveBeenCalledTimes(2);
    expect(mockCapture.mock.calls[1][0].crossOrigin).toBe("use-credentials");
  });

  it("clearPreview resets the thumbnail and time", async () => {
    const ref = { current: makeMainVideo(120) };
    const { result } = renderHook(() => useSeekPreview(ref, { debounceMs: 0 }));

    act(() => result.current.requestPreview(30));
    await act(async () => {
      await flush();
    });
    expect(result.current.thumbnail).not.toBeNull();

    act(() => result.current.clearPreview());
    expect(result.current.thumbnail).toBeNull();
    expect(result.current.time).toBeNull();
  });

  it("does nothing and does not throw when the video ref is empty", () => {
    const ref = { current: null };
    const { result } = renderHook(() => useSeekPreview(ref, { debounceMs: 0 }));

    expect(() => act(() => result.current.requestPreview(10))).not.toThrow();
    expect(result.current.time).toBeNull();
  });

  it("still reports the hovered time when the duration is unknown", () => {
    const el = document.createElement("video");
    Object.defineProperty(el, "duration", { value: NaN, configurable: true });
    Object.defineProperty(el, "currentSrc", { value: "blob:x", configurable: true });
    const ref = { current: el };
    const { result } = renderHook(() => useSeekPreview(ref, { debounceMs: 0 }));

    act(() => result.current.requestPreview(15));
    expect(result.current.time).toBe(15);
    expect(result.current.thumbnail).toBeNull();
  });
});

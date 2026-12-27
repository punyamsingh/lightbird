import { renderHook, act } from "@testing-library/react";
import { useProgressPersistence } from "../../src/react/use-progress-persistence";

describe("useProgressPersistence", () => {
  beforeEach(() => {
    localStorage.clear();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("restores saved position when video name is provided", () => {
    const el = document.createElement("video");
    Object.defineProperty(el, "currentTime", { value: 0, writable: true });
    localStorage.setItem("lightbirdplayer-movie.mp4", "42.5");
    const ref = { current: el };
    renderHook(() => useProgressPersistence(ref, "movie.mp4"));
    expect(el.currentTime).toBe(42.5);
  });

  it("does not restore if no saved position", () => {
    const el = document.createElement("video");
    Object.defineProperty(el, "currentTime", { value: 0, writable: true });
    const ref = { current: el };
    renderHook(() => useProgressPersistence(ref, "other.mp4"));
    expect(el.currentTime).toBe(0);
  });

  it("does not restore when video name is null", () => {
    const el = document.createElement("video");
    Object.defineProperty(el, "currentTime", { value: 0, writable: true });
    localStorage.setItem("lightbirdplayer-null", "10");
    const ref = { current: el };
    renderHook(() => useProgressPersistence(ref, null));
    expect(el.currentTime).toBe(0);
  });

  it("saves position to localStorage after debounce fires", () => {
    const el = document.createElement("video");
    Object.defineProperty(el, "currentTime", { value: 60, writable: true });
    const ref = { current: el };
    renderHook(() => useProgressPersistence(ref, "movie.mp4"));

    act(() => { el.dispatchEvent(new Event("timeupdate")); });

    // Not saved yet before debounce fires
    expect(localStorage.getItem("lightbirdplayer-movie.mp4")).toBeNull();

    act(() => { jest.advanceTimersByTime(5000); });

    expect(localStorage.getItem("lightbirdplayer-movie.mp4")).toBe("60");
  });

  it("flushes pending position to localStorage on cleanup (unmount/video switch)", () => {
    const el = document.createElement("video");
    Object.defineProperty(el, "currentTime", { value: 75, writable: true });
    const ref = { current: el };
    const { unmount } = renderHook(() => useProgressPersistence(ref, "movie.mp4"));

    act(() => { el.dispatchEvent(new Event("timeupdate")); });

    // Still within debounce window — not saved yet
    act(() => { jest.advanceTimersByTime(1000); });
    expect(localStorage.getItem("lightbirdplayer-movie.mp4")).toBeNull();

    // Unmount flushes immediately
    unmount();
    expect(localStorage.getItem("lightbirdplayer-movie.mp4")).toBe("75");
  });

  it("debounces — only saves once after multiple timeupdate events", () => {
    const el = document.createElement("video");
    Object.defineProperty(el, "currentTime", { value: 0, writable: true });
    const ref = { current: el };
    renderHook(() => useProgressPersistence(ref, "movie.mp4"));

    act(() => {
      for (let i = 0; i < 5; i++) {
        el.currentTime = i * 10;
        el.dispatchEvent(new Event("timeupdate"));
        jest.advanceTimersByTime(1000);
      }
    });

    // Advance past the debounce window
    act(() => jest.advanceTimersByTime(5000));

    // Should be saved with the last currentTime value
    const saved = localStorage.getItem("lightbirdplayer-movie.mp4");
    expect(saved).toBe("40");
  });

  describe("when the video is replaced", () => {
    function renderWithVideo(name: string) {
      const el = document.createElement("video");
      Object.defineProperty(el, "currentTime", { value: 0, writable: true });
      const ref = { current: el };
      const hook = renderHook(
        ({ videoName }: { videoName: string | null }) => useProgressPersistence(ref, videoName),
        { initialProps: { videoName: name } }
      );
      const reportTime = (time: number) => {
        el.currentTime = time;
        act(() => { el.dispatchEvent(new Event("timeupdate")); });
      };
      // A player puts the next source on the element, which resets its
      // position, before the hook is told the name of the next video.
      const switchTo = (videoName: string) => {
        el.currentTime = 0;
        hook.rerender({ videoName });
      };
      return { el, reportTime, switchTo, ...hook };
    }

    it("saves the position of the video being left while it was playing", () => {
      const { reportTime, switchTo } = renderWithVideo("first.mp4");
      reportTime(12);

      switchTo("second.mp4");

      expect(localStorage.getItem("lightbirdplayer-first.mp4")).toBe("12");
    });

    it("keeps the saved position when the video is left long after it was paused", () => {
      const { reportTime, switchTo } = renderWithVideo("first.mp4");
      reportTime(12);
      act(() => { jest.advanceTimersByTime(60_000); });
      expect(localStorage.getItem("lightbirdplayer-first.mp4")).toBe("12");

      switchTo("second.mp4");

      expect(localStorage.getItem("lightbirdplayer-first.mp4")).toBe("12");
    });

    it("leaves a saved position alone when the video never reported one", () => {
      localStorage.setItem("lightbirdplayer-first.mp4", "42.5");
      const { switchTo } = renderWithVideo("first.mp4");

      switchTo("second.mp4");

      expect(localStorage.getItem("lightbirdplayer-first.mp4")).toBe("42.5");
    });
  });

  describe("when the video plays to its end", () => {
    function playToEnd(name: string) {
      const el = document.createElement("video");
      Object.defineProperty(el, "currentTime", { value: 30, writable: true });
      const ref = { current: el };
      const hook = renderHook(
        ({ videoName }: { videoName: string | null }) => useProgressPersistence(ref, videoName),
        { initialProps: { videoName: name } }
      );
      act(() => {
        el.dispatchEvent(new Event("timeupdate"));
        el.dispatchEvent(new Event("ended"));
      });
      return { el, ...hook };
    }

    // Saved at its end, it would open at the end and be skipped at once.
    it("saves the beginning when the next video takes its place", () => {
      const { rerender } = playToEnd("first.mp4");

      // The element still reports the end when the hook hears about the change.
      rerender({ videoName: "second.mp4" });

      expect(localStorage.getItem("lightbirdplayer-first.mp4")).toBe("0");
    });

    it("saves the beginning when it stays open", () => {
      playToEnd("first.mp4");

      act(() => { jest.advanceTimersByTime(5000); });

      expect(localStorage.getItem("lightbirdplayer-first.mp4")).toBe("0");
    });

    it("saves a position reported after the end", () => {
      const { el, unmount } = playToEnd("first.mp4");
      el.currentTime = 10;
      act(() => { el.dispatchEvent(new Event("timeupdate")); });

      unmount();

      expect(localStorage.getItem("lightbirdplayer-first.mp4")).toBe("10");
    });
  });
});

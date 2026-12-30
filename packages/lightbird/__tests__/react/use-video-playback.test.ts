import { renderHook, act } from "@testing-library/react";
import { useVideoPlayback } from "../../src/react/use-video-playback";

function makeVideoEl() {
  const el = document.createElement("video");
  let playing = false;
  el.play = jest.fn().mockImplementation(async () => { playing = true; });
  el.pause = jest.fn().mockImplementation(() => { playing = false; });
  Object.defineProperty(el, "duration", { value: 120, writable: true });
  Object.defineProperty(el, "currentTime", { value: 0, writable: true });
  Object.defineProperty(el, "volume", { value: 1, writable: true });
  Object.defineProperty(el, "muted", { value: false, writable: true });
  Object.defineProperty(el, "paused", { get: () => !playing, configurable: true });
  return el;
}

function makeRef(el: HTMLVideoElement) {
  return { current: el };
}

describe("useVideoPlayback", () => {
  it("syncs initial state from the video element on mount", () => {
    const ref = makeRef(makeVideoEl());
    const { result } = renderHook(() => useVideoPlayback(ref));
    // Hook reads live element state on mount — duration is 120 per the mock
    expect(result.current.isPlaying).toBe(false);
    expect(result.current.progress).toBe(0);
    expect(result.current.duration).toBe(120);
    expect(result.current.volume).toBe(1);
    expect(result.current.isMuted).toBe(false);
    expect(result.current.playbackRate).toBe(1);
    expect(result.current.loop).toBe(false);
  });

  it("toggleLoop flips loop state", () => {
    const ref = makeRef(makeVideoEl());
    const { result } = renderHook(() => useVideoPlayback(ref));
    act(() => result.current.toggleLoop());
    expect(result.current.loop).toBe(true);
    act(() => result.current.toggleLoop());
    expect(result.current.loop).toBe(false);
  });

  it("setPlaybackRate updates state and video element", () => {
    const el = makeVideoEl();
    Object.defineProperty(el, "playbackRate", { value: 1, writable: true });
    const ref = makeRef(el);
    const { result } = renderHook(() => useVideoPlayback(ref));
    act(() => result.current.setPlaybackRate(2));
    expect(result.current.playbackRate).toBe(2);
    expect(el.playbackRate).toBe(2);
  });

  it("setPlaybackRate keeps the speed for the next source", () => {
    const el = makeVideoEl();
    // A media element that follows the HTML load algorithm: each source that
    // loads starts at the default playback rate.
    let rate = 1;
    let defaultRate = 1;
    Object.defineProperty(el, "playbackRate", { get: () => rate, set: (r: number) => { rate = r; } });
    Object.defineProperty(el, "defaultPlaybackRate", {
      get: () => defaultRate,
      set: (r: number) => { defaultRate = r; },
    });
    const loadNextSource = () => { rate = defaultRate; };

    const ref = makeRef(el);
    const { result } = renderHook(() => useVideoPlayback(ref));
    act(() => result.current.setPlaybackRate(2));
    loadNextSource();

    expect(el.playbackRate).toBe(2);
    expect(result.current.playbackRate).toBe(2);
  });

  it("seek clamps to valid range", () => {
    const el = makeVideoEl();
    const ref = makeRef(el);
    const { result } = renderHook(() => useVideoPlayback(ref));
    act(() => result.current.seek(-10));
    expect(el.currentTime).toBe(0);
    act(() => result.current.seek(9999));
    expect(el.currentTime).toBe(120);
  });

  it("updates isPlaying on play/pause events", () => {
    const el = makeVideoEl();
    const ref = makeRef(el);
    const { result } = renderHook(() => useVideoPlayback(ref));

    act(() => el.dispatchEvent(new Event("play")));
    expect(result.current.isPlaying).toBe(true);

    act(() => el.dispatchEvent(new Event("pause")));
    expect(result.current.isPlaying).toBe(false);
  });

  // Replacing or removing the source pauses the element and resets its
  // position, and the browser reports that with "emptied" alone.
  describe("when the source is replaced", () => {
    it("stops reporting playback when the element was paused without a pause event", async () => {
      const el = makeVideoEl();
      const ref = makeRef(el);
      const { result } = renderHook(() => useVideoPlayback(ref));
      await el.play();
      act(() => el.dispatchEvent(new Event("play")));
      expect(result.current.isPlaying).toBe(true);

      el.pause();
      act(() => el.dispatchEvent(new Event("emptied")));

      expect(result.current.isPlaying).toBe(false);
    });

    it("resets progress to the position of the element", () => {
      const el = makeVideoEl();
      const ref = makeRef(el);
      const { result } = renderHook(() => useVideoPlayback(ref));
      el.currentTime = 45;
      act(() => el.dispatchEvent(new Event("timeupdate")));
      expect(result.current.progress).toBe(45);

      el.currentTime = 0;
      act(() => el.dispatchEvent(new Event("emptied")));

      expect(result.current.progress).toBe(0);
    });

    it("keeps reporting playback when the new source is already playing", async () => {
      const el = makeVideoEl();
      const ref = makeRef(el);
      const { result } = renderHook(() => useVideoPlayback(ref));
      act(() => el.dispatchEvent(new Event("play")));
      act(() => el.dispatchEvent(new Event("pause")));
      expect(result.current.isPlaying).toBe(false);

      // play() was called on the new source before "emptied" arrived.
      await el.play();
      act(() => el.dispatchEvent(new Event("emptied")));

      expect(result.current.isPlaying).toBe(true);
    });
  });

  it.each(["loadedmetadata", "durationchange"])("updates duration on %s", (event) => {
    const el = makeVideoEl();
    const ref = makeRef(el);
    const { result } = renderHook(() => useVideoPlayback(ref));

    Object.defineProperty(el, "duration", { value: 300, writable: true });
    act(() => el.dispatchEvent(new Event(event)));
    expect(result.current.duration).toBe(300);
  });

  it("updates progress on timeupdate event", () => {
    const el = makeVideoEl();
    const ref = makeRef(el);
    const { result } = renderHook(() => useVideoPlayback(ref));

    el.currentTime = 45;
    act(() => el.dispatchEvent(new Event("timeupdate")));
    expect(result.current.progress).toBe(45);
  });

  it("setVolume updates video element", () => {
    const el = makeVideoEl();
    const ref = makeRef(el);
    const { result } = renderHook(() => useVideoPlayback(ref));
    act(() => result.current.setVolume(0.5));
    expect(el.volume).toBe(0.5);
  });

  it("toggleMute toggles muted state on video element", () => {
    const el = makeVideoEl();
    el.muted = false;
    const ref = makeRef(el);
    const { result } = renderHook(() => useVideoPlayback(ref));
    act(() => result.current.toggleMute());
    expect(el.muted).toBe(true);
    act(() => result.current.toggleMute());
    expect(el.muted).toBe(false);
  });
});

import { readFileSync } from "fs";
import { join } from "path";
import { renderHook, act } from "@testing-library/react";
import { MKVPlayer } from "../../src/players/mkv-player";
import { useChapters } from "../../src/react/use-chapters";
import type { Chapter } from "../../src/types";
import type { VideoPlayer } from "../../src/video-processor";

const mockChapters: Chapter[] = [
  { index: 0, title: "Introduction", startTime: 0, endTime: 142.5 },
  { index: 1, title: "Act 1", startTime: 142.5, endTime: 300 },
  { index: 2, title: "Credits", startTime: 300, endTime: 600 },
];

function makeVideoRef(initialTime = 0) {
  const el = document.createElement("video");
  Object.defineProperty(el, "currentTime", { value: initialTime, writable: true });
  return { current: el };
}

function makePlayerRef(chapters: Chapter[]): { current: VideoPlayer | null } {
  return {
    current: {
      initialize: jest.fn(),
      getAudioTracks: jest.fn().mockReturnValue([]),
      getSubtitles: jest.fn().mockReturnValue([]),
      getChapters: jest.fn().mockReturnValue(chapters),
      switchAudioTrack: jest.fn(),
      switchSubtitle: jest.fn(),
      destroy: jest.fn(),
    },
  };
}

function makeEmptyPlayerRef(): { current: VideoPlayer | null } {
  return {
    current: {
      initialize: jest.fn(),
      getAudioTracks: jest.fn().mockReturnValue([]),
      getSubtitles: jest.fn().mockReturnValue([]),
      // getChapters is intentionally absent to test the optional case
      switchAudioTrack: jest.fn(),
      switchSubtitle: jest.fn(),
      destroy: jest.fn(),
    },
  };
}

describe("useChapters", () => {
  it("returns empty chapters when player has no getChapters method", () => {
    const videoRef = makeVideoRef();
    const playerRef = makeEmptyPlayerRef();
    const { result } = renderHook(() => useChapters(videoRef, playerRef));
    expect(result.current.chapters).toEqual([]);
  });

  it("returns empty chapters when playerRef.current is null", () => {
    const videoRef = makeVideoRef();
    const playerRef: { current: VideoPlayer | null } = { current: null };
    const { result } = renderHook(() => useChapters(videoRef, playerRef));
    expect(result.current.chapters).toEqual([]);
  });

  it("populates chapters from playerRef on mount", () => {
    const videoRef = makeVideoRef();
    const playerRef = makePlayerRef(mockChapters);
    const { result } = renderHook(() => useChapters(videoRef, playerRef));
    expect(result.current.chapters).toEqual(mockChapters);
  });

  it("currentChapter is null initially before timeupdate fires", () => {
    const videoRef = makeVideoRef();
    const playerRef = makePlayerRef(mockChapters);
    const { result } = renderHook(() => useChapters(videoRef, playerRef));
    expect(result.current.currentChapter).toBeNull();
  });

  it("currentChapter updates when timeupdate fires at t=0 → Introduction", () => {
    const videoRef = makeVideoRef(0);
    const playerRef = makePlayerRef(mockChapters);
    const { result } = renderHook(() => useChapters(videoRef, playerRef));

    act(() => {
      videoRef.current.currentTime = 10;
      videoRef.current.dispatchEvent(new Event("timeupdate"));
    });

    expect(result.current.currentChapter?.title).toBe("Introduction");
  });

  it("currentChapter updates when timeupdate fires in Act 1", () => {
    const videoRef = makeVideoRef(0);
    const playerRef = makePlayerRef(mockChapters);
    const { result } = renderHook(() => useChapters(videoRef, playerRef));

    act(() => {
      videoRef.current.currentTime = 200;
      videoRef.current.dispatchEvent(new Event("timeupdate"));
    });

    expect(result.current.currentChapter?.title).toBe("Act 1");
  });

  it("goToChapter sets currentTime on the video element", () => {
    const videoRef = makeVideoRef(0);
    const playerRef = makePlayerRef(mockChapters);
    const { result } = renderHook(() => useChapters(videoRef, playerRef));

    act(() => {
      result.current.goToChapter(1);
    });

    expect(videoRef.current.currentTime).toBe(142.5);
  });

  it("goToChapter is a no-op for an out-of-range index", () => {
    const videoRef = makeVideoRef(0);
    const playerRef = makePlayerRef(mockChapters);
    const { result } = renderHook(() => useChapters(videoRef, playerRef));

    act(() => {
      result.current.goToChapter(99);
    });

    expect(videoRef.current.currentTime).toBe(0);
  });
});

describe("useChapters with chapters that arrive late", () => {
  const twoChapters = mockChapters.slice(0, 2);

  it("reads the chapters again when tracksReady resolves", async () => {
    const playerRef = makePlayerRef([]);
    const player = playerRef.current!;
    let resolveTracks!: () => void;
    player.tracksReady = new Promise((resolve) => { resolveTracks = resolve; });
    const { result } = renderHook(() => useChapters(makeVideoRef(), playerRef));
    expect(result.current.chapters).toEqual([]);

    player.getChapters = () => twoChapters;
    await act(async () => resolveTracks());

    expect(result.current.chapters).toEqual(twoChapters);
  });

  it("ignores the chapters of a player that was replaced", async () => {
    const videoRef = makeVideoRef();
    const playerRef = makePlayerRef([]);
    const first = playerRef.current!;
    let resolveTracks!: () => void;
    first.tracksReady = new Promise((resolve) => { resolveTracks = resolve; });
    const { result, rerender } = renderHook(() => useChapters(videoRef, playerRef));

    playerRef.current = makePlayerRef([mockChapters[2]]).current;
    rerender();
    first.getChapters = () => twoChapters;
    await act(async () => resolveTracks());

    expect(result.current.chapters).toEqual([mockChapters[2]]);
  });

  it("keeps the chapters it has when tracksReady rejects", async () => {
    const playerRef = makePlayerRef(twoChapters);
    playerRef.current!.tracksReady = Promise.reject(new Error("destroyed"));
    const videoRef = makeVideoRef();
    const { result } = renderHook(() => useChapters(videoRef, playerRef));
    await act(async () => {});

    expect(result.current.chapters).toEqual(twoChapters);
  });

  it("stops listening to the video on unmount", () => {
    const videoRef = makeVideoRef();
    const playerRef = makePlayerRef([]);
    const { unmount } = renderHook(() => useChapters(videoRef, playerRef));
    unmount();
    const { getChapters } = playerRef.current!;
    (getChapters as jest.Mock).mockClear();

    videoRef.current.dispatchEvent(new Event("loadedmetadata"));

    expect(getChapters).not.toHaveBeenCalled();
  });
});

// The player goes into the ref before initialize() runs, as in LightBirdPlayer,
// so the hook first sees an MKVPlayer that knows nothing about the file.
describe("useChapters with an MKV that has two chapters", () => {
  const log = readFileSync(join(__dirname, "../fixtures/mkv-remux-log.txt"), "utf8");
  const originalFactory = MKVPlayer._workerFactory;
  let worker: { postMessage: jest.Mock; terminate: jest.Mock; onmessage?: (event: unknown) => void };

  beforeEach(() => {
    worker = { postMessage: jest.fn(), terminate: jest.fn() };
    MKVPlayer._workerFactory = () => worker as unknown as Worker;
  });

  afterEach(() => {
    MKVPlayer._workerFactory = originalFactory;
    jest.restoreAllMocks();
  });

  function openMkv(native: boolean) {
    jest.spyOn(MKVPlayer, "_canPlayNatively").mockImplementation(
      async (_url, _timeout, _signal, confirmAudioOnly) => native || !confirmAudioOnly,
    );
    const videoRef = makeVideoRef();
    const player = new MKVPlayer(new File(["mkv"], "film.mkv"));
    const { result } = renderHook(() => useChapters(videoRef, { current: player }));
    const titles = () => result.current.chapters.map((c) => c.title);
    const reply = (message: object) => {
      const { id } = worker.postMessage.mock.calls[0][0];
      worker.onmessage?.({ data: { id, ...message } });
    };
    return { video: videoRef.current, player, result, titles, reply };
  }

  it("shows both when the browser plays the file natively", async () => {
    const { video, player, result, titles, reply } = openMkv(true);
    await act(async () => { await player.initialize(video); });
    act(() => { video.dispatchEvent(new Event("loadedmetadata")); });
    expect(titles()).toEqual([]);

    await act(async () => {
      reply({ type: "PROBE_DONE", logs: log.slice(0, log.lastIndexOf("ffmpeg version")) });
      await player.tracksReady;
    });
    expect(titles()).toEqual(["Intro", "End"]);

    act(() => {
      video.currentTime = 3;
      video.dispatchEvent(new Event("timeupdate"));
    });
    expect(result.current.currentChapter?.title).toBe("End");
  });

  it("shows both when the probe ends before the video has loaded", async () => {
    const { video, player, titles, reply } = openMkv(true);
    await act(async () => { await player.initialize(video); });
    await act(async () => {
      reply({ type: "PROBE_DONE", logs: log.slice(0, log.lastIndexOf("ffmpeg version")) });
      await player.tracksReady;
    });
    act(() => { video.dispatchEvent(new Event("loadedmetadata")); });

    expect(titles()).toEqual(["Intro", "End"]);
  });

  it("shows both when FFmpeg converts the file", async () => {
    const { video, player, titles, reply } = openMkv(false);
    await act(async () => {
      const ready = player.initialize(video);
      await new Promise((resolve) => setTimeout(resolve));
      reply({ type: "REMUX_DONE", data: new Uint8Array(), logs: log });
      await ready;
    });
    act(() => { video.dispatchEvent(new Event("loadedmetadata")); });

    expect(titles()).toEqual(["Intro", "End"]);
  });
});

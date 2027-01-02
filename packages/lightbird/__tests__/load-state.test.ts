import { LOAD_STAGE_TEXT, LoadStateTracker, type LoadState } from '../src/load-state';
import { describePlaybackError } from '../src/utils/playback-error';

const failure = describePlaybackError(new Error('broken'), 'decode', 'mkv');

/** A video element whose state the test sets, along with the event that reports it. */
function fakeVideo() {
  const video = document.createElement('video');
  const values = { readyState: 0, networkState: 2, paused: true, seeking: false, ended: false };
  for (const key of Object.keys(values) as Array<keyof typeof values>) {
    Object.defineProperty(video, key, { configurable: true, get: () => values[key] });
  }
  const set = (change: Partial<typeof values>, ...events: string[]) => {
    Object.assign(values, change);
    for (const type of events) video.dispatchEvent(new Event(type));
  };
  return { video, set };
}

function setUp(delay?: number) {
  const tracker = new LoadStateTracker();
  if (delay !== undefined) tracker.delay = delay;
  const { video, set } = fakeVideo();
  const stop = tracker.observe(video);
  const seen: LoadState[] = [];
  tracker.subscribe((state) => seen.push(state));
  /** A video that plays. */
  const play = () => {
    tracker.start();
    tracker.attached();
    set({ readyState: 4, paused: false }, 'loadeddata', 'canplay', 'playing');
    seen.length = 0;
  };
  return { tracker, video, set, stop, seen, play, wasShown: () => seen.some(({ visible }) => visible) };
}

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

describe('opening', () => {
  it('says nothing about a load that is done before the delay', () => {
    const { tracker, set, seen, wasShown } = setUp();
    tracker.start();
    expect(tracker.state).toEqual({ stage: 'opening', progress: null, visible: false, error: null });
    jest.advanceTimersByTime(300);
    tracker.attached();
    jest.advanceTimersByTime(199);
    set({ readyState: 2 }, 'loadeddata');
    expect(tracker.state.stage).toBe('ready');
    jest.advanceTimersByTime(10_000);
    expect(wasShown()).toBe(false);
    expect(seen.map(({ stage }) => stage)).toEqual(['opening', 'ready']);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('shows a slow load from the delay until the first picture, also once the engine is done', () => {
    const { tracker, set } = setUp(800);
    tracker.start();
    jest.advanceTimersByTime(799);
    expect(tracker.state.visible).toBe(false);
    jest.advanceTimersByTime(1);
    expect(tracker.state).toMatchObject({ stage: 'opening', visible: true });
    tracker.attached();
    set({ readyState: 1 }, 'loadedmetadata');
    expect(tracker.state).toMatchObject({ stage: 'opening', visible: true });
    set({ readyState: 2 }, 'loadeddata');
    expect(tracker.state).toMatchObject({ stage: 'ready', visible: false });
  });

  it('goes on while the player seeks before it shows anything', () => {
    const { tracker, set, seen } = setUp();
    tracker.start();
    tracker.attached();
    jest.advanceTimersByTime(500);
    set({ readyState: 2, seeking: true }, 'loadeddata', 'seeking');
    set({ readyState: 1 }, 'waiting');
    expect(tracker.state).toMatchObject({ stage: 'opening', visible: true });
    set({ readyState: 4, seeking: false }, 'seeked', 'canplay');
    expect(tracker.state).toMatchObject({ stage: 'ready', visible: false });
    expect(seen.map(({ stage, visible }) => [stage, visible])).toEqual([['opening', false], ['opening', true], ['ready', false]]);
  });

  it('does not take the picture of the video before for its own', () => {
    const { tracker, set, play } = setUp();
    play();
    tracker.start();
    set({}, 'timeupdate', 'canplay');
    expect(tracker.state.stage).toBe('opening');
  });

  it('shows at once with a delay of 0, and never with an endless one', () => {
    const now = setUp(0);
    now.tracker.start();
    expect(now.tracker.state.visible).toBe(true);

    const never = setUp(Infinity);
    never.tracker.start();
    jest.advanceTimersByTime(86_400_000);
    expect(never.tracker.state).toMatchObject({ stage: 'opening', visible: false });
    never.tracker.fail(failure);
    expect(never.tracker.state).toMatchObject({ stage: 'failed', visible: true });
  });

  it('waits for enough data when the video starts by itself', () => {
    const { tracker, video, set } = setUp();
    video.autoplay = true;
    tracker.start();
    tracker.attached();
    set({ readyState: 2 }, 'loadeddata');
    expect(tracker.state.stage).toBe('opening');
    set({ readyState: 4 }, 'canplay');
    expect(tracker.state.stage).toBe('ready');
  });

  it('ends when the browser leaves the rest for playback, and goes on when that starts', () => {
    const { tracker, set } = setUp();
    tracker.start();
    tracker.attached();
    set({ readyState: 1, networkState: 1 }, 'suspend');
    expect(tracker.state.stage).toBe('ready');
    set({ paused: false, networkState: 2 }, 'play', 'waiting');
    expect(tracker.state.stage).toBe('opening');
    set({ readyState: 3 }, 'playing');
    expect(tracker.state.stage).toBe('ready');
  });
});

describe('progress', () => {
  it('has a value only while the work is known', () => {
    const { tracker, seen } = setUp(0);
    tracker.start();
    for (const unknown of [0, -1, NaN, 1, 7]) tracker.setProgress(unknown);
    expect(seen.map(({ stage, progress }) => [stage, progress])).toEqual([['opening', null]]);
    tracker.setProgress(0.4);
    expect(tracker.state).toMatchObject({ stage: 'processing', progress: 0.4 });
    tracker.setProgress(1);
    expect(tracker.state).toMatchObject({ stage: 'processing', progress: null });
    tracker.attached();
    expect(tracker.state).toMatchObject({ stage: 'opening', progress: null });
  });

  it('keeps the value out of the next load, and out of a video that plays', () => {
    const { tracker, play } = setUp();
    tracker.start();
    tracker.setProgress(0.4);
    tracker.start();
    expect(tracker.state).toMatchObject({ stage: 'opening', progress: null });
    play();
    tracker.setProgress(0.5);
    expect(tracker.state).toMatchObject({ stage: 'ready', progress: null });
  });
});

describe('a change of source', () => {
  it('gives each source its own delay, so the last fast one shows nothing', () => {
    const { tracker, set, wasShown } = setUp();
    tracker.start();
    jest.advanceTimersByTime(450);
    tracker.start();
    jest.advanceTimersByTime(450);
    tracker.attached();
    set({ readyState: 4 }, 'loadeddata');
    jest.advanceTimersByTime(1000);
    expect(wasShown()).toBe(false);
  });

  it('keeps showing when a source replaces a slow one', () => {
    const { tracker, seen } = setUp();
    tracker.start();
    jest.advanceTimersByTime(500);
    seen.length = 0;
    tracker.start();
    jest.advanceTimersByTime(500);
    expect(tracker.state.visible).toBe(true);
    expect(seen).toEqual([]);
  });

  it('goes quiet when the video is closed', () => {
    const { tracker, set } = setUp();
    tracker.start();
    tracker.reset();
    jest.advanceTimersByTime(1000);
    set({ paused: false }, 'waiting', 'seeking');
    expect(tracker.state).toEqual({ stage: 'idle', progress: null, visible: false, error: null });
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('playback', () => {
  it('does not take a brief seek for a stall', () => {
    const { tracker, set, seen, play, wasShown } = setUp();
    play();
    set({ readyState: 1, seeking: true }, 'seeking', 'waiting');
    jest.advanceTimersByTime(499);
    set({ readyState: 4, seeking: false }, 'seeked', 'canplay', 'playing');
    jest.advanceTimersByTime(1000);
    expect(wasShown()).toBe(false);
    expect(seen.map(({ stage }) => stage)).toEqual(['seeking', 'ready']);
  });

  it('notices a seek in a paused video that the browser had stopped loading', () => {
    const { tracker, set, play } = setUp();
    play();
    set({ paused: true, networkState: 1 }, 'pause', 'suspend');
    set({ seeking: true, readyState: 1 }, 'seeking');
    jest.advanceTimersByTime(500);
    expect(tracker.state).toMatchObject({ stage: 'seeking', visible: true });
    set({ seeking: false, readyState: 4 }, 'seeked');
    expect(tracker.state).toMatchObject({ stage: 'ready', visible: false });
  });

  it('gives each position its own delay while the viewer drags along the timeline', () => {
    const { tracker, set, play } = setUp();
    play();
    for (let i = 0; i < 10; i++) {
      set({ readyState: 1, seeking: true }, 'seeking');
      jest.advanceTimersByTime(400);
    }
    expect(tracker.state).toMatchObject({ stage: 'seeking', visible: false });
    jest.advanceTimersByTime(100);
    expect(tracker.state).toMatchObject({ stage: 'seeking', visible: true });
  });

  it('shows a stall after the delay, through the small seeks that end it', () => {
    const { tracker, set, seen, play } = setUp();
    play();
    set({ readyState: 2 }, 'waiting');
    jest.advanceTimersByTime(400);
    set({ seeking: true }, 'seeking');
    jest.advanceTimersByTime(100);
    expect(tracker.state).toMatchObject({ stage: 'buffering', visible: true });
    set({ seeking: false }, 'seeked');
    set({ readyState: 4 }, 'playing');
    expect(seen.map(({ stage, visible }) => [stage, visible])).toEqual([['buffering', false], ['buffering', true], ['ready', false]]);
  });

  it('does not count a pause or the end as waiting', () => {
    const { tracker, set, play } = setUp();
    play();
    set({ readyState: 2 }, 'waiting');
    set({ paused: true }, 'pause');
    expect(tracker.state.stage).toBe('ready');
    set({ paused: false }, 'play', 'waiting');
    expect(tracker.state.stage).toBe('buffering');
    set({ ended: true }, 'ended');
    expect(tracker.state.stage).toBe('ready');
  });

  it('keeps showing while a stuck stream is loaded again', () => {
    const { tracker, set, seen, play } = setUp();
    play();
    set({ readyState: 2 }, 'waiting');
    jest.advanceTimersByTime(500);
    seen.length = 0;
    // load() pauses the element.
    set({ readyState: 0, paused: true }, 'emptied', 'loadstart');
    jest.advanceTimersByTime(1000);
    expect(seen).toEqual([]);
    set({ readyState: 4 }, 'loadeddata', 'canplay');
    expect(tracker.state).toMatchObject({ stage: 'ready', visible: false });
  });

  it('follows a switch of the audio track, whatever the element does meanwhile', () => {
    const { tracker, set, play } = setUp();
    play();
    tracker.start('switching');
    set({ readyState: 0 }, 'emptied', 'loadstart', 'waiting');
    jest.advanceTimersByTime(500);
    expect(tracker.state).toMatchObject({ stage: 'switching', visible: true });
    set({ readyState: 4 }, 'canplay');
    expect(tracker.state.stage).toBe('switching');
    tracker.attached();
    expect(tracker.state).toMatchObject({ stage: 'ready', visible: false });
  });
});

describe('recovery with only the first picture', () => {
  it.each([['dismissed', true], ['shown', false]])('does not bring back the loading screen when the error was %s', (_, dismissed) => {
    const { tracker, set, seen } = setUp();
    tracker.start();
    tracker.fail(failure);
    if (dismissed) tracker.reset();
    seen.length = 0;
    set({ readyState: 2, paused: false }, 'play', 'loadeddata');
    jest.advanceTimersByTime(500);
    expect(tracker.state).toMatchObject({ stage: 'buffering', visible: true });
    set({ readyState: 4 }, 'canplay', 'playing');
    expect(tracker.state).toMatchObject({ stage: 'ready', visible: false });
    expect(seen.map(({ stage }) => stage)).not.toContain('opening');
  });
});

describe('observing', () => {
  it('follows only the last video element', () => {
    const { tracker, set, stop } = setUp();
    const second = fakeVideo();
    const stopSecond = tracker.observe(second.video);
    tracker.start();
    tracker.fail(failure);
    set({ readyState: 4 }, 'loadeddata');
    expect(tracker.state.stage).toBe('failed');
    // The first one was let go already, so this changes nothing.
    stop();
    second.set({ readyState: 4 }, 'loadeddata');
    expect(tracker.state.stage).toBe('ready');
    stopSecond();
    second.set({ readyState: 1, paused: false }, 'waiting');
    expect(tracker.state.stage).toBe('ready');
  });
});

describe('failure', () => {
  it('follows a video that loads after its error was dismissed', () => {
    const { tracker, set, wasShown, seen } = setUp();
    tracker.start();
    tracker.fail(failure);
    tracker.reset();
    seen.length = 0;
    set({ readyState: 0 }, 'emptied', 'loadstart');
    jest.advanceTimersByTime(5000);
    expect(tracker.state.stage).toBe('idle');
    set({ readyState: 4, paused: false }, 'loadeddata', 'playing');
    expect(wasShown()).toBe(false);
    set({ readyState: 2 }, 'waiting');
    jest.advanceTimersByTime(500);
    expect(tracker.state).toMatchObject({ stage: 'buffering', visible: true });
  });

  it('shows at once and stays, whatever the element reports', () => {
    const { tracker, set } = setUp(60_000);
    tracker.start();
    tracker.fail(failure);
    const failed = { stage: 'failed', progress: null, visible: true, error: failure };
    expect(tracker.state).toEqual(failed);
    tracker.attached();
    set({ readyState: 1, paused: false }, 'waiting', 'seeking', 'timeupdate', 'loadeddata', 'emptied');
    jest.advanceTimersByTime(120_000);
    expect(tracker.state).toEqual(failed);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('ends when the video loads after all', () => {
    const { tracker, set, play } = setUp();
    play();
    tracker.fail(failure);
    set({ readyState: 2, paused: true }, 'loadstart', 'loadeddata');
    expect(tracker.state).toEqual({ stage: 'ready', progress: null, visible: false, error: null });
  });

  it('gives a retry its own delay', () => {
    const { tracker } = setUp();
    tracker.start();
    jest.advanceTimersByTime(500);
    tracker.fail(failure);
    tracker.start();
    expect(tracker.state).toEqual({ stage: 'opening', progress: null, visible: false, error: null });
    jest.advanceTimersByTime(500);
    expect(tracker.state.visible).toBe(true);
  });
});

it('lets go of the element and its listeners', () => {
  const { tracker, set, stop, seen, play } = setUp();
  play();
  stop();
  set({ readyState: 1 }, 'waiting');
  expect(seen).toEqual([]);
  const listener = jest.fn();
  tracker.subscribe(listener)();
  tracker.start();
  expect(listener).not.toHaveBeenCalled();
});

it('has words for every stage that a viewer waits in', () => {
  expect(Object.keys(LOAD_STAGE_TEXT).sort()).toEqual(['buffering', 'opening', 'processing', 'seeking', 'switching']);
});

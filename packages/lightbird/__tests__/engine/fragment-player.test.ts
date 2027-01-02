import { canPlayFragments, FragmentPlayer } from '../../src/engine/fragment-player';
import type { Fragment } from '../../src/engine/protocol';
import { PlaybackError } from '../../src/utils/playback-error';

const TYPE = 'video/mp4; codecs="avc1.64001f"';
const tick = () => new Promise((resolve) => setTimeout(resolve));

/** Holds one range, and reads a fragment as its [start, end]. */
class FakeBuffer extends EventTarget {
  ranges: Array<[number, number]> = [];
  appended: number[] = [];
  removed: Array<[number, number]> = [];
  aborts = 0;
  /** Seconds that fit in it. */
  quota = Infinity;
  get buffered() {
    return { length: this.ranges.length, start: (i: number) => this.ranges[i][0], end: (i: number) => this.ranges[i][1] };
  }
  appendBuffer(data: Uint8Array) {
    const [start, end] = new Float64Array(data.buffer);
    const held = this.ranges.reduce((sum, [from, to]) => sum + to - from, 0);
    if (held + end - start > this.quota) throw new DOMException('full', 'QuotaExceededError');
    this.appended.push(start);
    const last = this.ranges[this.ranges.length - 1];
    if (last && Math.abs(last[1] - start) < 0.01) last[1] = end;
    else this.ranges.push([start, end]);
    queueMicrotask(() => this.dispatchEvent(new Event('updateend')));
  }
  remove(start: number, end: number) {
    this.removed.push([start, end]);
    this.ranges = this.ranges.flatMap(([from, to]): Array<[number, number]> => (to <= end ? [] : [[Math.max(from, end), to]]));
    queueMicrotask(() => this.dispatchEvent(new Event('updateend')));
  }
  abort() { this.aborts++; }
}

class FakeMediaSource extends EventTarget {
  static last: FakeMediaSource;
  static isTypeSupported = (type: string) => type === TYPE;
  readyState = 'closed';
  duration = NaN;
  buffer = new FakeBuffer();
  ended: Array<string | undefined> = [];
  constructor() {
    super();
    FakeMediaSource.last = this;
  }
  addSourceBuffer() { return this.buffer; }
  open() {
    this.readyState = 'open';
    this.dispatchEvent(new Event('sourceopen'));
  }
  endOfStream(error?: string) {
    this.ended.push(error);
    this.readyState = 'ended';
  }
}

/** Media of `length` seconds in pieces of one second, with a key frame every two. */
function media(length: number, { holeAt = NaN, error = undefined as unknown } = {}) {
  const reads: number[] = [];
  return {
    reads,
    async *read(from: number, signal: AbortSignal): AsyncGenerator<Fragment> {
      reads.push(from);
      for (let start = Math.floor(from / 2) * 2; start < length; start++) {
        await null;
        if (signal.aborted) throw new DOMException('', 'AbortError');
        if (start === holeAt) continue;
        yield { data: new Uint8Array(Float64Array.of(start, start + 1).buffer), start, end: start + 1, keys: start % 2 ? [] : [start] };
      }
      if (error) throw error;
    },
  };
}

let video: HTMLVideoElement;
let at: number;
let ready: number;

const moveTo = async (time: number) => {
  at = time;
  video.dispatchEvent(new Event('timeupdate'));
  await tick();
};
const seek = async (time: number) => {
  at = time;
  video.dispatchEvent(new Event('seeking'));
  await tick();
};
const start = async (source: ReturnType<typeof media>, options = {}) => {
  const player = new FragmentPlayer(video, source, { type: TYPE, duration: 100, ...options });
  FakeMediaSource.last.open();
  await tick();
  return { player, source, buffer: FakeMediaSource.last.buffer, mediaSource: FakeMediaSource.last };
};

beforeEach(() => {
  Object.assign(globalThis, { MediaSource: FakeMediaSource });
  URL.createObjectURL = jest.fn(() => 'blob:fragments');
  URL.revokeObjectURL = jest.fn();
  video = document.createElement('video');
  at = 0;
  ready = 4;
  Object.defineProperties(video, {
    currentTime: { configurable: true, get: () => at, set: (time: number) => { at = time; } },
    readyState: { configurable: true, get: () => ready },
  });
});

afterEach(() => { delete (globalThis as { MediaSource?: unknown }).MediaSource; });

it('asks the browser about the type', () => {
  expect(canPlayFragments(TYPE)).toBe(true);
  expect(canPlayFragments('video/mp4; codecs="other"')).toBe(false);
  delete (globalThis as { MediaSource?: unknown }).MediaSource;
  expect(canPlayFragments(TYPE)).toBe(false);
});

it('reads half a minute ahead and no further', async () => {
  const { buffer, mediaSource } = await start(media(100));
  expect(mediaSource.duration).toBe(100);
  expect(buffer.ranges).toEqual([[0, 31]]);
  await moveTo(5);
  expect(buffer.ranges).toEqual([[0, 36]]);
});

it('forgets what was played, up to a key frame', async () => {
  const { buffer } = await start(media(100));
  await moveTo(25);
  expect(buffer.removed).toContainEqual([0, 14]);
  expect(buffer.ranges).toEqual([[14, 56]]);
});

it('stays within what it has for a short jump, and starts anew for a long one', async () => {
  const { source, buffer } = await start(media(100));
  await seek(12);
  await seek(3);
  expect(source.reads).toEqual([0]);
  await seek(71);
  expect(source.reads).toEqual([0, 71]);
  expect(buffer.ranges[0][0]).toBe(70);
  await seek(3);
  expect(source.reads).toEqual([0, 71, 3]);
  expect(buffer.ranges).toEqual([[2, 34]]);
});

it('ends up at the last of many quick jumps', async () => {
  const { source, buffer } = await start(media(100));
  for (const time of [50, 90, 60]) {
    at = time;
    video.dispatchEvent(new Event('seeking'));
  }
  await moveTo(60);
  expect(source.reads[source.reads.length - 1]).toBe(60);
  expect(buffer.ranges).toEqual([[60, 91]]);
});

it('tells the browser where the media ends', async () => {
  const { mediaSource } = await start(media(8));
  expect(mediaSource.ended).toEqual([undefined]);
});

it('keeps less when the browser has no more room', async () => {
  const player = await start(media(100));
  player.buffer.quota = 12;
  await seek(50);
  expect(player.buffer.ranges).toEqual([[50, 62]]);
  for (let time = 51; time <= 70; time++) await moveTo(time);
  const [[from, to]] = player.buffer.ranges;
  expect(from).toBeGreaterThanOrEqual(60);
  expect(to).toBeGreaterThan(71);
  expect(player.mediaSource.ended).toEqual([]);
});

it('crosses a hole in the media, where the browser would wait for ever', async () => {
  const { buffer } = await start(media(100, { holeAt: 4 }));
  expect(buffer.ranges[0]).toEqual([0, 4]);
  ready = 1;
  await moveTo(4);
  expect(at).toBeCloseTo(5, 1);
});

it('reports a failed read through the video, unless somebody takes care of it', async () => {
  const error = new PlaybackError('unavailable', 'source', 'mkv');
  expect((await start(media(4, { error }))).mediaSource.ended).toEqual(['network']);
  const onError = jest.fn(() => true);
  expect((await start(media(4, { error }), { onError })).mediaSource.ended).toEqual([]);
  expect(onError).toHaveBeenCalledWith(error);
});

it('starts at a given time', async () => {
  const { source } = await start(media(100), { from: 40 });
  expect(at).toBe(40);
  expect(source.reads).toEqual([40]);
});

it('says whether a picture came, and keeps the error of the attempt to itself', async () => {
  const heard = jest.fn();
  video.addEventListener('error', heard);
  const { player } = await start(media(100));
  const failing = player.ready(new AbortController().signal);
  video.dispatchEvent(new Event('error'));
  await expect(failing).resolves.toBe(false);
  expect(heard).not.toHaveBeenCalled();
  const working = player.ready(new AbortController().signal);
  Object.defineProperty(video, 'videoWidth', { value: 320 });
  video.dispatchEvent(new Event('loadeddata'));
  await expect(working).resolves.toBe(true);
  video.dispatchEvent(new Event('error'));
  expect(heard).toHaveBeenCalledTimes(1);
});

it('gives up on a picture 15 seconds after the first data, however long that took', async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const source = media(100);
  const read = source.read.bind(source);
  const { player } = await start({ ...source, async *read(from: number, signal: AbortSignal) { await held; yield* read(from, signal); } });
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  try {
    let shown: boolean | undefined;
    void player.ready(new AbortController().signal).then((result) => { shown = result; });
    await jest.advanceTimersByTimeAsync(40_000);
    expect(shown).toBeUndefined();
    release();
    await jest.advanceTimersByTimeAsync(14_000);
    expect(shown).toBeUndefined();
    await jest.advanceTimersByTimeAsync(2000);
    expect(shown).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

it('uses the kind of source that iPhones have', async () => {
  delete (globalThis as { MediaSource?: unknown }).MediaSource;
  Object.assign(globalThis, { ManagedMediaSource: FakeMediaSource });
  try {
    expect(canPlayFragments(TYPE)).toBe(true);
    const { player } = await start(media(4));
    expect(video.disableRemotePlayback).toBe(true);
    player.destroy();
    expect(video.disableRemotePlayback).toBeFalsy();
  } finally {
    delete (globalThis as { ManagedMediaSource?: unknown }).ManagedMediaSource;
  }
});

it('stops reading and frees its address when it is destroyed', async () => {
  const { player, source, buffer } = await start(media(100));
  player.destroy();
  const { length } = buffer.appended;
  await seek(80);
  expect(source.reads).toEqual([0]);
  expect(buffer.appended).toHaveLength(length);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:fragments');
});

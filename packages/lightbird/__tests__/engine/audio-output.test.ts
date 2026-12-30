import { AudioOutput } from '../../src/engine/audio-output';
import type { PcmChunk, PcmSource } from '../../src/engine/pcm';

const QUANTUM = 128;

class FakeParam {
  value = 1;
  events: Array<[type: string, value: number, time: number]> = [];
  setValueAtTime(value: number, time: number) { this.events.push(['set', value, time]); }
  linearRampToValueAtTime(value: number, time: number) { this.events.push(['ramp', value, time]); }
  setTargetAtTime(value: number, time: number) { this.events.push(['target', value, time]); }
}

class FakeNode {
  target: FakeNode | null = null;
  constructor(readonly context: FakeAudioContext) {}
  connect(target: FakeNode) { this.target = target; }
  disconnect() { this.target = null; }
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeSource extends FakeNode {
  buffer: { length: number; channels: Float32Array[]; getChannelData(c: number): Float32Array } | null = null;
  onended: (() => void) | null = null;
  from = Infinity;
  until = Infinity;
  start(time = 0) {
    this.from = Math.max(Math.round(time * this.context.sampleRate), this.context.frame);
    this.until = this.from + this.buffer!.length;
    this.context.sources.add(this);
  }
  stop(time = 0) {
    this.until = Math.min(this.until, Math.max(this.context.frame, Math.round(time * this.context.sampleRate)));
  }
}

/** Plays on the clock of the test, and keeps what reached the first channel of the destination. */
class FakeAudioContext {
  static all: FakeAudioContext[] = [];
  /** What the browser does with a new context. */
  static allowed = true;
  static get last() { return FakeAudioContext.all[FakeAudioContext.all.length - 1]; }

  state: string;
  frame = 0;
  heard = new Float32Array(0);
  private passed = 0;
  private output = new Float32Array(1 << 20);
  onstatechange: (() => void) | null = null;
  baseLatency = 0.01;
  outputLatency: number;
  static latency = 0.04;
  readonly sampleRate: number;
  readonly sources = new Set<FakeSource>();
  readonly destination = Object.assign(new FakeNode(this), { channelCount: 2, maxChannelCount: 6 });

  constructor({ sampleRate }: { sampleRate: number }) {
    if (sampleRate > 400000) throw new Error('unsupported rate');
    this.sampleRate = sampleRate;
    this.outputLatency = FakeAudioContext.latency;
    this.state = FakeAudioContext.allowed ? 'running' : 'suspended';
    FakeAudioContext.all.push(this);
  }
  get currentTime() { return this.frame / this.sampleRate; }
  createGain() { return new FakeGain(this); }
  createBufferSource() { return new FakeSource(this); }
  createBuffer(count: number, length: number) {
    const channels = Array.from({ length: count }, () => new Float32Array(length));
    return { length, channels, getChannelData: (c: number) => channels[c] };
  }
  private change(state: string) {
    if (this.state === state || this.state === 'closed') return;
    this.state = state;
    queueMicrotask(() => this.onstatechange?.());
  }
  async resume() { if (FakeAudioContext.allowed) this.change('running'); }
  async suspend() { this.change('suspended'); }
  async close() { this.change('closed'); this.sources.clear(); }

  /** Sources with sound that are playing or waiting to. */
  get scheduled() { return [...this.sources].filter((s) => (s.buffer?.length ?? 0) > 1 && s.target); }

  advance(seconds: number) {
    if (this.state !== 'running') return;
    this.passed += seconds;
    const end = Math.floor((this.passed * this.sampleRate) / QUANTUM) * QUANTUM;
    const ended: FakeSource[] = [];
    for (const source of this.sources) {
      const data = source.buffer?.channels[0];
      if (data && source.target) {
        const fade = (source.target as FakeGain).gain?.events ?? [];
        for (let f = Math.max(this.frame, source.from); f < Math.min(end, source.until); f++) {
          const time = f / this.sampleRate;
          const ramp = fade.length === 2 && time >= fade[0][2]
            ? Math.max(0, 1 - (time - fade[0][2]) / (fade[1][2] - fade[0][2])) : 1;
          this.output[f] += data[f - source.from] * ramp;
        }
      }
      if (source.until <= end && source.from < end) {
        this.sources.delete(source);
        ended.push(source);
      }
    }
    this.frame = end;
    this.heard = this.output.subarray(0, end);
    ended.forEach((source) => source.onended?.());
  }
}

interface FakeVideo extends HTMLVideoElement {
  /** The clock stands still although the video plays. */
  frozen: boolean;
  fire(type: string): void;
  set(values: Record<string, unknown>): void;
  tick(seconds: number): void;
}

function fakeVideo(): FakeVideo {
  const video = document.createElement('video') as FakeVideo;
  const state: Record<string, unknown> = {
    currentTime: 0, paused: true, ended: false, seeking: false, readyState: 4, playbackRate: 1, volume: 1, muted: false,
  };
  for (const key of Object.keys(state)) {
    Object.defineProperty(video, key, { get: () => state[key], set: (value) => { state[key] = value; }, configurable: true });
  }
  video.frozen = false;
  video.fire = (type) => void video.dispatchEvent(new Event(type));
  video.set = (values) => void Object.assign(state, values);
  video.play = jest.fn(async () => {
    state.paused = false;
    video.fire('play');
    video.fire('playing');
  });
  video.pause = () => {
    state.paused = true;
    video.fire('pause');
  };
  video.tick = (seconds) => {
    if (!state.paused && !state.seeking && !state.ended && !video.frozen) {
      state.currentTime = (state.currentTime as number) + seconds * (state.playbackRate as number);
    }
  };
  return video;
}

interface FakePcm extends PcmSource {
  reads: number[];
  /** Reads that have not finished. */
  open: number;
  /** Media time decoded so far by the latest read. */
  decoded: number;
}

interface PcmOptions {
  sampleRate?: number;
  channels?: number;
  end?: number;
  failAt?: number;
  /** Added to every sample, to tell sources apart. */
  mark?: number;
  /** Milliseconds before the first chunk. */
  delay?: number;
}

/** The value of each sample is the media time it belongs to, divided by 1000. */
function fakePcm(options: PcmOptions = {}): FakePcm {
  const { sampleRate = 48000, channels = 2, end = Infinity, failAt = Infinity, mark = 0, delay = 0 } = options;
  const size = 1536;
  const pcm: FakePcm = {
    reads: [], open: 0, decoded: 0,
    async *read(from: number, signal: AbortSignal): AsyncIterable<PcmChunk> {
      pcm.reads.push(from);
      pcm.open++;
      try {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        for (let n = Math.floor((from * sampleRate) / size); ; n++) {
          if (signal.aborted) throw new DOMException('aborted', 'AbortError');
          const time = (n * size) / sampleRate;
          if (time >= end) return;
          if (time >= failAt) throw new Error('decode failed');
          const samples = new Float32Array(size);
          for (let i = 0; i < size; i++) samples[i] = (time + i / sampleRate) / 1000 + mark;
          pcm.decoded = time + size / sampleRate;
          yield { time, sampleRate, channels: Array.from({ length: channels }, () => samples) };
        }
      } finally {
        pcm.open--;
      }
    },
  };
  return pcm;
}

let video: FakeVideo;
let output: AudioOutput | undefined;
const onError = jest.fn();
const onStateChange = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  FakeAudioContext.all = [];
  FakeAudioContext.allowed = true;
  FakeAudioContext.latency = 0.04;
  (globalThis as { AudioContext?: unknown }).AudioContext = FakeAudioContext;
  video = fakeVideo();
  onError.mockClear();
  onStateChange.mockClear();
});

afterEach(() => {
  output?.destroy();
  output = undefined;
  jest.useRealTimers();
});

const create = (source: PcmSource | null) => (output = new AudioOutput(video, source, { onError, onStateChange }));

const STEP = 10;

/** Runs pending promises. The timer functions of Jest that do so wait for a real timer each time. */
async function settle() {
  for (let i = 0; i < 40; i++) await Promise.resolve();
}

/** Lets audio, picture and page time pass together. */
async function run(ms: number, audioSpeed = 1) {
  for (let passed = 0; passed < ms; passed += STEP) {
    jest.advanceTimersByTime(STEP);
    await settle();
    video.tick(STEP / 1000);
    FakeAudioContext.last?.advance((STEP / 1000) * audioSpeed);
  }
}

/** Media time at the speakers minus that of the picture, in milliseconds. NaN is silence. */
function offset(mark = 0): number {
  const context = FakeAudioContext.last;
  const latency = context.baseLatency + context.outputLatency;
  const sample = context.heard[Math.round(context.heard.length - latency * context.sampleRate) - 1] ?? 0;
  return sample === 0 ? NaN : ((sample - mark) * 1000 - video.currentTime) * 1000;
}

const isSilent = (ms: number) => {
  const { heard, sampleRate } = FakeAudioContext.last;
  return heard.slice(-(ms * sampleRate) / 1000).every((sample) => sample === 0);
};

describe('AudioOutput', () => {
  test('plays in step with the picture, whatever the latency', async () => {
    for (const latency of [0, 0.04, 0.25]) {
      FakeAudioContext.latency = latency;
      video = fakeVideo();
      const current = create(fakePcm());
      await run(100);
      void video.play();
      await run(1000);
      expect(Math.abs(offset())).toBeLessThan(10);
      current.destroy();
      await run(200);
    }
  });

  test('stays silent while the clock of a playing video stands still', async () => {
    create(fakePcm());
    video.frozen = true;
    void video.play();
    await run(400);
    expect(isSilent(400)).toBe(true);
    video.frozen = false;
    await run(500);
    expect(Math.abs(offset())).toBeLessThan(10);
  });

  test('pauses at once and resumes at the right place', async () => {
    create(fakePcm());
    void video.play();
    await run(1000);
    video.pause();
    await run(48);
    await run(500);
    expect(isSilent(500)).toBe(true);
    expect(FakeAudioContext.last.scheduled).toHaveLength(0);
    void video.play();
    await run(500);
    expect(Math.abs(offset())).toBeLessThan(10);
  });

  test('stops for a stall that no event announces, and for one that does', async () => {
    create(fakePcm());
    void video.play();
    await run(1000);
    video.frozen = true;
    await run(300);
    await run(200);
    expect(isSilent(200)).toBe(true);
    video.frozen = false;
    await run(400);
    expect(Math.abs(offset())).toBeLessThan(10);
    video.frozen = true;
    video.set({ readyState: 2 });
    video.fire('waiting');
    await run(200);
    await run(100);
    expect(isSilent(100)).toBe(true);
  });

  test('ignores a wait that does not stop the picture', async () => {
    create(fakePcm());
    void video.play();
    await run(1000);
    video.set({ readyState: 2 });
    video.fire('waiting');
    video.set({ readyState: 4 });
    video.fire('playing');
    await run(300);
    expect(FakeAudioContext.last.heard.slice(-20000)).not.toContain(0);
  });

  test('reads again after a seek, but not for one inside the buffer', async () => {
    const pcm = fakePcm();
    create(pcm);
    void video.play();
    await run(500);
    const seek = async (time: number) => {
      video.set({ seeking: true, currentTime: time });
      video.fire('seeking');
      await run(48);
      video.set({ seeking: false });
      video.fire('seeked');
      await run(400);
      expect(Math.abs(offset())).toBeLessThan(10);
    };
    await seek(3);
    expect(pcm.reads).toEqual([0]);
    await seek(100);
    await seek(20);
    expect(pcm.reads).toEqual([0, 100, 20]);
    expect(pcm.open).toBe(1);
  });

  test('ends, and starts over for a loop', async () => {
    create(fakePcm({ end: 1 }));
    void video.play();
    await run(1300);
    await run(100);
    expect(isSilent(100)).toBe(true);
    expect(FakeAudioContext.last.scheduled).toHaveLength(0);
    video.set({ seeking: true, currentTime: 0 });
    video.fire('seeking');
    video.set({ seeking: false });
    video.fire('seeked');
    await run(400);
    expect(Math.abs(offset())).toBeLessThan(10);
  });

  test.each([0.5, 1.5, 2])('follows a change to %sx and back', async (rate) => {
    create(fakePcm());
    void video.play();
    await run(1000);
    video.set({ playbackRate: rate });
    video.fire('ratechange');
    await run(1500);
    expect(Math.abs(offset())).toBeLessThan(35);
    video.set({ playbackRate: 1 });
    video.fire('ratechange');
    await run(1500);
    expect(Math.abs(offset())).toBeLessThan(12);
  });

  test('is silent at speeds that cannot sound right', async () => {
    create(fakePcm());
    void video.play();
    await run(500);
    video.set({ playbackRate: 8 });
    video.fire('ratechange');
    await run(100);
    await run(200);
    expect(isSilent(200)).toBe(true);
  });

  test('corrects slow drift between the clocks, and a jump', async () => {
    create(fakePcm());
    void video.play();
    await run(500);
    await run(6000, 1.01);
    expect(Math.abs(offset())).toBeLessThan(25);
    video.set({ currentTime: video.currentTime + 0.4 });
    await run(700);
    expect(Math.abs(offset())).toBeLessThan(12);
  });

  test('keeps a bounded amount of audio, playing or paused', async () => {
    const pcm = fakePcm();
    create(pcm);
    await run(500);
    expect(pcm.decoded).toBeLessThan(5.1);
    void video.play();
    await run(3000);
    expect(pcm.decoded - video.currentTime).toBeLessThan(5.1);
    const { scheduled, currentTime, sampleRate } = FakeAudioContext.last;
    expect(Math.max(...scheduled.map((s) => s.until)) / sampleRate - currentTime).toBeLessThan(2.1);
  });

  test('plays through a page that is busy for a second and a half', async () => {
    create(fakePcm());
    void video.play();
    await run(1500);
    const context = FakeAudioContext.last;
    const before = context.heard.length;
    const callbacks = [...context.sources].map((source) => [source, source.onended] as const);
    callbacks.forEach(([source]) => (source.onended = null));
    for (let ms = 0; ms < 1500; ms += 8) context.advance(0.008);
    expect(context.heard.slice(before)).not.toContain(0);
  });

  test('applies volume and mute with a ramp', async () => {
    video.set({ volume: 0.5 });
    create(fakePcm());
    void video.play();
    await run(500);
    const [source] = FakeAudioContext.last.scheduled;
    const { gain } = source.target!.target as unknown as { gain: { value: number; events: unknown[][] } };
    expect(gain.value).toBe(0.5);
    video.set({ volume: 0.2 });
    video.fire('volumechange');
    video.set({ muted: true });
    video.fire('volumechange');
    expect(gain.events.map(([type, value]) => [type, value])).toEqual([['target', 0.2], ['target', 0]]);
  });

  test('reports blocked sound and plays after the next gesture, in step', async () => {
    FakeAudioContext.allowed = false;
    create(fakePcm());
    void video.play();
    await run(1000);
    expect(onStateChange.mock.calls).toEqual([['blocked']]);
    expect(output!.state).toBe('blocked');
    expect(video.paused).toBe(false);
    FakeAudioContext.allowed = true;
    window.dispatchEvent(new Event('pointerdown'));
    await run(500);
    expect(onStateChange.mock.calls).toEqual([['blocked'], ['ready']]);
    expect(Math.abs(offset())).toBeLessThan(10);
  });

  test('lets the audio device rest during a long pause', async () => {
    create(fakePcm());
    void video.play();
    await run(300);
    video.pause();
    jest.advanceTimersByTime(31_000);
    await settle();
    expect(FakeAudioContext.last.state).toBe('suspended');
    void video.play();
    await run(500);
    expect(Math.abs(offset())).toBeLessThan(10);
    expect(onStateChange).not.toHaveBeenCalled();
  });

  describe('when the page is hidden', () => {
    let hidden = false;
    beforeEach(() => {
      hidden = false;
      Object.defineProperty(document, 'hidden', { get: () => hidden, configurable: true });
    });
    const hide = () => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    };

    test('plays on when the browser pauses the picture', async () => {
      create(fakePcm());
      void video.play();
      await run(500);
      hide();
      video.pause();
      expect(video.paused).toBe(false);
      await run(500);
      expect(Math.abs(offset())).toBeLessThan(10);
      await run(2000);
      video.set({ seeking: true, currentTime: 60 });
      video.fire('seeking');
      video.pause();
      expect(video.paused).toBe(false);
      video.set({ seeking: false });
      video.fire('seeked');
      await run(2500);
      expect(Math.abs(offset())).toBeLessThan(10);
      video.pause();
      expect(video.paused).toBe(true);
    });

    test('plays on when the browser pauses the picture at the end of a slow seek', async () => {
      create(fakePcm());
      void video.play();
      await run(500);
      hide();
      await run(3000);
      video.set({ seeking: true, currentTime: 60 });
      video.fire('seeking');
      await run(3000);
      video.set({ seeking: false });
      video.fire('seeked');
      video.pause();
      expect(video.paused).toBe(false);
      await run(500);
      expect(Math.abs(offset())).toBeLessThan(10);
    });

    test('stays paused when the page itself pauses', async () => {
      create(fakePcm());
      void video.play();
      await run(500);
      const pause = () => video.pause();
      document.addEventListener('visibilitychange', pause, { once: true });
      hide();
      expect(video.paused).toBe(true);
    });
  });

  test('changes the source without a gap', async () => {
    const first = fakePcm();
    create(first);
    void video.play();
    await run(1000);
    output!.setSource(fakePcm({ mark: 5, delay: 400 }));
    await run(300);
    expect(first.open).toBe(0);
    expect(Math.abs(offset())).toBeLessThan(10);
    await run(700);
    expect(Math.abs(offset(5))).toBeLessThan(10);
    expect(FakeAudioContext.last.heard.slice(-48000)).not.toContain(0);
    output!.setSource(null);
    await run(100);
    await run(100);
    expect(isSilent(100)).toBe(true);
  });

  test('opens another context for another sample rate', async () => {
    create(fakePcm({ sampleRate: 44100 }));
    void video.play();
    await run(500);
    expect(FakeAudioContext.all.map(({ sampleRate, state }) => [sampleRate, state])).toEqual([[48000, 'closed'], [44100, 'running']]);
    expect(Math.abs(offset())).toBeLessThan(10);
  });

  test('uses more output channels where the device has them', async () => {
    create(fakePcm({ channels: 6 }));
    void video.play();
    await run(500);
    expect(FakeAudioContext.last.destination.channelCount).toBe(6);
  });

  test('reports an error once, plays what came before it and leaves the picture alone', async () => {
    create(fakePcm({ failAt: 1 }));
    void video.play();
    await run(700);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(Math.abs(offset())).toBeLessThan(10);
    await run(800);
    expect(video.paused).toBe(false);
    video.set({ currentTime: 1.2 });
    video.fire('seeking');
    await run(100);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['a layout', { channels: 8 }],
    ['a sample rate', { sampleRate: 500000 }],
  ])('reports %s it cannot play', async (_, options) => {
    create(fakePcm(options));
    void video.play();
    await run(300);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  test('can be destroyed at any time, also from its own callbacks', async () => {
    const pcm = fakePcm();
    create(pcm);
    void video.play();
    await run(500);
    output!.destroy();
    output!.destroy();
    output!.setSource(fakePcm());
    await run(200);
    expect(pcm.open).toBe(0);
    expect(FakeAudioContext.all.map(({ state }) => state)).toEqual(['closed']);
    expect(jest.getTimerCount()).toBe(0);
    expect(video.paused).toBe(false);

    const failing = new AudioOutput(video, fakePcm({ failAt: 0 }), { onError: () => failing.destroy() });
    await run(200);
    expect(FakeAudioContext.last.state).toBe('closed');
  });
});

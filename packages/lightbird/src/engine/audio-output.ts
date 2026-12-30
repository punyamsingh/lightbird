import type { PcmSource } from './pcm';
import { mixInto, type PcmBuffer } from './pcm-buffer';
import { PcmFeed } from './pcm-feed';
import { stretch, type Cursor } from './time-stretch';

/** `blocked`: the browser holds the sound back until the user clicks, taps or presses a key. */
export type AudioOutputState = 'ready' | 'blocked';

export interface AudioOutputOptions {
  /** Called once for each source that fails. The picture goes on. */
  onError?: (error: unknown) => void;
  onStateChange?: (state: AudioOutputState) => void;
}

/** Decoded audio kept ahead of the picture, in seconds of playing time. */
const DECODE_AHEAD = 5;
/** Audio handed to the browser ahead of time. It plays on while the page is too busy to add more. */
const SCHEDULE_AHEAD = 2;
/** Decoded audio kept behind the picture, for corrections. */
const KEEP_BEHIND = 0.5;
/** Least time between scheduling a sample and playing it. */
const LEAD = 0.05;
const HOP = 0.01;
/**
 * Blocks last 40, 50 and 60 ms in turn. The clock is read once per block, and in browsers where it
 * moves only with each frame an even spacing could find it behind by the same amount every time.
 */
const HOPS_PER_BLOCK = [4, 5, 6];
/** Least decoded audio to start or to change the source with. */
const START_WITH = 0.2;
/** With less than this scheduled and nothing decoded, the sound fades out. */
const RUN_OUT = 0.1;
/** Limits the work of one update to about a fifth of a second of audio. */
const BLOCKS_PER_UPDATE = 4;
const FADE = 0.01;

/** How far the output can be from the target before it is corrected, at normal and other speeds. */
const REACH = 0.005;
const STRETCH_REACH = 0.015;
const LEAN_GAIN = 0.05;
/** Measurements used for a correction, one per block. */
const WINDOW = 20;
/** Seconds of error to correct after a full window, after eight and after four measurements. */
const TOLERANCE = 0.01;
const EARLY_TOLERANCE = 0.025;
const LARGE_ERROR = 0.06;
/** The picture stands still when its clock has not moved for this long, in milliseconds. */
const STALL = 150;
/** The same after the video has said that it waits for data, which can also last for an instant. */
const WAITING_STALL = 50;
const SAMPLE_EVERY = 35;

/** Outside this range the sound is silent. */
const MIN_RATE = 0.25;
const MAX_RATE = 4;

const DEFAULT_SAMPLE_RATE = 48000;
/** A running audio device keeps some computers awake, so it stops this long after a pause. */
const IDLE_MS = 30_000;
const BLOCKED_AFTER_MS = 500;
/** The browser pauses a picture without sound within this time of hiding the page or of a seek. */
const HIDDEN_PAUSE_MS = 2000;

const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'];
const VIDEO_EVENTS = [
  'play', 'playing', 'waiting', 'ended', 'canplay', 'timeupdate',
];
/** The browser can settle on another time than the one asked for, so the end of a seek counts too. */
const POSITION_EVENTS = ['seeking', 'seeked', 'emptied'];

interface Block {
  /** In samples of the audio context's time. */
  frame: number;
  node: AudioBufferSourceNode;
  /** The output as it stood before this block. */
  cursor: Cursor;
}

/** Media time meant for each frame: `media` at `frame`, moving at `rate`. */
interface Line {
  frame: number;
  media: number;
  rate: number;
}

/** Sound being played without interruption. */
interface Run {
  fade: GainNode;
  blocks: Block[];
  /** Where the next block starts. */
  frame: number;
  /** Blocks made so far. */
  count: number;
  cursor: Cursor;
  line: Line;
  /** Samples added to the target while the speed is changed, to be on time on average. */
  lean: number;
  /** Seconds the picture was ahead of the sound, latest last. */
  errors: number[];
  measuredAt: number;
}

function cancel({ node }: Block): void {
  node.onended = null;
  node.stop();
  node.disconnect();
  // The browser keeps a scheduled node until its time comes, but not the samples.
  node.buffer = null;
}

function closeContext(context: AudioContext | null): void {
  if (context && context.state !== 'closed') context.close().catch(() => {});
}

/**
 * Plays decoded audio in step with a video element that shows only the picture.
 *
 * The element is the clock and the remote control: play, pause, seek, speed, volume and mute on it
 * all apply to the sound. The sound is cut into blocks that are scheduled back to back. The browser
 * plays them on its audio thread, and the end of each one is what schedules more, because timers
 * nearly stop in a hidden page.
 *
 * A PcmSource belongs to one media item. When the element gets another one, call `setSource`.
 */
export class AudioOutput {
  private context: AudioContext | null = null;
  private volume: GainNode | null = null;
  private feed: PcmFeed | null = null;
  /** Takes over from `feed` once it has enough to do so without a gap. */
  private nextFeed: PcmFeed | null = null;
  private run: Run | null = null;
  private current: AudioOutputState = 'ready';
  /** The picture's clock, and when it was first seen there. */
  private seen = { time: NaN, at: 0 };
  private moving = false;
  private ticking = false;
  /** Context time at which the audio device last started. */
  private runningFrom = 0;
  /** When the browser last had a reason to pause the picture of a hidden page. */
  private expectPauseSince = -Infinity;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private blockedTimer: ReturnType<typeof setTimeout> | undefined;
  private destroyed = false;

  constructor(
    private readonly video: HTMLVideoElement,
    source: PcmSource | null,
    private readonly options: AudioOutputOptions = {},
  ) {
    for (const type of VIDEO_EVENTS) video.addEventListener(type, this.update);
    for (const type of POSITION_EVENTS) video.addEventListener(type, this.onSeeking);
    video.addEventListener('ratechange', this.onRateChange);
    video.addEventListener('volumechange', this.onVolumeChange);
    video.addEventListener('pause', this.onPause);
    window.addEventListener('visibilitychange', this.onVisibilityChange);
    for (const type of GESTURES) window.addEventListener(type, this.onGesture, { capture: true, passive: true });
    this.setSource(source);
  }

  get state(): AudioOutputState {
    return this.current;
  }

  /** Changes the audio track. The old one plays until the new one can take over. */
  setSource(source: PcmSource | null): void {
    if (this.destroyed) return;
    this.feed?.halt();
    this.nextFeed?.halt();
    this.nextFeed = null;
    if (source) {
      const feed = new PcmFeed(source, this.update, this.options.onError);
      if (this.run) this.nextFeed = feed;
      else this.feed = feed;
      feed.seek(this.video.currentTime);
    } else {
      this.stop();
      this.feed = null;
    }
    this.update();
  }

  /** Stops the sound and frees everything. The video element is left as it is. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    const { video, context } = this;
    for (const type of VIDEO_EVENTS) video.removeEventListener(type, this.update);
    for (const type of POSITION_EVENTS) video.removeEventListener(type, this.onSeeking);
    video.removeEventListener('ratechange', this.onRateChange);
    video.removeEventListener('volumechange', this.onVolumeChange);
    video.removeEventListener('pause', this.onPause);
    window.removeEventListener('visibilitychange', this.onVisibilityChange);
    for (const type of GESTURES) window.removeEventListener(type, this.onGesture, { capture: true });
    clearTimeout(this.idleTimer);
    clearTimeout(this.blockedTimer);
    this.feed?.halt();
    this.nextFeed?.halt();
    const audible = this.run !== null;
    this.stop();
    this.feed = this.nextFeed = this.context = this.volume = null;
    if (context) context.onstatechange = null;
    // Closing at once would cut the fade-out short.
    if (audible) setTimeout(() => closeContext(context), 100);
    else closeContext(context);
  }

  private readonly update = (): void => {
    if (this.destroyed) return;
    const { video } = this;
    const time = video.currentTime;
    const speed = Math.min(Math.max(1, video.playbackRate), MAX_RATE);
    for (const feed of [this.feed, this.nextFeed]) {
      feed?.advance(time - KEEP_BEHIND * speed, time + DECODE_AHEAD * speed);
    }
    if (this.nextFeed) this.adopt(this.nextFeed);
    this.wake();
    const now = performance.now();
    const elapsed = now - this.seen.at;
    const moved = time !== this.seen.time && elapsed >= 5;
    if (moved) {
      // A quarter of the expected distance: a clock that moves with each frame does not move evenly.
      this.moving = this.run !== null || time - this.seen.time >= (elapsed / 4000) * video.playbackRate;
      this.seen = { time, at: now };
    } else if (elapsed > (this.hasData() ? STALL : WAITING_STALL)) {
      this.moving = false;
    }
    if (!this.context || !this.canPlay(this.context)) {
      this.moving = false;
      this.stop();
      return;
    }
    if (this.run) {
      const dry = this.context.currentTime >= this.run.frame / this.context.sampleRate;
      if (dry || !this.moving) this.stop();
      else this.correct(this.context, this.run);
    }
    // `playing` can come a quarter of a second before the clock starts, so wait until it moves.
    // Some browsers move it only with each frame shown. It is exact at that moment.
    if (!this.run && this.feed?.buffer && this.hasData()) this.start(this.context, this.feed.buffer, this.moving && moved);
    if (this.run) this.fill(this.context, this.run);
  };

  private canPlay(context: AudioContext): boolean {
    const { video } = this;
    return (
      context.state === 'running' && !video.paused && !video.ended && !video.seeking &&
      video.playbackRate >= MIN_RATE && video.playbackRate <= MAX_RATE
    );
  }

  private hasData(): boolean {
    return this.video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
  }

  /** Keeps an audio context that runs while the video plays. */
  private wake(): void {
    const { feed, video } = this;
    if (feed && !(feed.failed && !feed.buffer)) {
      const sampleRate = feed.buffer?.sampleRate ?? this.context?.sampleRate ?? DEFAULT_SAMPLE_RATE;
      if (this.context?.sampleRate !== sampleRate) {
        try {
          this.open(sampleRate);
        } catch (error) {
          feed.fail(error);
        }
      }
    }
    const { context } = this;
    if (!context) return;
    const wanted = feed && !video.paused && !video.ended;
    if (context.state === 'running' || !wanted) {
      clearTimeout(this.blockedTimer);
      this.blockedTimer = undefined;
    }
    if (wanted) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
      if (context.state === 'running') {
        this.report('ready');
      } else if (this.blockedTimer === undefined) {
        this.resume();
        this.blockedTimer = setTimeout(() => this.report('blocked'), BLOCKED_AFTER_MS);
      }
    } else if (context.state === 'running') {
      this.idleTimer ??= setTimeout(() => {
        context.suspend().catch(() => {});
      }, IDLE_MS);
    }
  }

  private open(sampleRate: number): void {
    this.stop();
    closeContext(this.context);
    this.context = this.volume = null;
    this.ticking = false;
    const context = new AudioContext({ sampleRate, latencyHint: 'playback' });
    const volume = context.createGain();
    volume.gain.value = this.level();
    volume.connect(context.destination);
    this.runningFrom = 0;
    context.onstatechange = () => {
      if (context.state === 'running') this.runningFrom = context.currentTime;
      this.update();
    };
    this.context = context;
    this.volume = volume;
  }

  private resume(): void {
    this.context?.resume().catch(() => {});
  }

  private report(state: AudioOutputState): void {
    if (state === this.current) return;
    this.current = state;
    this.options.onStateChange?.(state);
  }

  private level(): number {
    return this.video.muted ? 0 : this.video.volume;
  }

  /** Calls `update` again soon, from the audio thread. */
  private tick(context: AudioContext): void {
    if (this.ticking) return;
    this.ticking = true;
    const node = context.createBufferSource();
    node.buffer = context.createBuffer(1, 1, context.sampleRate);
    node.connect(context.destination);
    node.onended = () => {
      if (context !== this.context) return;
      this.ticking = false;
      this.update();
    };
    node.start();
  }

  /** The context time that is at the speakers now. */
  private heard(context: AudioContext): number {
    const now = context.currentTime;
    const latency = (context.baseLatency || 0) + (context.outputLatency || 0);
    const stamp = context.getOutputTimestamp?.();
    if (stamp?.performanceTime) {
      // Moves evenly, where `currentTime` moves in steps of one device buffer.
      const time = stamp.contextTime! + (performance.now() - stamp.performanceTime) / 1000;
      // Firefox leaves the latency out of it, and it can be wrong while the device starts.
      if (now - time >= latency / 2 && now - time < 1) return time;
    }
    return now - latency;
  }

  /** The latency is unknown until the first sound since the context started has come out. */
  private deviceRuns(context: AudioContext): boolean {
    const stamp = context.getOutputTimestamp?.();
    return !stamp || stamp.contextTime! > this.runningFrom + 0.005 || context.currentTime > this.runningFrom + 0.5;
  }

  /** The first frame that can still be scheduled. */
  private soonest(context: AudioContext): number {
    const lead = Math.max(LEAD, 0.025 + (context.baseLatency || 0));
    return Math.ceil((context.currentTime + lead) * context.sampleRate);
  }

  /** The media time the picture will show when `frame` is heard. */
  private pictureAt(context: AudioContext, frame: number): number {
    const { currentTime, playbackRate } = this.video;
    return currentTime + (frame / context.sampleRate - this.heard(context)) * playbackRate;
  }

  private start(context: AudioContext, buffer: PcmBuffer, clockIsExact: boolean): void {
    const frame = this.soonest(context);
    const media = this.pictureAt(context, frame);
    const index = buffer.indexOf(media);
    if (buffer.complete ? index >= buffer.end : !buffer.has(index + START_WITH * buffer.sampleRate)) return;
    if (!clockIsExact || !this.deviceRuns(context)) {
      this.tick(context);
      return;
    }
    const fade = context.createGain();
    fade.connect(this.volume!);
    this.run = {
      fade, frame, count: 0, blocks: [], errors: [], measuredAt: 0, lean: 0,
      cursor: { position: NaN, tail: null },
      line: { frame, media, rate: this.video.playbackRate },
    };
  }

  /** Fades the sound out and drops everything scheduled. */
  private stop(): void {
    const { run, context } = this;
    if (!run || !context) return;
    this.run = null;
    const { fade, blocks } = run;
    const from = context.currentTime + Math.max(0.02, context.baseLatency || 0);
    const playing = blocks.filter(({ frame }) => frame / context.sampleRate < from + FADE);
    blocks.slice(playing.length).forEach(cancel);
    // A context that stands still would play the rest when it goes on.
    if (context.state !== 'running' || playing.length === 0) {
      playing.forEach(cancel);
      fade.disconnect();
      return;
    }
    fade.gain.setValueAtTime(1, from);
    fade.gain.linearRampToValueAtTime(0, from + FADE);
    for (const { node } of playing) {
      node.onended = null;
      node.stop(from + FADE);
    }
    playing[playing.length - 1].node.onended = () => fade.disconnect();
  }

  /** Measures how far sound and picture are apart, and closes a gap that could be noticed. */
  private correct(context: AudioContext, run: Run): void {
    const { line, errors } = run;
    const start = line.frame / context.sampleRate;
    const heard = this.heard(context) - start;
    const now = performance.now();
    if (heard < 0 || now - run.measuredAt < SAMPLE_EVERY) return;
    run.measuredAt = now;
    errors.push((this.video.currentTime - line.media) / line.rate - heard);
    if (errors.length > WINDOW) errors.shift();
    const latest = errors.slice(-4);
    const large = latest.length === 4 && latest.every((error) => Math.abs(error) > LARGE_ERROR);
    // A clock that moves only with each frame is behind in between, never ahead. So the highest
    // values are the true ones. The third highest leaves out a few wrong ones.
    const error = large ? Math.max(...latest) : [...errors].sort((a, b) => b - a)[2];
    const tolerance = errors.length === WINDOW ? TOLERANCE : errors.length >= 8 ? EARLY_TOLERANCE : Infinity;
    if (large || Math.abs(error) > tolerance) {
      this.retarget(context, run, (frame) => line.media + (frame / context.sampleRate - start + error) * line.rate);
    }
  }

  /** Renders again from the next block on, for another media time or speed. */
  private retarget(context: AudioContext, run: Run, media: (frame: number) => number): void {
    const soonest = this.soonest(context);
    const cut = run.blocks.findIndex(({ frame }) => frame >= soonest);
    if (cut >= 0) {
      const dropped = run.blocks.splice(cut);
      ({ frame: run.frame, cursor: run.cursor } = dropped[0]);
      dropped.forEach(cancel);
    }
    run.line = { frame: run.frame, media: media(run.frame), rate: this.video.playbackRate };
    run.errors = [];
    run.lean = 0;
  }

  /** Lets the new source take over if it is ready. */
  private adopt(next: PcmFeed): void {
    const { run, context } = this;
    const { buffer } = next;
    if (run && context && !next.failed) {
      if (!buffer) return;
      const index = buffer.indexOf(this.pictureAt(context, this.soonest(context)));
      if (!buffer.has(index + START_WITH * buffer.sampleRate)) return;
    }
    this.feed = next;
    this.nextFeed = null;
    if (!run || !context) return;
    if (buffer?.sampleRate !== context.sampleRate) {
      this.stop();
      return;
    }
    const { frame, media, rate } = run.line;
    this.retarget(context, run, (at) => media + ((at - frame) / context.sampleRate) * rate);
    run.cursor = { position: NaN, tail: run.cursor.tail };
  }

  /** Schedules what is missing up to SCHEDULE_AHEAD. */
  private fill(context: AudioContext, run: Run): void {
    const buffer = this.feed?.buffer;
    if (!buffer) return;
    for (let i = 0; i < BLOCKS_PER_UPDATE; i++) {
      const ahead = run.frame / context.sampleRate - context.currentTime;
      if (ahead >= SCHEDULE_AHEAD) return;
      if (this.addBlock(context, run, buffer)) continue;
      // Nothing follows the last block. Let it fade out instead of ending on a click.
      const { tail } = run.cursor;
      if (tail && ahead < RUN_OUT) {
        const silent = { position: NaN, tail: null };
        const faded = tail.map((samples) => samples.map((sample, n) => sample * (1 - n / samples.length)));
        this.schedule(context, run, [faded], silent);
      }
      return;
    }
    this.tick(context);
  }

  private addBlock(context: AudioContext, run: Run, buffer: PcmBuffer): boolean {
    const { sampleRate } = buffer;
    const hop = Math.round(HOP * sampleRate);
    let { cursor, line, lean } = run;
    const { rate } = line;
    const reach = Math.round((rate === 1 ? REACH : STRETCH_REACH) * sampleRate);
    const targetAt = (frame: number) => buffer.indexOf(line.media + ((frame - line.frame) / sampleRate) * rate);
    if (buffer.complete && targetAt(run.frame) >= buffer.end) return false;
    const hops: Float32Array[][] = [];
    const count = HOPS_PER_BLOCK[run.count % HOPS_PER_BLOCK.length];
    for (let i = 0; i < count; i++) {
      const frame = run.frame + i * hop;
      const target = targetAt(frame);
      const made = stretch(buffer, cursor, target + Math.round(lean), hop, reach);
      if (!made) return false;
      if (rate !== 1) {
        // Between splices the output falls behind a fast target and runs ahead of a slow one, and
        // the best match is often the nearest. Aim off by as much as it is off on average.
        lean = Math.min(reach, Math.max(-reach, lean + (target - made.from) * LEAN_GAIN));
      } else if (made.spliced) {
        // At normal speed the output stays where the splice put it, so measure from there.
        line = { frame, media: buffer.timeOf(made.from), rate };
      }
      hops.push(made.samples);
      cursor = made.next;
    }
    this.schedule(context, run, hops, cursor);
    run.line = line;
    run.lean = lean;
    return true;
  }

  private schedule(context: AudioContext, run: Run, hops: Float32Array[][], next: Cursor): void {
    const channels = Math.max(...hops.map((hop) => hop.length));
    const hopLength = hops[0][0].length;
    const buffer = context.createBuffer(channels, hops.length * hopLength, context.sampleRate);
    const output = Array.from({ length: channels }, (_, channel) => buffer.getChannelData(channel));
    hops.forEach((hop, i) => mixInto(output, hop, i * hopLength));
    const { destination } = context;
    if (channels > destination.channelCount && destination.maxChannelCount > destination.channelCount) {
      destination.channelCount = Math.min(channels, destination.maxChannelCount);
    }
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(run.fade);
    const block = { frame: run.frame, node, cursor: run.cursor };
    node.onended = () => {
      run.blocks = run.blocks.filter((other) => other !== block);
      this.update();
    };
    node.start(run.frame / context.sampleRate);
    run.blocks.push(block);
    run.frame += buffer.length;
    run.cursor = next;
    run.count++;
  }

  private readonly onSeeking = (): void => {
    if (this.nextFeed) {
      this.feed = this.nextFeed;
      this.nextFeed = null;
    }
    this.stop();
    this.feed?.seek(this.video.currentTime);
    if (document.hidden) this.onVisibilityChange();
    this.update();
  };

  private readonly onRateChange = (): void => {
    const { run, context, video } = this;
    this.seen = { time: video.currentTime, at: performance.now() };
    if (run && context && video.playbackRate !== run.line.rate) {
      this.retarget(context, run, (frame) => this.pictureAt(context, frame));
    }
    this.update();
  };

  private readonly onVolumeChange = (): void => {
    this.volume?.gain.setTargetAtTime(this.level(), this.context!.currentTime, 0.01);
  };

  /** Page handlers have run by now: one that pauses the video itself when it is hidden has done so. */
  private readonly onVisibilityChange = (): void => {
    this.expectPauseSince = document.hidden && !this.video.paused ? performance.now() : -Infinity;
  };

  private readonly onPause = (): void => {
    const { video, context, feed } = this;
    // Chromium pauses a video without sound of its own when its page is hidden, and again after
    // each seek or loop there. It does not know about this sound.
    if (performance.now() - this.expectPauseSince < HIDDEN_PAUSE_MS && !video.ended && feed && context?.state === 'running') {
      video.play().catch(() => {});
    }
    this.update();
  };

  private readonly onGesture = (): void => {
    if (this.context && this.context.state !== 'running') this.resume();
  };
}

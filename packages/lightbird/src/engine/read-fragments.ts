import { PlaybackError } from '../utils/playback-error';
import type { Demuxer, Packet } from './demuxer';
import { DisplayOrder, MAX_REORDER } from './display-order';
import { toMp4, type Mp4Codec } from './mp4-codec';
import { concat, writeFragment, writeHeader, type Mp4Run, type Mp4Sample, type Mp4Track } from './mp4-writer';
import type { Fragment } from './protocol';

/** Seconds of video in the first fragment, so that a picture shows soon, and in the others. */
const FIRST_LENGTH = 0.25;
const LENGTH = 1;
/** A fragment with more bytes ends early. */
const MAX_BYTES = 8 * 1024 * 1024;
const VIDEO_TIMESCALE = 90000;
/** Containers round times to a millisecond. Smaller differences are not gaps. */
const MAX_JITTER = 0.01;
/** The browser would wait for sound that is missing for longer than this. */
const MAX_AUDIO_GAP = 0.5;
/** Seconds to go back for a key frame, in files that do not list them, or for the sound. */
export const STEPS_BACK = [0, 2, 10, 30];
const MAX_AUDIO_BACK = 10;
/** Seconds that the packets of the sound can lie behind those of the picture in the file. */
const MAX_AUDIO_LAG = 5;

/**
 * The packets of a video stream, and of an audio stream, as pieces of an MP4 file. They start at
 * the last key frame at or before `from`. Nothing is decoded or converted.
 *
 * Fails with `audio_codec` where the sound has a longer gap than the browser can play across.
 */
export async function* readFragments(
  demuxer: Demuxer, stream: number, from: number, audio?: number,
): AsyncGenerator<Fragment> {
  let builder!: FragmentBuilder;
  let packets!: AsyncGenerator<Packet>;
  for (const back of STEPS_BACK) {
    const atStart = await demuxer.moveTo(stream, from - back, audio);
    builder = new FragmentBuilder(demuxer, stream, audio);
    packets = readPackets(demuxer, stream, audio);
    const last = atStart || back === STEPS_BACK[STEPS_BACK.length - 1];
    while (!builder.ready) {
      const { value: packet } = await packets.next();
      if (!packet) break;
      builder.add(packet);
      // The key frame that this moment needs lies before the place where reading started.
      if (!last && Number.isNaN(builder.videoStart) && packet.stream === stream && packet.time > from) break;
    }
    if (last) break;
    if (!(builder.videoStart <= from)) continue;
    // The sound of this moment can lie before the picture in the file.
    if (audio === undefined || back >= MAX_AUDIO_BACK || builder.audioStart <= from + 0.1) break;
  }
  if (audio !== undefined && builder.audioStart > Math.max(from, builder.videoStart) + MAX_AUDIO_GAP) throw missingAudio();
  for await (const packet of packets) {
    builder.add(packet);
    if (builder.full) yield builder.take();
  }
  const last = builder.finish();
  if (last) yield last;
}

/** From the current position, with the time of each frame. */
async function* readPackets(demuxer: Demuxer, stream: number, audio: number | undefined): AsyncGenerator<Packet> {
  const order = new DisplayOrder();
  for (let packet; (packet = await demuxer.next(stream, audio));) {
    if (packet.stream === stream && packet.order !== undefined) yield* order.add(packet);
    else yield packet;
  }
  yield* order.end();
}

const missingAudio = () => new PlaybackError('audio_codec', 'decode', 'mkv');

interface Frame {
  data: Uint8Array;
  key: boolean;
  /** Presentation time and duration, in units of the timescale. */
  time: number;
  duration: number;
}

class FragmentBuilder {
  videoStart = NaN;
  audioStart = Infinity;
  private readonly video: Mp4Track;
  private readonly audio: Mp4Track | undefined;
  private readonly picture: Mp4Codec;
  private readonly voice: Mp4Codec | undefined;
  private readonly frameSizes: number[] = [];
  /** Frames whose decoding time is not known yet, in decoding order, and the times at which they are shown. */
  private waiting: Frame[] = [];
  private times: number[] = [];
  private frames: Array<Frame & { decodeTime: number }> = [];
  private lastDecodeTime = -1;
  private lastTime = 0;
  /** Without a gap in any of them. */
  private sound: Mp4Run[] = [];
  private soundEnd = NaN;
  private bytes = 0;
  private count = 0;

  constructor(demuxer: Demuxer, private readonly stream: number, audio: number | undefined) {
    const find = (index: number) => demuxer.info.streams.find((info) => info.index === index);
    const picture = find(stream);
    if (picture?.type !== 'video' || !picture.mp4) throw new RangeError(`No video to play at index ${stream}`);
    const { width, height, mp4 } = picture;
    this.picture = mp4;
    this.video = { id: 1, type: 'video', timescale: VIDEO_TIMESCALE, entry: mp4.entry, width, height };
    if (audio === undefined) return;
    const sound = find(audio);
    if (sound?.type !== 'audio' || !sound.mp4) throw new RangeError(`No audio to play at index ${audio}`);
    this.audio = { id: 2, type: 'audio', timescale: sound.sampleRate, entry: sound.mp4.entry };
    this.voice = sound.mp4;
    this.frameSizes = sound.mp4.frames ?? [];
  }

  /** Whether the start of both streams is known, or the sound does not come. */
  get ready(): boolean {
    return !Number.isNaN(this.videoStart) &&
      (!this.audio || this.audioStart < Infinity || this.lastTime / VIDEO_TIMESCALE - this.videoStart > MAX_AUDIO_LAG);
  }

  get full(): boolean {
    const { frames } = this;
    if (frames.length < 2) return false;
    const length = (frames[frames.length - 1].decodeTime - frames[0].decodeTime) / VIDEO_TIMESCALE;
    return length >= (this.count ? LENGTH : FIRST_LENGTH) || this.bytes > MAX_BYTES;
  }

  add(packet: Packet): void {
    if (packet.stream === this.stream) this.addFrame(packet);
    else this.addSound(packet);
  }

  /** Everything but the last frame, which lasts until the next one. */
  take(): Fragment {
    const next = this.frames.pop()!;
    const fragment = this.write(next.decodeTime);
    this.frames = [next];
    this.bytes = next.data.length;
    return fragment;
  }

  /** What is left at the end of the media. */
  finish(): Fragment | undefined {
    this.release(0);
    const last = this.frames[this.frames.length - 1];
    if (!last && !this.sound.length) return undefined;
    return this.write(last ? last.decodeTime + Math.max(last.duration, 1) : NaN);
  }

  private addFrame({ time, decodeTime, duration, data, size, key, memory }: Packet): void {
    const length = Math.round((duration || 0) * VIDEO_TIMESCALE);
    const known = Number.isNaN(time) ? decodeTime : time;
    const at = Number.isNaN(known) ? this.lastTime + length : Math.round(known * VIDEO_TIMESCALE);
    if (Number.isNaN(this.videoStart)) {
      if (!key || at < 0) return;
      this.videoStart = at / VIDEO_TIMESCALE;
    }
    // Shown before the first key frame, and made from frames before it.
    if (at < Math.round(this.videoStart * VIDEO_TIMESCALE)) return;
    this.lastTime = Math.max(this.lastTime, at);
    if (this.audio && this.audioStart < Infinity &&
        this.lastTime / VIDEO_TIMESCALE - this.soundEnd / this.audio.timescale > MAX_AUDIO_LAG) throw missingAudio();
    this.waiting.push({ data: toMp4(this.picture, memory.subarray(data, data + size)), key, time: at, duration: length });
    this.bytes += size;
    let place = this.times.length;
    while (place > 0 && this.times[place - 1] > at) place--;
    this.times.splice(place, 0, at);
    this.release(MAX_REORDER);
  }

  /**
   * Matroska has only the times at which frames are shown. Put in order, those are also times at
   * which to decode them, as long as no earlier one is still to come.
   */
  private release(keep: number): void {
    while (this.waiting.length > keep) {
      const decodeTime = Math.max(this.times.shift()!, this.lastDecodeTime + 1);
      this.frames.push({ ...this.waiting.shift()!, decodeTime });
      this.lastDecodeTime = decodeTime;
    }
  }

  private addSound({ time, duration, data, size, memory }: Packet): void {
    const { timescale } = this.audio!;
    const length = this.soundLength(duration * timescale);
    let at = Number.isNaN(time) ? this.soundEnd : Math.round(time * timescale);
    // Samples from before the start, which some encoders add.
    if (!(at >= 0)) return;
    if (this.audioStart === Infinity) this.audioStart = at / timescale;
    let run = this.sound[this.sound.length - 1];
    const gap = (at - this.soundEnd) / timescale;
    if (gap > MAX_AUDIO_GAP) throw missingAudio();
    if (Math.abs(gap) <= MAX_JITTER) at = this.soundEnd;
    else {
      if (gap < 0) return;
      run = undefined!;
    }
    if (!run) this.sound.push(run = { track: this.audio!, time: at, samples: [] });
    run.samples.push({ data: toMp4(this.voice!, memory.subarray(data, data + size)), duration: length, offset: 0, key: true });
    this.soundEnd = at + length;
  }

  /** The times of a file are too coarse to count samples with. */
  private soundLength(estimate: number): number {
    const sizes = this.frameSizes;
    if (!(estimate > 0)) return sizes[sizes.length > 1 ? 1 : 0] || 1024;
    const nearest = sizes.reduce((best, size) => Math.abs(size - estimate) < Math.abs(best - estimate) ? size : best, Infinity);
    return Math.abs(nearest - estimate) <= this.audio!.timescale * 0.0015 ? nearest : Math.round(estimate);
  }

  private write(end: number): Fragment {
    const { frames, video, sound } = this;
    const samples: Mp4Sample[] = frames.map(({ data, key, time, decodeTime }, i) => ({
      data, key, offset: time - decodeTime, duration: (frames[i + 1]?.decodeTime ?? end) - decodeTime,
    }));
    const parts: Uint8Array[] = this.count ? [] : [writeHeader(this.audio ? [video, this.audio] : [video])];
    const picture = samples.length ? [{ track: video, time: frames[0].decodeTime, samples }] : [];
    parts.push(writeFragment(++this.count, [...picture, ...sound.slice(0, 1)]));
    // Each track can have one run without a gap in a fragment.
    for (const run of sound.slice(1)) parts.push(writeFragment(++this.count, [run]));
    this.sound = [];
    const start = frames.length ? frames[0].decodeTime / VIDEO_TIMESCALE : this.videoStart;
    return {
      data: concat(parts),
      start,
      end: Number.isNaN(end) ? start : end / VIDEO_TIMESCALE,
      keys: frames.filter(({ key }) => key).map(({ time }) => time / VIDEO_TIMESCALE),
    };
  }
}

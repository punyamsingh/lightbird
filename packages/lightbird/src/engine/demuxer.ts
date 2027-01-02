import { abortError } from '../source/byte-source';
import type { ByteCache, ByteReader, ReadPriority } from '../source/byte-cache';
import { PlaybackError } from '../utils/playback-error';
import type { Addons, CreateEngine, Decoders, EngineModule } from './engine-module';
import { parseMediaInfo } from './media-info';
import { readPixelShapes } from './pixel-shape';
import type { MediaInfo } from './protocol';

/** Describes memory of the engine. Valid until the next call that waits. */
export interface Packet {
  stream: number;
  /** Seconds. NaN when unknown, like `duration`. */
  time: number;
  /** The same for decoding. */
  decodeTime: number;
  duration: number;
  /** Whether decoding can start here. */
  key: boolean;
  data: number;
  size: number;
  memory: Uint8Array;
  /** Where a frame without a time is shown among the others. Starts again at some key frames. */
  order?: number;
}

/** Longest time the worker runs without looking at its messages. */
const SLICE_MS = 8;
/** INT_MIN */
const NO_ORDER = -(2 ** 31);

/**
 * One reading position in the media, with an engine instance of its own: an instance
 * can only wait for one read at a time. One user at a time, from use() on.
 */
export class Demuxer {
  module!: EngineModule;
  /** 0 when closed. use() opens it again. */
  engine = 0;
  info!: MediaInfo;
  private signal!: AbortSignal;
  private reader!: ByteReader;
  private readonly readers: Record<ReadPriority, ByteReader>;
  /** What the media counts its times from. */
  private zero = 0;
  private atStart = false;
  private readFailed = false;
  private sliceStart = 0;
  /** Kept for the next read, like the engine. */
  private readonly added = new Map<number, Decoders>();

  private constructor(private readonly cache: ByteCache, private readonly addons?: Addons) {
    this.readers = { playback: cache.openReader('playback'), background: cache.openReader('background') };
  }

  static async create(createEngine: CreateEngine, cache: ByteCache): Promise<Demuxer> {
    const demuxer = new Demuxer(cache, createEngine.addons);
    demuxer.module = await createEngine((_id, offset, length) => demuxer.readBytes(offset, length));
    return demuxer;
  }

  /** Prepares for a new user. Aborting the signal ends every call it waits for. */
  async use(signal: AbortSignal, priority: ReadPriority): Promise<void> {
    this.signal = signal;
    this.reader = this.readers[priority];
    if (!this.engine) await this.open();
  }

  /** What decodes a stream: the engine itself, or an add-on, which the first call can have to download. */
  async decodersOf(stream: number): Promise<Decoders> {
    const codec = this.info.streams.find(({ index }) => index === stream)?.codec;
    if (!codec || !this.addons?.has(codec)) return this;
    let decoders = this.added.get(stream);
    if (!decoders) {
      const { module } = this;
      const params = module._lb_params!(this.engine, stream);
      if (!params) throw new Error('Out of memory.');
      decoders = await this.addons.open(codec, module.HEAPU8.slice(params, params + module.HEAP32[params >> 2]));
      this.added.set(stream, decoders);
    }
    return decoders;
  }

  /**
   * Moves to the last point at or before `time` where the file can be entered. That can
   * still be after it for `stream`, whose packets need not lie next to those of the video.
   * Returns whether this is the start of the media. Packets of `guide` are kept as well.
   */
  async moveTo(stream: number, time: number, guide?: number): Promise<boolean> {
    if (time > this.info.startTime) {
      for (const anchor of this.anchors(stream)) {
        // Without an index, FFmpeg finds the time by reading the anchor's packets.
        this.select(stream, anchor);
        this.atStart = false;
        const code = await this.call('lb_seek', anchor, time + this.zero);
        this.select(stream, guide);
        if (code >= 0) return false;
        if (this.readFailed) throw this.failure();
      }
    }
    // Seeking to the start can miss what comes before the first key frame.
    if (!this.atStart) await this.open();
    this.select(stream, guide);
    return true;
  }

  /**
   * The video, in files where a search for other packets reads all of it anyway. Its packets
   * then show at no cost how far the search is. Other files have an index for each stream.
   */
  get guide(): number | undefined {
    return /matroska|mpeg/.test(this.info.format) ? this.video : undefined;
  }

  /** The next packet of `stream`, or of the `guide` that moveTo was given, or `undefined` at the end. */
  async next(stream: number, guide?: number): Promise<Packet | undefined> {
    for (;;) {
      this.atStart = false;
      const code = await this.call('lb_read_packet');
      if (code === 0) return undefined;
      if (code < 0) throw this.failure();
      const { module, engine } = this;
      const found = module.HEAP32[(engine + 32) >> 2];
      if (found !== stream && found !== guide) continue;
      const time = module.HEAPF64[engine >> 3] - this.zero;
      const order = Number.isNaN(time) ? module._lb_picture_order?.(engine) ?? NO_ORDER : NO_ORDER;
      return {
        ...(order !== NO_ORDER && { order }),
        stream: found,
        time,
        decodeTime: module.HEAPF64[(engine + 8) >> 3] - this.zero,
        duration: module.HEAPF64[(engine + 16) >> 3],
        data: module.HEAP32[(engine + 24) >> 2],
        size: module.HEAP32[(engine + 28) >> 2],
        key: module.HEAP32[(engine + 36) >> 2] === 1,
        memory: module.HEAPU8,
      };
    }
  }

  private async open(): Promise<void> {
    this.close();
    if (this.signal.aborted) throw abortError();
    this.engine = this.module._lb_create(0);
    if (!this.engine) throw new Error('Out of memory.');
    if (await this.call('lb_open', this.cache.size ?? -1, 0) < 0) throw this.failure();
    this.atStart = true;
    if (this.info) return;
    const describe = () => this.module.UTF8ToString(this.module._lb_describe(this.engine));
    const shapes = describe().includes('"format":"matroska')
      ? await readPixelShapes((offset, length) => this.reader.read(offset, length, this.signal)).catch(() => [])
      : [];
    if (this.signal.aborted) throw abortError();
    this.info = parseMediaInfo(describe(), this.module.HEAPU8, shapes, (codec) => !!this.addons?.has(codec));
    if (!this.module._lb_picture_order && this.info.format === 'avi') {
      // An older engine cannot tell when to show the frames.
      for (const stream of this.info.streams) if (stream.codec === 'h264') delete stream.mp4;
    }
    // Browsers play the other two themselves as well, with the times that are in the file.
    if (/matroska|mp4/.test(this.info.format)) return;
    // A recording can start at any time of day.
    this.zero = this.info.startTime;
    this.info.startTime = 0;
  }

  private close(): void {
    if (this.engine) this.module._lb_destroy(this.engine);
    this.engine = 0;
  }

  private select(...streams: Array<number | undefined>): void {
    for (const { index } of this.info.streams) {
      this.module._lb_select(this.engine, index, streams.includes(index) ? 1 : 0);
    }
  }

  private get video(): number | undefined {
    return this.info.streams.find((s) => s.type === 'video' && !s.attachedPicture)?.index;
  }

  /** The streams to seek by, best first. */
  private anchors(stream: number): number[] {
    const { video } = this;
    if (video === undefined || video === stream) return [stream];
    // MP4 has an index for each stream. Others often have one for the video only.
    return this.info.format.includes('mp4') ? [stream, video] : [video, stream];
  }

  private failure(): PlaybackError {
    this.close();
    return this.readFailed
      ? new PlaybackError('unavailable', 'source', 'mkv')
      : new PlaybackError('corrupt', 'decode', 'mkv');
  }

  private async call(name: 'lb_open' | 'lb_seek' | 'lb_read_packet', ...args: number[]): Promise<number> {
    const { module, engine, signal } = this;
    if (signal.aborted) throw abortError();
    this.readFailed = false;
    const abort = () => module._lb_abort(engine);
    signal.addEventListener('abort', abort, { once: true });
    let code: number;
    try {
      const all = [engine, ...args];
      code = await module.ccall(name, 'number', all.map(() => 'number'), all, { async: true });
    } finally {
      signal.removeEventListener('abort', abort);
    }
    if (signal.aborted) {
      // An aborted engine stays aborted, and may have stopped anywhere in the file.
      this.close();
      throw abortError();
    }
    return code;
  }

  private async readBytes(offset: number, length: number): Promise<Uint8Array> {
    try {
      // Cached bytes arrive without a pause, and a long scan would hold up everything else.
      if (performance.now() - this.sliceStart > SLICE_MS) {
        await new Promise((resolve) => setTimeout(resolve));
        this.sliceStart = performance.now();
      }
      return await this.reader.read(offset, length, this.signal);
    } catch (error) {
      this.readFailed = true;
      throw error;
    }
  }
}

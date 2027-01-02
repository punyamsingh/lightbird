import { PlaybackError } from '../utils/playback-error';
import type { Demuxer, Packet } from './demuxer';
import type { Decoders } from './engine-module';
import type { PcmChunk } from './pcm';

/** Decoded before the wanted time and dropped, so that every codec has settled by then. */
const PREROLL = 0.3;
/** Samples per chunk, unless one frame has more. Whole AC-3 and DTS frames fit in it. */
const CHUNK_SAMPLES = 4608;
/** Many containers round times to a millisecond. Smaller differences are not gaps. */
const MAX_JITTER = 0.01;
/**
 * Windows Media Audio is less exact: a packet begins with the end of a frame from the one before, and has
 * the time of the first frame after that. Encoders round that up as well. Only the first packet after a seek is exact.
 */
const MAX_WMA_JITTER = 0.1;
/** Seconds of media that may fail to decode in a row. */
const MAX_DAMAGE = 5;

const MAX_CHANNELS = 6;
/** Layouts that Web Audio has too, or that toWebAudio completes. More than 6 channels become 5.1. */
const KEPT_LAYOUT = /^$|^(mono|stereo|downmix|quad|5\.[01]|\d+ channels)/;

/** Decoded samples in the engine's memory, valid until the next one is asked for. */
interface Frame {
  time: number;
  rate: number;
  planes: Float32Array[];
}

export async function* readAudio(demuxer: Demuxer, stream: number, from: number): AsyncGenerator<PcmChunk> {
  const decoder = new AudioDecoder(demuxer, await demuxer.decodersOf(stream), stream);
  const chunks = new ChunkBuilder();
  try {
    let started = false;
    let last: PcmChunk | undefined;
    for await (const frame of readFrames(demuxer, decoder, stream, from)) {
      if (!started) {
        // Half a sample of room for rounding.
        const edge = from + 0.5 / frame.rate;
        if (endOf(frame) < edge) {
          last = { time: frame.time, sampleRate: frame.rate, channels: frame.planes.map((plane) => plane.slice()) };
          continue;
        }
        started = true;
        if (last && frame.time > edge) yield last;
      }
      const full = chunks.add(frame);
      if (full) yield full;
    }
    const rest = started ? chunks.take() : last;
    if (rest) yield rest;
  } finally {
    decoder.close();
  }
}

/** Frames from some time before `from`, on a clock without jitter. */
async function* readFrames(
  demuxer: Demuxer,
  decoder: AudioDecoder,
  stream: number,
  from: number,
): AsyncGenerator<Frame> {
  let target = from - PREROLL;
  let skipped = NaN;
  let clock = NaN;
  let failing = NaN;
  const isWma = !!demuxer.info.streams.find(({ index }) => index === stream)?.codec.startsWith('wma');
  const jitter = isWma ? MAX_WMA_JITTER : MAX_JITTER;
  let { packet, isFirst } = await findPacket(demuxer, stream, target);
  for (;;) {
    if (packet && packet.time + (packet.duration || 0) < target) {
      skipped = packet.time;
      packet = await demuxer.next(stream);
      isFirst = false;
      continue;
    }
    if (skipped < target && !(packet && packet.time <= from)) {
      // The stream pauses or ends here. The last audio before that is wanted too.
      target = skipped - PREROLL;
      skipped = NaN;
      ({ packet, isFirst } = await findPacket(demuxer, stream, target));
      continue;
    }
    skipped = NaN;
    let decoded = false;
    for (const frame of decoder.decode(packet)) {
      if (isWma && packet && !decoded) {
        // WMA Pro names no times. The others count the silence that encoders put first, which the file does not.
        if (Number.isNaN(frame.time) || isFirst) frame.time = packet.time;
      }
      if (Number.isNaN(frame.time) || Math.abs(frame.time - clock) < jitter) {
        frame.time = Number.isNaN(clock) ? Math.max(target, 0) : clock;
      }
      clock = endOf(frame);
      decoded = true;
      yield frame;
    }
    if (decoded) failing = NaN;
    else if (packet && decoder.failed && Number.isNaN(failing)) failing = packet.time;
    const nothingDecoded = !packet && Number.isNaN(clock) && !Number.isNaN(failing);
    if (nothingDecoded || (packet && packet.time - failing > MAX_DAMAGE)) {
      throw new PlaybackError('decode', 'decode', 'mkv');
    }
    if (!packet) return;
    packet = await demuxer.next(stream);
    isFirst = false;
  }
}

/** Audio can lie some way after the video it belongs to, so this goes further back until it fits. */
async function findPacket(demuxer: Demuxer, stream: number, time: number) {
  let packet: Packet | undefined;
  let isFirst = false;
  for (const back of [0, 1, 5, 30]) {
    isFirst = await demuxer.moveTo(stream, time - back);
    packet = await demuxer.next(stream);
    if (isFirst || (packet && !(packet.time > time))) break;
  }
  return { packet, isFirst };
}

const endOf = ({ time, rate, planes }: Frame) => time + planes[0].length / rate;

class AudioDecoder {
  /** Whether the last packet could not be decoded. */
  failed = false;
  private decoder = 0;
  private maxChannels: number;
  private readonly quad: boolean;

  constructor(private readonly demuxer: Demuxer, private readonly decoders: Decoders, private readonly stream: number) {
    const info = demuxer.info.streams.find(({ index }) => index === stream);
    if (info?.type !== 'audio') throw new RangeError(`No audio stream at index ${stream}`);
    this.quad = info.layout.startsWith('quad');
    this.maxChannels = info.channels > MAX_CHANNELS || KEPT_LAYOUT.test(info.layout) ? MAX_CHANNELS : 2;
    this.open();
  }

  /** Decodes a packet, or what the decoder still holds when there is none. */
  *decode(packet: Packet | undefined): Generator<Frame> {
    const { module } = this.decoders;
    this.failed = false;
    if (packet) {
      const to = module._lb_audio_buffer(this.decoder, packet.size);
      if (!to) return;
      module.HEAPU8.set(this.demuxer.module.HEAPU8.subarray(packet.data, packet.data + packet.size), to);
      this.failed = module._lb_audio_send(this.decoder, packet.time) < 0;
    } else {
      module._lb_audio_end(this.decoder);
    }
    for (;;) {
      const samples = module._lb_audio_receive(this.decoder);
      if (samples <= 0) {
        if (samples < 0 && packet) this.failed = true;
        return;
      }
      const count = module.HEAP32[(this.decoder + 12) >> 2];
      if (packet && this.maxChannels > 2 && (count === 3 || (count === 4 && !this.quad))) {
        // The layout changed to one that Web Audio does not have.
        this.maxChannels = 2;
        this.close();
        this.open();
        yield* this.decode(packet);
        return;
      }
      const planes = Array.from({ length: count }, (_, channel) => {
        const start = module.HEAP32[(this.decoder + 20 + channel * 4) >> 2] >> 2;
        return module.HEAPF32.subarray(start, start + samples);
      });
      yield {
        time: module.HEAPF64[this.decoder >> 3],
        rate: module.HEAP32[(this.decoder + 16) >> 2],
        planes: toWebAudio(planes),
      };
    }
  }

  close(): void {
    this.decoders.module._lb_audio_close(this.decoder);
    this.decoder = 0;
  }

  private open(): void {
    const { module, engine } = this.decoders;
    this.decoder = module._lb_audio_open(engine, this.stream, this.maxChannels, 0);
    if (!this.decoder) throw new PlaybackError('audio_codec', 'decode', 'mkv');
  }
}

/** 5.0 becomes 5.1 with a silent bass channel, which stands fourth. */
function toWebAudio(planes: Float32Array[]): Float32Array[] {
  if (planes.length !== 5) return planes;
  return [...planes.slice(0, 3), new Float32Array(planes[0].length), ...planes.slice(3)];
}

/** Joins frames, which can be shorter than a millisecond, into chunks worth a message. */
class ChunkBuilder {
  private chunk: PcmChunk | undefined;
  private length = 0;

  /** Returns the chunk before this frame when the frame does not fit in it. */
  add({ time, rate, planes }: Frame): PcmChunk | undefined {
    const samples = planes[0].length;
    const { chunk } = this;
    const fits = chunk && chunk.sampleRate === rate && chunk.channels.length === planes.length &&
      this.length + samples <= chunk.channels[0].length &&
      Math.abs(chunk.time + this.length / rate - time) < 0.5 / rate;
    const full = fits ? undefined : this.take();
    this.chunk ??= {
      time,
      sampleRate: rate,
      channels: planes.map(() => new Float32Array(Math.max(CHUNK_SAMPLES, samples))),
    };
    this.chunk.channels.forEach((channel, i) => channel.set(planes[i], this.length));
    this.length += samples;
    return full;
  }

  take(): PcmChunk | undefined {
    const { chunk, length } = this;
    this.chunk = undefined;
    this.length = 0;
    return chunk && { ...chunk, channels: chunk.channels.map((channel) => channel.subarray(0, length)) };
  }
}

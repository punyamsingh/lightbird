import { PlaybackError } from '../utils/playback-error';
import type { Demuxer, Packet } from './demuxer';
import type { Decoders } from './engine-module';
import { concat, writeFragment, writeHeader, type Mp4Sample, type Mp4Track } from './mp4-writer';
import type { Fragment } from './protocol';
import { STEPS_BACK } from './read-fragments';
import { RawH264, type RawPicture } from './raw-h264';

/** Seconds of video in the first fragment, so that a picture shows soon, and in the others. */
const FIRST_LENGTH = 0.25;
const LENGTH = 1;
/** A fragment with more bytes ends early. */
const MAX_BYTES = 8 * 1024 * 1024;
const TIMESCALE = 90000;
/** Seconds of media that may fail to decode in a row. */
const MAX_DAMAGE = 5;

/** In the engine's memory, valid until the next one is asked for. */
interface Picture extends RawPicture {
  /** In units of the timescale. */
  time: number;
}

/**
 * The pictures of a video stream that no browser decodes, decoded here, as pieces of an MP4 file.
 * They start with the one that is shown at `from`. The sound is not in them.
 */
export async function* readPictures(demuxer: Demuxer, stream: number, from: number): AsyncGenerator<Fragment> {
  const builder = new PictureBuilder(demuxer, stream);
  const start = from * TIMESCALE;
  /** The last one up to `from`. Only the next one tells whether it is still shown then. */
  let shown: Picture | undefined;
  for await (const picture of decode(demuxer, stream, from)) {
    if (picture.time <= start) {
      shown = copy(picture, shown);
      continue;
    }
    if (shown) builder.add(shown);
    shown = undefined;
    builder.add(picture);
    if (builder.full) yield builder.take();
  }
  if (shown) builder.add(shown);
  const last = builder.finish();
  if (last) yield last;
}

function copy(picture: Picture, into: Picture | undefined): Picture {
  const planes = picture.planes.map((plane, i) => {
    const kept = into?.planes[i];
    if (kept?.length !== plane.length) return plane.slice();
    kept.set(plane);
    return kept;
  });
  return { ...picture, planes };
}

/** Moves to the last key frame up to `from` and returns it. In files that do not list them, a seek can end after it. */
async function findKey(demuxer: Demuxer, stream: number, from: number): Promise<Packet | undefined> {
  for (const back of STEPS_BACK) {
    const last = await demuxer.moveTo(stream, from - back) || back === STEPS_BACK[STEPS_BACK.length - 1];
    for (let packet; (packet = await demuxer.next(stream));) {
      const late = (Number.isNaN(packet.time) ? packet.decodeTime : packet.time) > from;
      if (late && !last) break;
      if (packet.key) return packet;
    }
    if (last) return undefined;
  }
}

async function* decode(demuxer: Demuxer, stream: number, from: number): AsyncGenerator<Picture> {
  const info = demuxer.info.streams.find(({ index }) => index === stream);
  const usual = TIMESCALE / (info?.type === 'video' && info.frameRate || 25);
  const decoders = await demuxer.decodersOf(stream);
  let first = await findKey(demuxer, stream, from);
  const decoder = new VideoDecoder(demuxer, decoders, stream);
  /** What AVI times are late by. They count packets, and a decoder that waits for later frames returns each one a packet late. */
  let late: number | undefined = demuxer.info.format === 'avi' ? undefined : 0;
  let last = NaN;
  /** Where the packets since the last picture begin. */
  let failing = NaN;
  try {
    for (let ended = false; !ended;) {
      const packet = first ?? await demuxer.next(stream);
      first = undefined;
      ended = !packet;
      let waits = true;
      for (const picture of decoder.decode(packet)) {
        waits = false;
        late ??= 0;
        // The last one of an AVI file has none.
        const time = Number.isNaN(picture.time) ? (Number.isNaN(last) ? from * TIMESCALE : last + usual) : picture.time * TIMESCALE - late;
        picture.time = Math.max(0, Math.round(time));
        failing = NaN;
        if (picture.time <= last) continue;
        last = picture.time;
        yield picture;
      }
      if (waits && !decoder.failed) late ??= usual;
      if (packet && decoder.failed) {
        const at = Number.isNaN(packet.time) ? packet.decodeTime : packet.time;
        if (Number.isNaN(failing)) failing = at;
        if (at - failing > MAX_DAMAGE) throw new PlaybackError('decode', 'decode', 'mkv');
      }
    }
    if (Number.isNaN(last) && !Number.isNaN(failing)) throw new PlaybackError('decode', 'decode', 'mkv');
  } finally {
    decoder.close();
  }
}

class VideoDecoder {
  /** Whether the last packet could not be decoded. */
  failed = false;
  private readonly decoder: number;

  constructor(private readonly demuxer: Demuxer, private readonly decoders: Decoders, stream: number) {
    this.decoder = decoders.module._lb_video_open(decoders.engine, stream);
    if (!this.decoder) throw new PlaybackError('video_codec', 'decode', 'mkv');
  }

  /** Decodes a packet, or returns what the decoder still holds when there is none. The times are in seconds. */
  *decode(packet: Packet | undefined): Generator<Picture> {
    const { decoder, demuxer, decoders: { module } } = this;
    this.failed = false;
    if (packet) {
      const to = module._lb_video_buffer(decoder, packet.size);
      // An empty packet stands for a picture that is the same as the last one.
      if (!to) return;
      module.HEAPU8.set(demuxer.module.HEAPU8.subarray(packet.data, packet.data + packet.size), to);
      this.failed = module._lb_video_send(decoder, packet.time, packet.decodeTime, packet.key ? 1 : 0) < 0;
    } else {
      module._lb_video_end(decoder);
    }
    for (let result; (result = module._lb_video_receive(decoder));) {
      if (result < 0) {
        this.failed ||= !!packet;
        return;
      }
      const [width, height, ...strides] = module.HEAP32.subarray((decoder + 8) >> 2, (decoder + 28) >> 2);
      const planes = strides.map((stride, i) => {
        const at = module.HEAP32[(decoder + 28 + i * 4) >> 2];
        return module.HEAPU8.subarray(at, at + stride * (i ? (height + 1) >> 1 : height));
      });
      yield { time: module.HEAPF64[decoder >> 3], width, height, strides, planes };
    }
  }

  close(): void {
    this.decoders.module._lb_video_close(this.decoder);
  }
}

class PictureBuilder {
  private readonly track: Mp4Track;
  private readonly usual: number;
  private readonly raw: RawH264;
  private pictures: Array<{ data: Uint8Array; time: number }> = [];
  private count = 0;

  constructor(demuxer: Demuxer, stream: number) {
    const info = demuxer.info.streams.find(({ index }) => index === stream);
    if (info?.type !== 'video' || !info.decoded) throw new RangeError(`No video to decode at index ${stream}`);
    const { width, height, decoded, frameRate } = info;
    this.track = { id: 1, type: 'video', timescale: TIMESCALE, entry: decoded.entry, width, height };
    this.usual = Math.round(TIMESCALE / (frameRate || 25));
    this.raw = new RawH264(width, height);
  }

  get full(): boolean {
    const { pictures } = this;
    const waiting = pictures.length - 1;
    return waiting > 0 && ((pictures[waiting].time - pictures[0].time) / TIMESCALE >= (this.count ? LENGTH : FIRST_LENGTH) ||
      waiting * this.raw.size >= MAX_BYTES);
  }

  add(picture: Picture): void {
    // The size of a stream is part of its header, and no file changes it on the way.
    if (picture.width !== this.raw.width || picture.height !== this.raw.height) throw new PlaybackError('decode', 'decode', 'mkv');
    this.pictures.push({ data: this.raw.write(picture), time: picture.time });
  }

  /** Everything but the last picture, which lasts until the next one. */
  take(): Fragment {
    const next = this.pictures.pop()!;
    const fragment = this.write(next.time);
    this.pictures = [next];
    return fragment;
  }

  /** What is left at the end of the media. */
  finish(): Fragment | undefined {
    const last = this.pictures[this.pictures.length - 1];
    return last && this.write(last.time + this.usual);
  }

  private write(end: number): Fragment {
    const { pictures, track } = this;
    const samples = pictures.map(({ data, time }, i): Mp4Sample => (
      { data, key: true, offset: 0, duration: (pictures[i + 1]?.time ?? end) - time }));
    const header = this.count ? undefined : writeHeader([track]);
    const fragment = writeFragment(++this.count, [{ track, time: pictures[0].time, samples }]);
    return {
      data: header ? concat([header, fragment]) : fragment,
      start: pictures[0].time / TIMESCALE,
      end: end / TIMESCALE,
      keys: pictures.map(({ time }) => time / TIMESCALE),
    };
  }
}

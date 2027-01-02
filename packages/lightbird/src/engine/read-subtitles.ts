import { PlaybackError } from '../utils/playback-error';
import type { Demuxer, Packet } from './demuxer';
import { isStyled } from './media-info';
import type { EmbeddedCue, SubtitlePicture, SubtitleScreen, VideoStreamInfo } from './protocol';

/** How far before the wanted time to look for cues that are still shown then. */
const LOOK_BACK = 10;
/** Used when the file does not say how long a cue is shown. */
const DEFAULT_DURATION = 5;
/** Seconds of the file without a cue after which an empty one is returned. */
const MAX_SILENCE = 5;

/** An empty cue shows that the file has been read up to its time. */
export async function* readSubtitles(demuxer: Demuxer, stream: number, from: number): AsyncGenerator<EmbeddedCue> {
  const info = demuxer.info.streams.find(({ index }) => index === stream);
  if (info?.type !== 'subtitle') throw new RangeError(`No subtitle stream at index ${stream}`);
  if (!info.text) {
    yield* readScreens(demuxer, stream, from);
    return;
  }
  const { guide } = demuxer;
  await demuxer.moveTo(stream, from - LOOK_BACK, guide);
  let reached = from;
  for (let packet; (packet = await demuxer.next(stream, guide));) {
    if (packet.stream !== stream) {
      if (!(packet.time - reached >= MAX_SILENCE)) continue;
      reached = packet.time;
      yield { startTime: reached, endTime: reached, text: '' };
      continue;
    }
    const endTime = packet.time + (packet.duration || DEFAULT_DURATION);
    if (!(endTime > from)) continue;
    const data = demuxer.module.HEAPU8.slice(packet.data, packet.data + packet.size);
    const text = cueText(data, info.codec);
    if (!text) continue;
    reached = Math.max(reached, packet.time);
    yield { startTime: packet.time, endTime, text, ...(isStyled(info.codec) && { event: new TextDecoder().decode(data) }) };
  }
}

/**
 * The same for subtitles that are pictures. Each screen lasts until the next one, which is often
 * empty. One that lasts long comes in several cues, so that it shows before its end has been read.
 */
async function* readScreens(demuxer: Demuxer, stream: number, from: number): AsyncGenerator<EmbeddedCue> {
  const { guide } = demuxer;
  const decoder = new ScreenDecoder(demuxer, stream);
  try {
    await demuxer.moveTo(stream, from - LOOK_BACK, guide);
    let shown: Screen | undefined;
    const showUntil = function* (time: number): Generator<EmbeddedCue> {
      if (!shown) return;
      const { start, end, screen } = shown;
      const endTime = Math.min(time, end);
      if (!(endTime > start)) return;
      if (endTime > from) yield { startTime: start, endTime, text: '', screen: copy(screen) };
      shown = endTime < end ? { ...shown, start: endTime } : undefined;
    };
    let reached = from;
    for (let packet; (packet = await demuxer.next(stream, guide));) {
      const { time } = packet;
      if (packet.stream === stream) {
        const next = decoder.decode(packet);
        if (!next) continue;
        yield* showUntil(next.start);
        shown = next.screen.pictures.length ? next : undefined;
        reached = Math.max(reached, next.start);
      } else if (time - reached >= MAX_SILENCE || (shown && time >= shown.end)) {
        if (shown) yield* showUntil(time);
        else yield { startTime: time, endTime: time, text: '' };
        reached = Math.max(reached, time);
      }
    }
    if (shown) yield* showUntil(Math.max(demuxer.info.duration ?? 0, shown.start + DEFAULT_DURATION));
  } finally {
    decoder.close();
  }
}

interface Screen {
  start: number;
  /** Infinity when only the next screen ends it. */
  end: number;
  screen: SubtitleScreen;
}

/** The arrays of a cue leave the worker for good. */
const copy = ({ pictures, ...size }: SubtitleScreen): SubtitleScreen => ({
  ...size, pictures: pictures.map((picture) => ({ ...picture, pixels: picture.pixels.slice(), colours: picture.colours.slice() })),
});

class ScreenDecoder {
  private readonly decoder: number;
  /** Of the video, for a DVD, which does not say how large its screens are. */
  private readonly size: { width: number; height: number } | undefined;

  constructor(private readonly demuxer: Demuxer, stream: number) {
    const { module, engine, info } = demuxer;
    this.decoder = module._lb_subtitle_open?.(engine, stream) ?? 0;
    if (!this.decoder) throw new PlaybackError('unsupported', 'decode', 'mkv');
    this.size = info.streams.find((other) => other.type === 'video' && !other.attachedPicture) as VideoStreamInfo | undefined;
  }

  /** The screen that is complete with this packet. A damaged packet is left out. */
  decode(packet: Packet): Screen | undefined {
    const { decoder, demuxer: { module }, size } = this;
    const to = module._lb_subtitle_buffer!(decoder, packet.size);
    if (!to) return undefined;
    module.HEAPU8.copyWithin(to, packet.data, packet.data + packet.size);
    if (module._lb_subtitle_send!(decoder, packet.time) !== 1) return undefined;
    const [start, end] = module.HEAPF64.subarray(decoder >> 3, (decoder >> 3) + 2);
    if (Number.isNaN(start)) return undefined;
    const [width, height, count] = module.HEAP32.subarray((decoder + 16) >> 2, (decoder + 28) >> 2);
    const pictures = Array.from({ length: count }, (_, i) => this.picture(i)).filter(({ pixels }) => pixels.length);
    return {
      start,
      end: Number.isNaN(end) ? Infinity : end,
      screen: { width: width || size?.width || 720, height: height || size?.height || 576, pictures },
    };
  }

  private picture(index: number): SubtitlePicture {
    const { HEAP32, HEAPU8, _lb_subtitle_picture } = this.demuxer.module;
    const at = _lb_subtitle_picture!(this.decoder, index) >> 2;
    const [x, y, width, height, stride, from, palette] = HEAP32.subarray(at, at + 7);
    const pixels = new Uint8Array(width * height);
    for (let line = 0; line < height; line++) {
      pixels.set(HEAPU8.subarray(from + line * stride, from + line * stride + width), line * width);
    }
    const colours = HEAPU8.slice(palette, palette + 1024);
    // From blue, green, red to the order of a canvas.
    for (let i = 0; i < colours.length; i += 4) [colours[i], colours[i + 2]] = [colours[i + 2], colours[i]];
    return { x, y, width, height, pixels, colours };
  }

  close(): void {
    this.demuxer.module._lb_subtitle_close!(this.decoder);
  }
}

/** The text of one subtitle packet. Keeps tags such as `<i>`, which WebVTT has too. */
export function cueText(data: Uint8Array, codec: string): string {
  let bytes = data;
  // The text of an MP4 cue comes after its length. Styles follow it.
  if (codec === 'mov_text') bytes = data.subarray(2, 2 + (data[0] << 8 | data[1]));
  let text = new TextDecoder().decode(bytes);
  if (isStyled(codec)) {
    // ReadOrder, Layer, Style, Name, MarginL, MarginR, MarginV, Effect, Text
    text = text.split(',').slice(8).join(',');
    if (/\{[^}]*\\p[1-9]/.test(text)) return ''; // a drawing
    text = text.replace(/\{[^}]*\}/g, '').replace(/\\N/g, '\n').replace(/\\n/g, ' ').replace(/\\h/g, '\u00a0');
  }
  // A blank line would end the cue.
  return text.replace(/\{\\[^}]*\}/g, '').replace(/\0/g, '').replace(/\r\n?/g, '\n').replace(/\n{2,}/g, '\n').trim();
}

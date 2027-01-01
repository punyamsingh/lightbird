import { PlaybackError } from '../utils/playback-error';
import type { Demuxer } from './demuxer';
import { isStyled } from './media-info';
import type { EmbeddedCue } from './protocol';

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
  if (!info.text) throw new PlaybackError('unsupported', 'decode', 'mkv');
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

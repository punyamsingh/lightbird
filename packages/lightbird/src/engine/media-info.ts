import type { Colours } from './colour-box';
import { mp4Codec, type CodecSource } from './mp4-codec';
import type { PixelShape } from './pixel-shape';
import { RawH264 } from './raw-h264';
import type { MediaInfo, StreamInfo } from './protocol';

/** The JSON of lb_describe. Unknown values are left out. */
interface Description {
  format: string;
  duration?: number;
  start?: number;
  streams: Array<Colours & {
    index: number;
    type: string;
    codec: string;
    profileName?: string;
    language?: string;
    title?: string;
    duration?: number;
    default: boolean;
    forced: boolean;
    attachedPicture: boolean;
    width?: number;
    height?: number;
    frameRate?: number;
    /** Of one pixel, as the packets or the file have it. */
    pixelShape?: PixelShape;
    channels?: number;
    sampleRate?: number;
    decodable?: boolean;
    layout?: string;
    /** Where the codec's own header is in the memory of the engine. */
    extradata: number;
    extradataSize: number;
  }>;
  chapters: Array<{ start?: number; end?: number; title?: string }>;
}

const TEXT_SUBTITLES = new Set(['subrip', 'srt', 'text', 'ass', 'ssa', 'webvtt', 'mov_text']);

export const isStyled = (codec: string) => codec === 'ass' || codec === 'ssa';

/** `memory` is that of the engine the JSON comes from. `hasAddon` tells whether an add-on decodes what the engine does not. */
export function parseMediaInfo(
  json: string, memory: Uint8Array, shapes: Array<PixelShape | undefined> = [], hasAddon: (codec: string) => boolean = () => false,
): MediaInfo {
  const media = JSON.parse(json) as Description;
  for (const stream of media.streams) stream.decodable ||= hasAddon(stream.codec);
  const videos = media.streams.filter(({ type }) => type === 'video');
  // Matroska says more than FFmpeg passes on.
  const shape = (stream: Description['streams'][number]) =>
    media.format.includes('matroska') ? shapes[videos.indexOf(stream)] : stream.pixelShape;
  return {
    format: media.format,
    duration: media.duration,
    startTime: media.start ?? 0,
    streams: media.streams.map((stream) => toStream(stream, shape(stream), memory)),
    chapters: media.chapters.map(({ start = 0, end, title }, index, all) => ({
      index,
      title: title?.trim() || `Chapter ${index + 1}`,
      startTime: start,
      endTime: end ?? all[index + 1]?.start ?? media.duration ?? start,
    })),
  };
}

function decodedForm(stream: CodecSource & { frameRate?: number }, width: number, height: number) {
  const raw = new RawH264(width, height);
  return { ...mp4Codec({ ...stream, codec: 'h264' }, raw.setup)!, bytesPerSecond: raw.size * (stream.frameRate || 25) };
}

function toStream(stream: Description['streams'][number], pixelShape: PixelShape | undefined, memory: Uint8Array): StreamInfo {
  const setup = memory.slice(stream.extradata, stream.extradata + stream.extradataSize);
  const mp4 = mp4Codec({ ...stream, pixelShape }, setup);
  const base = {
    index: stream.index,
    codec: stream.codec,
    profile: stream.profileName,
    language: stream.language,
    title: stream.title,
    duration: stream.duration,
    default: stream.default,
    forced: stream.forced,
    ...(mp4 && { mp4 }),
  };
  switch (stream.type) {
    case 'video':
      return {
        ...base,
        type: 'video',
        width: stream.width ?? 0,
        height: stream.height ?? 0,
        frameRate: stream.frameRate,
        attachedPicture: stream.attachedPicture,
        ...(!mp4 && stream.decodable && stream.width && stream.height && !stream.attachedPicture && {
          decoded: decodedForm({ ...stream, pixelShape: pixelShape ?? stream.pixelShape }, stream.width, stream.height),
        }),
      };
    case 'audio':
      return {
        ...base,
        type: 'audio',
        channels: stream.channels ?? 0,
        layout: stream.layout ?? '',
        sampleRate: stream.sampleRate ?? 0,
        decodable: stream.decodable ?? false,
      };
    case 'subtitle':
      return {
        ...base,
        type: 'subtitle',
        text: TEXT_SUBTITLES.has(stream.codec),
        ...(stream.decodable && { decodable: true }),
        ...(isStyled(stream.codec) && {
          header: new TextDecoder().decode(setup),
        }),
      };
    default:
      return { ...base, type: 'other' };
  }
}

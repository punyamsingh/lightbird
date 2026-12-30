import type { MediaInfo, StreamInfo } from './protocol';

/** The JSON of lb_describe. Unknown values are left out. */
interface Description {
  format: string;
  duration?: number;
  start?: number;
  streams: Array<{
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
    channels?: number;
    sampleRate?: number;
    decodable?: boolean;
    layout?: string;
  }>;
  chapters: Array<{ start?: number; end?: number; title?: string }>;
}

const TEXT_SUBTITLES = new Set(['subrip', 'srt', 'text', 'ass', 'ssa', 'webvtt', 'mov_text']);

export function parseMediaInfo(json: string): MediaInfo {
  const media = JSON.parse(json) as Description;
  return {
    format: media.format,
    duration: media.duration,
    startTime: media.start ?? 0,
    streams: media.streams.map(toStream),
    chapters: media.chapters.map(({ start = 0, end, title }, index, all) => ({
      index,
      title: title?.trim() || `Chapter ${index + 1}`,
      startTime: start,
      endTime: end ?? all[index + 1]?.start ?? media.duration ?? start,
    })),
  };
}

function toStream(stream: Description['streams'][number]): StreamInfo {
  const base = {
    index: stream.index,
    codec: stream.codec,
    profile: stream.profileName,
    language: stream.language,
    title: stream.title,
    duration: stream.duration,
    default: stream.default,
    forced: stream.forced,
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
      return { ...base, type: 'subtitle', text: TEXT_SUBTITLES.has(stream.codec) };
    default:
      return { ...base, type: 'other' };
  }
}

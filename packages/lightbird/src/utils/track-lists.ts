import type { AudioStreamInfo, SubtitleStreamInfo } from '../engine/protocol';
import type { AudioTrack, Subtitle } from '../types';
import { getLanguageName } from './language-names';

export interface TrackInfo {
  index: number;
  type: 'video' | 'audio' | 'subtitle';
  codec: string;
  lang?: string;
  title?: string;
  /** Matroska "forced" disposition — VLC marks these in the subtitle menu. */
  forced?: boolean;
  /** Matroska "default" disposition — the track FFmpeg auto-selects. */
  default?: boolean;
  /** Whether the styles of an ASS or SSA track can be drawn. */
  styled?: boolean;
  /** Whether the engine reads a subtitle that is pictures. */
  decodable?: boolean;
}

const PICTURE_SUBTITLES = /^(hdmv_pgs|dvd|dvb|xsub)/;

/**
 * Build a VLC-style track label: the embedded track name (verbatim) or a
 * "Track N" fallback, suffixed with the full language name in brackets and a
 * "[Forced]" marker when set — e.g. "Commentary - [English]" or
 * "Track 2 - [Japanese] [Forced]".
 */
function formatTrackName(index: number, t: TrackInfo): string {
  let label = t.title?.trim() || `Track ${index + 1}`;
  const langName = getLanguageName(t.lang);
  if (langName) label += ` - [${langName}]`;
  if (t.forced) label += ' [Forced]';
  return label;
}

/** The engine's streams of one type, in the shape that the FFmpeg log is parsed into. */
export function toTrackInfo(streams: Array<AudioStreamInfo | SubtitleStreamInfo>): TrackInfo[] {
  return streams.map((stream, index) => {
    const { type, codec, language, title, forced, default: isDefault } = stream;
    return {
      index, type, codec, lang: language, title, forced, default: isDefault,
      styled: stream.type === 'subtitle' && stream.header !== undefined,
      decodable: stream.decodable,
    };
  });
}

/** Map parsed audio streams to AudioTrack metadata (VLC-style names). */
export function buildAudioTracks(tracks: TrackInfo[]): AudioTrack[] {
  return tracks.map((t, i) => ({
    id: String(i),
    name: formatTrackName(i, t),
    lang: t.lang ?? 'unknown',
  }));
}

/**
 * Map parsed subtitle streams to Subtitle metadata (VLC-style names) and
 * (re)populate the id→ffmpeg-stream-index map used for extraction.
 */
export function buildSubtitleTracks(
  tracks: TrackInfo[],
  trackMap: Map<string, number>,
): Subtitle[] {
  trackMap.clear();
  return tracks.map((t, i) => {
    const id = String(i);
    trackMap.set(id, i);
    return {
      id,
      name: formatTrackName(i, t),
      lang: t.lang ?? 'unknown',
      type: 'embedded' as const,
      ...(t.styled && { format: 'ass' as const }),
      ...(PICTURE_SUBTITLES.test(t.codec) && (t.decodable ? { picture: true } : { supported: false })),
    };
  });
}

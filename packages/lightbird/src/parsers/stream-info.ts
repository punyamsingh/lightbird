import { firstInputDescription, streamHeader } from './ffmpeg-log';
import type { TrackInfo } from '../utils/track-lists';

/**
 * Lists the streams of the input file. A track's `index` is the N in FFmpeg's
 * `0:a:N` / `0:s:N` stream specifiers.
 */
export function parseStreamInfo(logs: string): {
  videoTracks: TrackInfo[];
  audioTracks: TrackInfo[];
  subtitleTracks: TrackInfo[];
} {
  const videoTracks: TrackInfo[] = [];
  const audioTracks: TrackInfo[] = [];
  const subtitleTracks: TrackInfo[] = [];

  // FFmpeg prints a stream's title on an indented `title : …` line *below* the
  // `Stream #…` line (inside its `Metadata:` block), so we track the current
  // stream across lines and attach metadata to it as we go — mirroring how VLC
  // reads the Matroska track Name element.
  let current: TrackInfo | null = null;

  const lines = firstInputDescription(logs).split('\n');
  for (const line of lines) {
    // Any new stream header ends the previous stream's metadata block — including
    // non-media streams we don't track (e.g. Attachment/font streams), so their
    // `title :` lines can't leak onto the last untitled media track.
    if (/^\s*Stream #\d+:\d+/.test(line)) {
      current = null;
    }

    const streamMatch = streamHeader.exec(line);

    if (streamMatch) {
      const [, lang, type, rest] = streamMatch;
      // Codec is the first token after the type; the remainder may carry
      // dispositions like "(default) (forced)".
      const codec = rest.trim().split(/[\s,]/)[0];
      const forced = /\(forced\)/i.test(rest);
      const isDefault = /\(default\)/i.test(rest);
      const t = type.toLowerCase();
      const bucket =
        t === 'video' ? videoTracks : t === 'audio' ? audioTracks : subtitleTracks;

      current = {
        index: bucket.length,
        type: t as TrackInfo['type'],
        codec,
        lang,
        forced,
        default: isDefault,
      };
      bucket.push(current);
      continue;
    }

    // Chapter/program metadata blocks follow the streams — stop attaching their
    // titles to the last stream we saw.
    if (/^\s*(Chapter #|Program )/i.test(line)) {
      current = null;
      continue;
    }

    // Attach the first `title : …` line of the current stream's metadata block.
    // Keep the full value (VLC shows the whole track name; commas are allowed).
    if (current && current.title === undefined) {
      const titleMatch = line.match(/^\s*title\s*:\s*(.+)$/i);
      if (titleMatch) {
        current.title = titleMatch[1].trim();
      }
    }
  }

  return { videoTracks, audioTracks, subtitleTracks };
}

/** Whether FFmpeg's log about a file lists audio and no video. */
export function hasOnlyAudio(logs: string): boolean {
  const { audioTracks, videoTracks } = parseStreamInfo(logs);
  const hasVideoHeader = /^[ \t]*Stream #\d+:\d+[^\r\n]*?:[ \t]*Video:/im.test(firstInputDescription(logs));
  return audioTracks.length > 0 && !videoTracks.length && !hasVideoHeader;
}

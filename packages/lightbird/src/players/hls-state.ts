import type Hls from 'hls.js';
import type { AudioTrack, QualityLevel, VideoMetadata } from '../types';
import { parseHlsCodec } from '../utils/stream-codec';
import type { LiveWindow } from '../utils/live-window';

export { seekInWindow } from '../utils/live-window';

/** `HTMLMediaElement.audioTracks`, which Safari has and TypeScript's DOM types lack. */
export type NativeAudioTracks = EventTarget & ArrayLike<{ label: string; language: string; enabled: boolean }>;

export function hlsAudioTracks(hls: Hls | null, native?: NativeAudioTracks): AudioTrack[] {
  if (!hls) {
    return Array.from(native ?? [], ({ label, language }, index) => ({
      id: String(index),
      name: label || language || `Track ${index + 1}`,
      lang: language || 'unknown',
    }));
  }
  return hls.audioTracks.map(({ id, name, lang }) => ({ id: String(id), name, lang: lang || 'unknown' }));
}

export function hlsQualityLevels(hls: Hls): QualityLevel[] {
  return hls.levels.map(({ name, height, bitrate }, index) => ({
    index,
    height,
    bitrate,
    name: name || (height > 0 ? `${height}p` : `Level ${index + 1}`),
  }));
}

/** What the info panel shows, from the rendition that plays. Nothing before the manifest is there. */
export function hlsMetadata(hls: Hls): Partial<VideoMetadata> {
  const levels = hls.levels ?? [];
  // During ABR `currentLevel` is the live level (>= 0); guard the rare -1.
  const activeIndex =
    hls.currentLevel >= 0 && hls.currentLevel < levels.length ? hls.currentLevel : 0;
  const active = levels[activeIndex];

  return {
    container: 'HLS',
    videoCodec: parseHlsCodec(active?.videoCodec),
    videoBitrate: active?.bitrate ?? null,
    streamRenditions: levels.length,
    audioTracks: (hls.audioTracks ?? []).map((track, index) => ({
      index,
      codec: track.audioCodec ?? null,
      channels: null,
      sampleRate: null,
      language: track.lang ?? null,
      bitrate: null,
    })),
  };
}

/** The latest live seek window. Without hls.js, the browser plays the stream. An ended EVENT playlist is a recording. */
export function hlsLiveWindow(video: HTMLMediaElement, hls: Hls | null): LiveWindow | null {
  const details = hls?.latestLevelDetails;
  if (!(details?.live ?? (!hls && video.duration === Infinity))) return null;

  const ranges = video.seekable;
  const index = ranges.length - 1;
  const start = index >= 0 ? Math.max(ranges.start(index), details?.fragmentStart ?? 0) : 0;
  const edge = index >= 0 ? Math.max(start, Math.min(ranges.end(index), details?.edge ?? Infinity)) : start;
  const sync = hls?.liveSyncPosition;
  const target = Math.min(edge, Math.max(start, sync ?? edge - 0.05));
  // A bare live feed may expose the few segments needed for startup.
  const minimumWindow = 3 * (details?.targetduration ?? 1);
  return { kind: details ? (details.type === 'EVENT' ? 'event' : 'live') : 'unknown', start, edge, target,
    canSeek: edge - start >= minimumWindow };
}

/** Calls back when the tracks, the quality or the metadata change, until the signal or hls.js ends it. */
export function watchHls(
  video: HTMLVideoElement,
  hls: Hls | null,
  events: typeof Hls.Events,
  audioTracks: EventTarget | undefined,
  signal: AbortSignal,
  notify: () => void,
): void {
  for (const list of [audioTracks, video.textTracks]) {
    ['addtrack', 'removetrack', 'change'].forEach(name => list?.addEventListener?.(name, notify, { signal }));
  }
  if (!hls) {
    ['durationchange', 'loadedmetadata', 'progress'].forEach(name => video.addEventListener(name, notify, { signal }));
    return;
  }
  [
    events.MANIFEST_PARSED,
    events.LEVELS_UPDATED,
    events.LEVEL_UPDATED,
    events.LEVEL_SWITCHED,
    events.AUDIO_TRACKS_UPDATED,
    // hls.js picks the track of a new audio group only after AUDIO_TRACKS_UPDATED.
    events.AUDIO_TRACK_SWITCHING,
    events.SUBTITLE_TRACKS_UPDATED,
    events.SUBTITLE_TRACK_SWITCH,
  ].forEach(event => hls.on(event, notify));
}

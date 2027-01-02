import type { Chapter, SubtitleCue } from '../types';
import type { PlaybackAsset, PlaybackErrorCode, PlaybackStage } from '../utils/playback-error';
import type { PcmChunk } from './pcm';

interface StreamBase {
  /** Position in the file, across all types. */
  index: number;
  /** FFmpeg's name, such as `eac3`. */
  codec: string;
  profile?: string;
  /** As written in the file. */
  language?: string;
  title?: string;
  duration?: number;
  default: boolean;
  forced: boolean;
}

export interface VideoStreamInfo extends StreamBase {
  type: 'video';
  width: number;
  height: number;
  frameRate?: number;
  /** A cover image, not a video. */
  attachedPicture: boolean;
}

export interface AudioStreamInfo extends StreamBase {
  type: 'audio';
  channels: number;
  /** FFmpeg's name, such as `5.1(side)`. */
  layout: string;
  sampleRate: number;
  /** Whether the engine has a decoder for it. */
  decodable: boolean;
}

export interface SubtitleStreamInfo extends StreamBase {
  type: 'subtitle';
  /** `false` for subtitles stored as pictures, which have no cues to read. */
  text: boolean;
  /** The script of an ASS or SSA track up to its events, with the styles. */
  header?: string;
}

export interface OtherStreamInfo extends StreamBase {
  type: 'other';
}

export type StreamInfo = VideoStreamInfo | AudioStreamInfo | SubtitleStreamInfo | OtherStreamInfo;

export interface MediaInfo {
  /** FFmpeg's name, such as `matroska,webm`. */
  format: string;
  duration?: number;
  /** Time of the first sample. All times count from zero, not from here. */
  startTime: number;
  streams: StreamInfo[];
  chapters: Chapter[];
}

/** A cue with its plain text, and how an ASS or SSA track stores it. */
export interface EmbeddedCue extends SubtitleCue {
  /** ReadOrder, Layer, Style, Name, MarginL, MarginR, MarginV, Effect, Text */
  event?: string;
}

/** What each kind of read returns, one message per item. */
export interface ReadItems {
  audio: PcmChunk;
  subtitles: EmbeddedCue;
}
export type ReadKind = keyof ReadItems;

/**
 * How much can wait to be taken before the worker stops reading: a number of items, or
 * items whose times lie this many seconds apart. Cues of one moment can be many, and cues
 * far apart take a lot of file to read.
 */
export const WINDOW: Record<ReadKind, { items: number; seconds: number }> = {
  audio: { items: 4, seconds: Infinity },
  subtitles: { items: 64, seconds: 5 },
};

export type EngineRequest =
  /** With only a size, the worker asks for the bytes. */
  | { type: 'open'; file: Blob | { size: number }; baseURL: string }
  /** Answers `ask`. Without data the read has failed. */
  | { type: 'bytes'; id: number; data?: Uint8Array }
  /** The caller first cancels an earlier read of the same kind and stream. */
  | { type: 'read'; id: number; kind: ReadKind; stream: number; from: number }
  | { type: 'take'; id: number }
  | { type: 'cancel'; id: number };

export interface Failure {
  code: PlaybackErrorCode;
  stage: PlaybackStage;
  asset?: PlaybackAsset;
}

export type EngineResponse =
  | { type: 'opened'; info: MediaInfo }
  | { type: 'open-failed'; failure: Failure }
  | { type: 'ask'; id: number; offset: number; length: number }
  /** The bytes that were asked for are no longer wanted. */
  | { type: 'drop'; id: number }
  | { type: 'item'; id: number; item: PcmChunk | EmbeddedCue }
  /** Follows the last item. */
  | { type: 'end'; id: number; failure?: Failure };

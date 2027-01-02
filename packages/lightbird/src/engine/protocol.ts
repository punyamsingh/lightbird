import type { Chapter, SubtitleCue } from '../types';
import type { PlaybackAsset, PlaybackErrorCode, PlaybackStage } from '../utils/playback-error';
import type { Mp4Codec } from './mp4-codec';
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
  /** Set when the browser may be able to play the stream from an MP4 file. */
  mp4?: Mp4Codec;
}

export interface VideoStreamInfo extends StreamBase {
  type: 'video';
  width: number;
  height: number;
  frameRate?: number;
  /** A cover image, not a video. */
  attachedPicture: boolean;
  /** Set when the engine decodes it, as no browser does: the form in which the browser gets the pictures. */
  decoded?: Mp4Codec & { bytesPerSecond: number };
}

export interface AudioStreamInfo extends StreamBase {
  type: 'audio';
  channels: number;
  /** FFmpeg's name, such as `5.1(side)`. */
  layout: string;
  sampleRate: number;
  /** Whether the engine or an add-on has a decoder for it. */
  decodable: boolean;
}

export interface SubtitleStreamInfo extends StreamBase {
  type: 'subtitle';
  /** `false` for subtitles stored as pictures, whose cues have a screen and no text. */
  text: boolean;
  /** Whether the engine reads the pictures. Older engines do not. */
  decodable?: boolean;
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

/** A part of a screen of subtitles. */
export interface SubtitlePicture {
  x: number;
  y: number;
  width: number;
  height: number;
  /** One byte for each, which counts into `colours`. */
  pixels: Uint8Array;
  /** 256 times red, green, blue and alpha. */
  colours: Uint8Array;
}

/** What a picture subtitle shows at one time. */
export interface SubtitleScreen {
  /** The size that the positions are for. It can differ from that of the video. */
  width: number;
  height: number;
  pictures: SubtitlePicture[];
}

/** A cue with its plain text, and how an ASS or SSA track stores it. */
export interface EmbeddedCue extends SubtitleCue {
  /** ReadOrder, Layer, Style, Name, MarginL, MarginR, MarginV, Effect, Text */
  event?: string;
  /** Of a picture subtitle, which has no text. */
  screen?: SubtitleScreen;
}

/** A piece of an MP4 file. The first of a read starts with the header. Times in seconds. */
export interface Fragment {
  data: Uint8Array;
  start: number;
  end: number;
  /** The frames at which decoding can start. */
  keys: number[];
}

/** What each kind of read returns, one message per item. */
export interface ReadItems {
  audio: PcmChunk;
  subtitles: EmbeddedCue;
  fragments: Fragment;
  /** Fragments without sound, for pictures of other moments than the one that plays. */
  preview: Fragment;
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
  fragments: { items: 2, seconds: Infinity },
  preview: { items: 1, seconds: Infinity },
};

export type EngineRequest =
  /** With only a size, the worker asks for the bytes. */
  | { type: 'open'; file: Blob | { size: number; cacheBytes?: number }; baseURL: string }
  /** Answers `ask`. Without data the read has failed. */
  | { type: 'bytes'; id: number; data?: Uint8Array }
  /** The caller first cancels an earlier read of the same kind and stream. */
  | { type: 'read'; id: number; kind: ReadKind; stream: number; from: number; audio?: number }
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
  | { type: 'item'; id: number; item: ReadItems[ReadKind] }
  /** Follows the last item. */
  | { type: 'end'; id: number; failure?: Failure };

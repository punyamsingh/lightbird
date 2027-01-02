import { parseMediaError, type ParsedMediaError } from './media-error';

export type PlaybackBackend = 'native' | 'hls' | 'dash' | 'mkv';
export type PlaybackStage = 'source' | 'manifest' | 'worker' | 'decode' | 'playback';

const failures = {
  aborted: ['aborted', 'Playback was aborted.', false],
  unavailable: ['network', 'Media is unavailable. Check the source and try again.', true],
  authorization: ['network', 'Media access expired or was denied. Open a fresh authorized link.', false],
  cors: ['network', 'The media server refused this page. Its CORS settings must allow the site, its headers and its credentials.', false],
  unreadable: ['network', 'The media could not be read. The server may be down, or its CORS settings may refuse this page.', true],
  redirect_blocked: ['network', 'The media address redirects, which the request policy does not allow. Use the final address.', false],
  headers_unsupported: ['unsupported', 'The browser cannot send custom headers for this media. Use cookies or a signed address.', false],
  corrupt: ['decode', 'The media could not be read. Try a different copy.', false],
  unsupported: ['unsupported', 'This format is not supported by your browser.', false],
  video_codec: ['decode', 'This video could not be displayed. Try a version encoded as H.264 MP4.', false],
  audio_codec: ['decode', 'The audio codec could not be decoded. Try a different audio track or encode.', false],
  worker_asset: ['unknown', 'The media conversion engine could not load. Check that its FFmpeg assets are available.', true],
  decode: ['decode', 'The media could not be decoded. Try a different copy or encode.', false],
  unknown: ['unknown', 'Playback failed. Try loading the media again.', true],
} as const;

export type PlaybackErrorCode = keyof typeof failures;

/** A file of the asset folder that kept the media engine or FFmpeg from starting. */
export interface PlaybackAsset {
  file: 'engine.mjs' | 'engine.wasm' | 'wmv.mjs' | 'wmv.wasm' | 'ffmpeg-core.js' | 'ffmpeg-core.wasm';
  /**
   * `missing`: it could not be downloaded. `mismatched`: it does not fit the other files or
   * this version of the package.
   */
  problem: 'missing' | 'mismatched';
  /** What to do about it. */
  message: string;
}

/** Safe to serialize. Contains only fixed messages and allowlisted metadata. */
export interface PlaybackErrorDetail extends ParsedMediaError {
  code: PlaybackErrorCode;
  stage: PlaybackStage;
  backend: PlaybackBackend;
  httpStatus?: number;
  /** Set for a `worker_asset` error when the file is known. */
  asset?: PlaybackAsset;
}

export class PlaybackError extends Error {
  readonly detail: PlaybackErrorDetail;

  constructor(code: PlaybackErrorCode, stage: PlaybackStage, backend: PlaybackBackend, status?: number, asset?: PlaybackAsset) {
    const [type, text, retryable] = failures[code];
    const message = asset?.message ?? text;
    const httpStatus = status !== undefined && Number.isInteger(status) && status >= 100 && status <= 599
      ? status : undefined;
    super(httpStatus === undefined ? message : `${message} (HTTP ${httpStatus})`);
    this.name = 'PlaybackError';
    this.detail = { code, stage, backend, message: this.message, type, retryable,
      recoverable: retryable || code === 'aborted', httpStatus, asset };
  }
}

export function playbackRequestError(stage: 'source' | 'manifest', backend: PlaybackBackend, status?: number): PlaybackError {
  return new PlaybackError(status === 401 || status === 403 ? 'authorization' : 'unavailable', stage, backend, status);
}

export function describePlaybackError(error: unknown, stage: PlaybackStage, backend: PlaybackBackend): PlaybackErrorDetail {
  // By name as well: each entry point of the package has its own copy of the class.
  if (error instanceof PlaybackError || (error as Error | null)?.name === 'PlaybackError') {
    return (error as PlaybackError).detail;
  }
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'CancellationError')) {
    return new PlaybackError('aborted', stage, backend).detail;
  }
  return new PlaybackError('unknown', stage, backend).detail;
}

export function describeNativePlaybackError(error: MediaError, backend: PlaybackBackend = 'native'): PlaybackErrorDetail {
  const { type } = parseMediaError(error);
  const code = type === 'network' ? 'unavailable' : type;
  return new PlaybackError(code, type === 'decode' ? 'decode' : 'playback', backend).detail;
}

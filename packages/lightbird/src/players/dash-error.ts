import shaka from 'shaka-player/dist/shaka-player.dash-es2021.js';
import { describePlaybackError, PlaybackError, playbackRequestError, type PlaybackErrorDetail } from '../utils/playback-error';

const { Category, Code, Severity } = shaka.util.Error;

/** An error of Shaka, whose own types say nothing about its fields. */
export interface DashFailure {
  category: number;
  code: number;
  /** Shaka goes on by itself. */
  recoverable: boolean;
  /** The failed request was for the manifest, or the manifest itself is wrong. */
  manifest: boolean;
  /** How the server answered the failed request. */
  status?: number;
  /** What the request policy found out about its own request. */
  policy?: PlaybackErrorDetail;
}

/** Reads an error of Shaka. Returns `null` for any other value. */
export function readDashError(error: unknown): DashFailure | null {
  if (!(error instanceof shaka.util.Error)) return null;
  const fields: { category: unknown; code: unknown; severity: unknown; data: unknown } = error;
  const { category, code, severity } = fields;
  if (typeof category !== 'number' || typeof code !== 'number') return null;
  const data: unknown[] = Array.isArray(fields.data) ? fields.data : [];
  // The address comes first, and then what depends on the error.
  const answered = code === Code.BAD_HTTP_STATUS;
  const status = answered ? data[1] : undefined;
  return {
    category,
    code,
    recoverable: severity === Severity.RECOVERABLE,
    manifest: category === Category.NETWORK
      ? data[answered ? 4 : data.length - 1] === shaka.net.NetworkingEngine.RequestType.MANIFEST
      : category === Category.MANIFEST,
    status: typeof status === 'number' ? status : undefined,
    policy: data.find(item => item instanceof PlaybackError)?.detail,
  };
}

/** Whether the server refuses the address, so that trying again does not help. */
export const isAccessError = ({ policy, status }: DashFailure): boolean =>
  policy ? !policy.retryable : status === 401 || status === 403 || status === 410;

const UNSUPPORTED: readonly number[] = [
  Code.CONTENT_UNSUPPORTED_BY_BROWSER, Code.RESTRICTIONS_CANNOT_BE_MET, Code.DASH_UNSUPPORTED_CONTAINER,
  Code.DASH_NO_COMMON_KEY_SYSTEM, Code.DASH_UNSUPPORTED_XLINK_ACTUATE, Code.DASH_UNSUPPORTED_ESSENTIAL_PROPERTY,
];

/** `error` is used when `failure` is not an error of Shaka. */
export function describeDashError(failure: DashFailure | null, error: unknown): PlaybackErrorDetail {
  if (failure?.policy) return failure.policy;
  switch (failure?.category) {
    case Category.NETWORK:
      return playbackRequestError(failure.manifest ? 'manifest' : 'source', 'dash', failure.status).detail;
    case Category.DRM:
      return new PlaybackError('unsupported', 'manifest', 'dash').detail;
    case Category.MANIFEST:
      return new PlaybackError(UNSUPPORTED.includes(failure.code) ? 'unsupported' : 'corrupt', 'manifest', 'dash').detail;
    case Category.MEDIA:
      return new PlaybackError('decode', 'decode', 'dash').detail;
    default:
      return describePlaybackError(error, 'playback', 'dash');
  }
}

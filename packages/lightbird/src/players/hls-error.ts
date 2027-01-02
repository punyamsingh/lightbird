import Hls, { type ErrorData } from 'hls.js';
import { PlaybackError, type PlaybackErrorCode, type PlaybackStage } from '../utils/playback-error';

export function classifyHlsError(data: ErrorData): { code?: PlaybackErrorCode; stage: PlaybackStage; status?: number } {
  const stage = data.details.startsWith('manifest') ? 'manifest' : 'source';
  const status = data.response?.code;

  // What the request policy loader found out about its own request.
  if (data.networkDetails instanceof PlaybackError) {
    const { code, httpStatus } = data.networkDetails.detail;
    return httpStatus === undefined ? { code, stage } : { stage, status: httpStatus };
  }
  if (status !== undefined && status >= 400) return { stage, status };
  if (data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR) return { code: 'corrupt', stage: 'manifest' };
  if (data.details === Hls.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR) {
    return { code: 'unsupported', stage: 'manifest' };
  }
  if (data.details === Hls.ErrorDetails.BUFFER_INCOMPATIBLE_CODECS_ERROR) {
    return { code: 'unsupported', stage: 'decode' };
  }
  if (data.type === Hls.ErrorTypes.NETWORK_ERROR) return { stage };
  return { code: 'decode', stage: 'decode' };
}

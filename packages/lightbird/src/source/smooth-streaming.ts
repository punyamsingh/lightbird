import { PlaybackError } from '../utils/playback-error';

const message = 'Smooth Streaming is not supported. Use the HLS or DASH address of this video.';

/** Why Smooth Streaming does not play. A download of its own, with its text, which hardly any page needs. */
export function smoothStreamingError(): PlaybackError {
  const error = new PlaybackError('unsupported', 'manifest', 'native');
  return Object.assign(error, { message, detail: { ...error.detail, message } });
}

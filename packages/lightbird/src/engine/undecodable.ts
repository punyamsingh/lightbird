import { PlaybackError } from '../utils/playback-error';

/** Video that no browser decodes from any container, and the engine does not either. */
const NAMES: Record<string, string> = {
  mpeg1video: 'MPEG-1',
  mpeg2video: 'MPEG-2',
  wmv1: 'Windows Media Video 7',
  wmv2: 'Windows Media Video 8',
  wmv3: 'Windows Media Video 9',
  vc1: 'VC-1',
  flv1: 'Sorenson Spark',
  vp6: 'VP6',
  vp6f: 'VP6',
  vp6a: 'VP6',
  h263: 'H.263',
  mjpeg: 'Motion JPEG',
  dvvideo: 'DV',
};

export const isUnplayable = (codec: string): boolean => codec in NAMES;

/** Says which codec it is, where that is known to be the problem. */
export function videoCodecError(codec: string): PlaybackError {
  const error = new PlaybackError('video_codec', 'decode', 'mkv');
  if (!isUnplayable(codec)) return error;
  error.message = error.detail.message = `This video is encoded as ${NAMES[codec]}, which cannot be played here. Try a version encoded as H.264 MP4.`;
  return error;
}

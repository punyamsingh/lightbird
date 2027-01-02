import { resolveMediaSourceType, type MediaSourceOptions, type MediaSourceType } from '../source';
import { loadRequestPolicy } from './load-request-policy';
import { PlaybackError, playbackRequestError } from '../utils/playback-error';

export async function prepareRemoteSource(
  url: string,
  options: MediaSourceOptions,
): Promise<{ source: string | File; type: MediaSourceType }> {
  const type = await resolveMediaSourceType(url, options);
  const { signal, requests } = options;
  signal?.throwIfAborted();
  if (type !== 'mkv') return { source: url, type };

  const request = requests
    ? loadRequestPolicy().then(({ fetchMedia }) => fetchMedia(requests, { url, kind: 'media', signal }, 'mkv'))
    : fetch(url, { signal });
  const response = await request.catch(error => {
    if (signal?.aborted || error instanceof PlaybackError) throw error;
    throw playbackRequestError('source', 'mkv');
  });
  if (!response.ok) throw playbackRequestError('source', 'mkv', response.status);
  const blob = await response.blob();
  signal?.throwIfAborted();
  const name = url.split(/[?#]/, 1)[0].split('/').pop() || 'video.mkv';
  return { source: new File([blob], name, { type: blob.type }), type };
}

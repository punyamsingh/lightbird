import { resolveMediaSourceType, type MediaSourceOptions, type MediaSourceType } from '../source';
import { playbackRequestError } from '../utils/playback-error';

export async function prepareRemoteSource(
  url: string,
  options: MediaSourceOptions,
): Promise<{ source: string | File; type: MediaSourceType }> {
  const type = await resolveMediaSourceType(url, options);
  const { signal } = options;
  signal?.throwIfAborted();
  if (type !== 'mkv') return { source: url, type };

  const response = await fetch(url, { signal }).catch(error => {
    if (signal?.aborted) throw error;
    throw playbackRequestError('source', 'mkv');
  });
  if (!response.ok) throw playbackRequestError('source', 'mkv', response.status);
  const blob = await response.blob();
  signal?.throwIfAborted();
  const name = url.split(/[?#]/, 1)[0].split('/').pop() || 'video.mkv';
  return { source: new File([blob], name, { type: blob.type }), type };
}

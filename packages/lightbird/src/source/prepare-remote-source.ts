import { resolveMediaSourceType, type MediaSourceOptions, type MediaSourceType } from '../source';
import { loadRequestPolicy } from './load-request-policy';
import { describePlaybackError, PlaybackError, playbackRequestError } from '../utils/playback-error';

type RemoteSource = { source: string | File; type: MediaSourceType };

/** Opens the address, or the ones that the host gives when access to it has expired. */
export async function prepareRemoteSource(url: string, options: MediaSourceOptions): Promise<RemoteSource> {
  if (!options.renewSource) return openRemoteSource(url, options);
  const { askForSource, canRetry, MAX_RENEWALS } = await import('./source-renewal');
  for (let attempt = 0; ; attempt++) {
    try {
      return await openRemoteSource(url, options);
    } catch (reason) {
      options.signal?.throwIfAborted();
      const error = describePlaybackError(reason, 'source', 'mkv');
      // Anything else may be a server without CORS headers, which the video element can still play.
      if (error.code !== 'authorization') throw reason;
      const next = attempt < MAX_RENEWALS ? await askForSource(options, url, error, options.signal) : undefined;
      options.signal?.throwIfAborted();
      if (next === null) throw reason;
      if (!next) throw Object.assign(new PlaybackError(error.code, error.stage, error.backend), { detail: canRetry(error) });
      url = next;
    }
  }
}

async function openRemoteSource(url: string, options: MediaSourceOptions): Promise<RemoteSource> {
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

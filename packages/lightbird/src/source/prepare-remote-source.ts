import { resolveMediaSourceType, type MediaSourceOptions, type MediaSourceType } from '../source';
import type { createVideoPlayer, VideoPlayer } from '../video-processor';
import type { MKVPlayer } from '../players/mkv-player';
import type { RemoteMkv } from '../players/remote-mkv-player';
import { FIRST_BYTES, readContentRange, readValidators } from './http-source';
import { loadRequestPolicy } from './load-request-policy';
import { describePlaybackError, PlaybackError, playbackRequestError } from '../utils/playback-error';

/** `remote` is an MKV that can be read in parts. A `File` is one that had to be downloaded. */
type RemoteSource = { source: string | File | RemoteMkv; type: MediaSourceType };

const loadRenewal = () => import('./source-renewal');

/** Opens the address, or the ones that the host gives when access to it has expired. */
export function prepareRemoteSource(url: string, options: MediaSourceOptions): Promise<RemoteSource> {
  return withRenewal(url, options, address => openRemoteSource(address, options));
}

async function withRenewal<T>(url: string, options: MediaSourceOptions, open: (url: string) => Promise<T>): Promise<T> {
  if (!options.renewSource) return open(url);
  const { askForSource, canRetry, MAX_RENEWALS } = await loadRenewal();
  for (let attempt = 0; ; attempt++) {
    try {
      return await open(url);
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
  const { signal, requests, renewSource } = options;
  signal?.throwIfAborted();
  if (type !== 'mkv') return { source: url, type };

  const request = (address: string, range?: string, stop?: AbortSignal) => {
    const init = range ? { headers: { Range: range } } : {};
    return requests
      ? loadRequestPolicy().then(({ fetchMedia }) => fetchMedia(requests, { url: address, kind: 'media', signal: stop }, 'mkv', init))
      : fetch(address, { ...init, signal: stop });
  };
  const ask = async (address: string, range?: string, stop?: AbortSignal) => {
    const response = await request(address, range, stop).catch(error => {
      if (stop?.aborted || error instanceof PlaybackError) throw error;
      throw playbackRequestError('source', 'mkv');
    });
    // An empty file has no range to give.
    if (!response.ok && !(range && response.status === 416)) throw playbackRequestError('source', 'mkv', response.status);
    return response;
  };
  const name = url.split(/[?#]/, 1)[0].split('/').pop() || 'video.mkv';
  const toFile = async (response: Response, stop?: AbortSignal) => {
    const { headers } = response;
    // A live channel never ends, and would fill the memory.
    if (!headers.get('Content-Length') && (/\.m?ts$/i.test(name) || /mp2t/i.test(headers.get('Content-Type') ?? ''))) {
      void response.body?.cancel().catch(() => {});
      throw new PlaybackError('unsupported', 'source', 'mkv');
    }
    const blob = await response.blob();
    stop?.throwIfAborted();
    return new File([blob], name, { type: blob.type });
  };

  const response = await ask(url, `bytes=0-${FIRST_BYTES - 1}`, signal).catch((error: PlaybackError) => {
    // Older browsers ask the server first whether they may send the header, and it can refuse that.
    if (signal?.aborted || error.detail?.httpStatus || !['unavailable', 'unreadable', 'cors'].includes(error.detail?.code)) throw error;
    return ask(url, undefined, signal);
  });
  // The server sends all of it anyway.
  if (response.status === 200) return { source: await toFile(response, signal), type };

  const range = readContentRange(response);
  if (range?.start !== 0) {
    // It does not say how long the file is, or keeps that from this page.
    void response.body?.cancel().catch(() => {});
    return { source: await toFile(await ask(url, undefined, signal), signal), type };
  }
  const first = new Uint8Array(await response.arrayBuffer());
  signal?.throwIfAborted();
  if (first.length !== range.end) throw playbackRequestError('source', 'mkv');
  if (range.size === range.end) {
    return { source: new File([first], name, { type: response.headers.get('Content-Type') ?? '' }), type };
  }
  return {
    type,
    source: {
      name,
      media: { url, size: range.size, first, validators: readValidators(response) },
      options: {
        request,
        renew: renewSource && (async (address, error, stop) =>
          (await loadRenewal()).askForSource(options, address, error, stop)),
      },
      download: (address, stop) => withRenewal(address, { ...options, signal: stop }, async latest =>
        toFile(await ask(latest, undefined, stop), stop)),
    },
  };
}

/** The entry gives what it has already loaded. */
export async function prepareRemotePlayer(
  url: string, options: MediaSourceOptions, Base: typeof MKVPlayer, createPlayer: typeof createVideoPlayer,
): Promise<VideoPlayer> {
  const { source, type } = await prepareRemoteSource(url, options);
  if (typeof source === 'string' || source instanceof File) return createPlayer(source, [], undefined, { ...options, type });
  const { createRemoteMkvPlayer } = await import('../players/remote-mkv-player');
  return createRemoteMkvPlayer(Base, source);
}

/**
 * `@lightbird/core/source` — stable source discovery API.
 * A separate entry point, so that a player can route a URL without loading the engines.
 */
import type { MediaRequest, MediaRequestPolicy } from './source/request-policy';
import { loadRequestPolicy } from './source/load-request-policy';
import { inferMediaSourceType, mimeType, pathType, type MediaSource, type MediaSourceOptions, type MediaSourceType } from './source/media-kind';

export { inferMediaSourceType } from './source/media-kind';
export type {
  MediaRenewalOptions, MediaRenewalRequest, MediaSource, MediaSourceOptions, MediaSourceType, RenewMediaSource,
} from './source/media-kind';
export type { MediaRequest, MediaRequestKind, MediaRequestPolicy, MediaRequestRule } from './source/request-policy';

/** `onSend` runs once the policy is loaded and the headers are ready, right before the request. */
async function fetchResource(
  { url, kind, signal }: MediaRequest,
  requests?: MediaRequestPolicy,
  init?: RequestInit,
  onSend?: () => void,
): Promise<Response> {
  if (requests) {
    const { fetchMedia } = await loadRequestPolicy();
    return fetchMedia(requests, { url, kind, signal }, 'native', init, onSend);
  }
  onSend?.();
  return fetch(url, { ...init, signal });
}

/**
 * Fetch a resource that belongs to a video, such as a subtitle file, under the policy of its
 * player. Rejects with a `PlaybackError` when access fails. Without a policy it is a plain `fetch`.
 */
export async function fetchMediaResource(
  request: MediaRequest,
  requests?: MediaRequestPolicy,
  init?: RequestInit,
): Promise<Response> {
  return fetchResource(request, requests, init);
}

const PROBE_BYTES = 1024;

async function probePrefix(response: Response, signal: AbortSignal): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const prefix = new Uint8Array(PROBE_BYTES);
  let length = 0;
  try {
    while (length < prefix.length) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      const piece = value.subarray(0, prefix.length - length);
      prefix.set(piece, length);
      length += piece.length;
    }
  } finally {
    // Cancellation must not wait on an upstream stream that is still producing data.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return new TextDecoder().decode(prefix.subarray(0, length)).trimStart();
}

/**
 * Resolve an ambiguous network URL without buffering the response or requiring metadata access.
 * With a request policy that covers the URL, it rejects when the server refuses access.
 */
export async function resolveMediaSourceType(
  source: MediaSource,
  { type, signal, requests }: MediaSourceOptions = {},
): Promise<MediaSourceType> {
  signal?.throwIfAborted();
  const inferred = inferMediaSourceType(source, type);
  if (inferred || typeof source !== 'string') return inferred ?? 'native';

  const probe = new AbortController();
  const abort = () => probe.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let metadata: MediaSourceType | undefined;
  try {
    const response = await fetchResource(
      { url: source, kind: 'probe', signal: probe.signal }, requests, { headers: { Range: 'bytes=0-1023' } },
      // A host may need longer to renew a token. That says nothing about the source.
      () => { timeout = setTimeout(() => probe.abort(), 2000); },
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return 'native';
    }
    metadata = pathType(response.url) ?? mimeType(response.headers.get('Content-Type') ?? '');
    const prefix = await probePrefix(response, probe.signal);
    // The signature takes precedence over an advertised MIME or redirected URL.
    if (/^#EXTM3U(?:\s|$)/.test(prefix)) return 'hls';
    if (/^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<MPD(?:\s|>)/.test(prefix)) return 'dash';
    // An EBML header names its document type: "matroska" here, "webm" for a WebM file.
    if (prefix.startsWith('\x1aE') && prefix.slice(0, 64).includes('matroska')) return 'mkv';
    if (prefix) return 'native';
    return metadata ?? 'native';
  } catch (error) {
    signal?.throwIfAborted();
    // The video element would be refused as well, and could not say why.
    if ((error as Error | null)?.name === 'PlaybackError') throw error;
    return metadata ?? 'native';
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

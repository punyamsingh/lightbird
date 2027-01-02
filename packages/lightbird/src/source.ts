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

/** The usual address of a Smooth Streaming manifest. With `(format=…)` after it, the same server sends HLS or DASH. */
const SMOOTH_PATH = /\.isml?\/manifest$/i;
const SMOOTH_MIME = /^\s*application\/vnd\.ms-sstr\+xml\b/i;
const SMOOTH_MANIFEST = /^[^\w<]*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<SmoothStreamingMedia[\s>]/;

const isSmoothPath = (url: string): boolean => SMOOTH_PATH.test(url.split(/[?#]/, 1)[0]);

const smoothError = async (): Promise<Error> => (await import('./source/smooth-streaming')).smoothStreamingError();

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
 * It also rejects for Smooth Streaming, which no engine here plays.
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
  let smooth = isSmoothPath(source);
  try {
    const response = await fetchResource(
      { url: source, kind: 'probe', signal: probe.signal }, requests, { headers: { Range: 'bytes=0-1023' } },
      // A host may need longer to renew a token. That says nothing about the source.
      () => { timeout = setTimeout(() => probe.abort(), 2000); },
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if (smooth) throw await smoothError();
      return 'native';
    }
    const mime = response.headers.get('Content-Type') ?? '';
    metadata = pathType(response.url) ?? mimeType(mime);
    smooth ||= isSmoothPath(response.url) || SMOOTH_MIME.test(mime);
    const prefix = await probePrefix(response, probe.signal);
    // The signature takes precedence over an advertised MIME or redirected URL.
    if (/^#EXTM3U(?:\s|$)/.test(prefix)) return 'hls';
    if (/^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<MPD(?:\s|>)/.test(prefix)) return 'dash';
    // An EBML header names its document type: "matroska" here, "webm" for a WebM file.
    if (prefix.startsWith('\x1aE') && prefix.slice(0, 64).includes('matroska')) return 'mkv';
    // The last is a transport stream that begins with its list of contents, as they do.
    if (/^(RIFF[^]{1,4}AVI |FLV\x01|G@|0&\uFFFDu)/.test(prefix)) return 'mkv';
    // These manifests are often UTF-16, which leaves a zero next to each letter.
    if (prefix ? SMOOTH_MANIFEST.test(prefix.replace(/\0/g, '')) : smooth) throw await smoothError();
    if (prefix) return 'native';
    return metadata ?? 'native';
  } catch (error) {
    signal?.throwIfAborted();
    // The video element would be refused as well, and could not say why.
    if ((error as Error | null)?.name === 'PlaybackError') throw error;
    // Without CORS headers the manifest cannot be read, but its address says enough.
    if (smooth) throw await smoothError();
    return metadata ?? 'native';
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

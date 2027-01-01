/**
 * `@lightbird/core/source` — stable source discovery API.
 * A separate entry point, so that a player can route a URL without loading the engines.
 */
import { inferMediaSourceType, mimeType, pathType, type MediaSource, type MediaSourceOptions, type MediaSourceType } from './source/media-kind';

export { inferMediaSourceType } from './source/media-kind';
export type { MediaSource, MediaSourceOptions, MediaSourceType } from './source/media-kind';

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

/** Resolve an ambiguous network URL without buffering the response or requiring metadata access. */
export async function resolveMediaSourceType(
  source: MediaSource,
  { type, signal }: MediaSourceOptions = {},
): Promise<MediaSourceType> {
  signal?.throwIfAborted();
  const inferred = inferMediaSourceType(source, type);
  if (inferred || typeof source !== 'string') return inferred ?? 'native';

  const probe = new AbortController();
  const abort = () => probe.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(() => probe.abort(), 2000);
  let metadata: MediaSourceType | undefined;
  try {
    const response = await fetch(source, { signal: probe.signal, headers: { Range: 'bytes=0-1023' } });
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
  } catch {
    signal?.throwIfAborted();
    return metadata ?? 'native';
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

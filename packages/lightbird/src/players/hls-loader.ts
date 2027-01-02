import type {
  FragmentLoaderContext, HlsConfig, KeyLoaderContext, Loader, LoaderCallbacks, LoaderConfiguration,
  LoaderContext, LoaderStats, RetryConfig,
} from 'hls.js';
import { fetchMedia, type MediaRequestKind, type MediaRequestPolicy } from '../source/request-policy';
import { PlaybackError } from '../utils/playback-error';

function requestKind(context: LoaderContext): MediaRequestKind {
  if ('keyInfo' in (context as KeyLoaderContext)) return 'key';
  const { frag } = context as FragmentLoaderContext;
  if (!frag) return 'manifest';
  return frag.type === 'subtitle' ? 'text' : 'segment';
}

/** hls.js leaves the retries of manifests and keys to its loader. These are its own rules for them. */
function mayRetry(config: RetryConfig | null | undefined, count: number, timeout: boolean, url: string, code?: number): config is RetryConfig {
  if (!config) return false;
  const temporary = timeout || (code === 0 ? navigator.onLine === false : !!code && (code < 400 || code > 499));
  const retry = count < config.maxNumRetry && temporary;
  const response = code === undefined ? undefined : { url, data: undefined, code };
  return config.shouldRetry ? config.shouldRetry(config, count, timeout, response, retry) : retry;
}

/**
 * Loads a stream with `fetch`, under a request policy. The default loader of hls.js uses
 * XMLHttpRequest, which sends added headers on to wherever a server redirects.
 */
export function hlsPolicyLoader(policy: MediaRequestPolicy): HlsConfig['loader'] {
  return class PolicyLoader implements Loader<LoaderContext> {
    context: LoaderContext | null = null;
    stats: LoaderStats = {
      aborted: false, loaded: 0, retry: 0, total: 0, chunkCount: 0, bwEstimate: 0,
      loading: { start: 0, first: 0, end: 0 },
      parsing: { start: 0, end: 0 },
      buffering: { start: 0, first: 0, end: 0 },
    };
    private config: LoaderConfiguration | null = null;
    private callbacks: LoaderCallbacks<LoaderContext> | null = null;
    private attempt = new AbortController();
    private response: Response | null = null;
    private timer?: ReturnType<typeof setTimeout>;

    load(context: LoaderContext, config: LoaderConfiguration, callbacks: LoaderCallbacks<LoaderContext>): void {
      this.context = context;
      this.config = config;
      this.callbacks = callbacks;
      this.stats.loading.start = performance.now();
      void this.send(context, config);
    }

    private async send(context: LoaderContext, config: LoaderConfiguration): Promise<void> {
      const { stats } = this;
      const { signal } = (this.attempt = new AbortController());
      const { maxTimeToFirstByteMs, maxLoadTimeMs, errorRetry } = config.loadPolicy;
      const began = performance.now();
      this.response = null;
      stats.loading.first = stats.loaded = 0;
      this.limit(Number.isFinite(maxTimeToFirstByteMs) && maxTimeToFirstByteMs ? maxTimeToFirstByteMs : maxLoadTimeMs);

      let failure: { code: number; text: string; details: unknown } | undefined;
      let response: Response | undefined;
      let data: string | ArrayBuffer | object = '';
      try {
        const headers = new Headers(context.headers);
        if (context.rangeEnd) headers.set('Range', `bytes=${context.rangeStart}-${context.rangeEnd - 1}`);
        response = await fetchMedia(policy, { url: context.url, kind: requestKind(context), signal }, 'hls', { headers });
        signal.throwIfAborted();
        this.response = response;
        stats.loading.first = performance.now();
        this.limit(maxLoadTimeMs - (stats.loading.first - began));
        if (response.ok) {
          const bytes = await this.read(response, signal);
          signal.throwIfAborted();
          const text = context.responseType === 'arraybuffer' ? '' : new TextDecoder().decode(bytes);
          data = context.responseType === 'arraybuffer' ? bytes.buffer
            : context.responseType === 'json' ? JSON.parse(text) : text;
        } else {
          void response.body?.cancel().catch(() => {});
          failure = { code: response.status, text: response.statusText, details: response };
        }
      } catch (error) {
        // Closed, timed out or replaced by another attempt.
        if (signal.aborted) return;
        failure = error instanceof PlaybackError
          ? { code: error.detail.httpStatus ?? 0, text: error.message, details: error }
          : { code: 0, text: 'The request failed.', details: null };
      }

      clearTimeout(this.timer);
      if (!failure && response) {
        stats.loading.end = performance.now();
        stats.total = stats.loaded;
        stats.bwEstimate = (stats.total * 8000) / Math.max(1, stats.loading.end - stats.loading.first);
        const { callbacks } = this;
        callbacks?.onProgress?.(stats, context, data as string | ArrayBuffer, response);
        callbacks?.onSuccess({ url: response.url, data, code: response.status }, stats, context, response);
        return;
      }
      if (!failure) return;
      if (mayRetry(errorRetry, stats.retry, false, context.url, failure.code)) this.retry(errorRetry);
      else this.callbacks?.onError({ code: failure.code, text: failure.text }, context, failure.details, stats);
    }

    /** hls.js watches `loaded` to leave a quality that the connection cannot keep up with. */
    private async read(response: Response, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
      const { stats } = this;
      stats.total = Number(response.headers.get('Content-Length')) || 0;
      const chunks: Uint8Array[] = [];
      const reader = response.body?.getReader();
      for (let part = await reader?.read(); part?.value; part = await reader?.read()) {
        signal.throwIfAborted();
        chunks.push(part.value);
        stats.loaded += part.value.length;
      }
      const bytes = new Uint8Array(stats.loaded);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      return bytes;
    }

    private limit(milliseconds: number): void {
      clearTimeout(this.timer);
      if (!Number.isFinite(milliseconds)) return;
      this.timer = setTimeout(() => {
        const { context, config, stats } = this;
        if (!context || !config) return;
        this.attempt.abort();
        const { timeoutRetry } = config.loadPolicy;
        if (mayRetry(timeoutRetry, stats.retry, true, context.url)) this.retry(timeoutRetry);
        else {
          stats.aborted = true;
          this.callbacks?.onTimeout(stats, context, this.response);
        }
      }, Math.max(0, milliseconds));
    }

    private retry({ backoff, retryDelayMs, maxRetryDelayMs }: RetryConfig): void {
      const factor = backoff === 'linear' ? 1 : 2 ** this.stats.retry;
      this.stats.retry++;
      this.timer = setTimeout(() => {
        if (this.context && this.config) void this.send(this.context, this.config);
      }, Math.min(factor * retryDelayMs, maxRetryDelayMs));
    }

    private stop(): void {
      clearTimeout(this.timer);
      if (!this.stats.loading.end) this.stats.aborted = true;
      this.attempt.abort();
    }

    abort(): void {
      this.stop();
      if (this.context) this.callbacks?.onAbort?.(this.stats, this.context, this.response);
    }

    destroy(): void {
      this.stop();
      this.callbacks = this.context = this.config = this.response = null;
    }

    getCacheAge(): number | null {
      const age = this.getResponseHeader('age');
      return age ? parseFloat(age) : null;
    }

    getResponseHeader(name: string): string | null {
      return this.response?.headers.get(name) ?? null;
    }
  };
}

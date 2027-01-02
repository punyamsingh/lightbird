import shaka from 'shaka-player/dist/shaka-player.dash-es2021.js';
import { fetchMedia, type MediaRequestKind, type MediaRequestPolicy } from '../source/request-policy';
import { PlaybackError } from '../utils/playback-error';

const { NetworkingEngine } = shaka.net;
const { Category, Code, Severity } = shaka.util.Error;
const PROGRESS_MS = 100;

/** Shaka has one loader for all its players, so each request says which policy it is under. */
const policies = new WeakMap<shaka.extern.Request, { policy: MediaRequestPolicy; kind: MediaRequestKind }>();
let registered = false;

function requestKind(type: shaka.net.NetworkingEngine.RequestType, context?: shaka.extern.RequestContext): MediaRequestKind {
  const { RequestType } = NetworkingEngine;
  if (type === RequestType.SEGMENT) return context?.stream?.type === 'text' ? 'text' : 'segment';
  return [RequestType.KEY, RequestType.LICENSE, RequestType.SERVER_CERTIFICATE].includes(type) ? 'key' : 'manifest';
}

/** Loads a segment under a policy. Shaka's own loader would send added headers on to wherever a server redirects. */
const load: shaka.extern.SchemePlugin = (url, request, type, onProgress, onHeaders, config) => {
  const rule = policies.get(request);
  if (!rule) return shaka.net.HttpFetchPlugin.parse(url, request, type, onProgress, onHeaders, config);
  const attempt = new AbortController();
  let timedOut = false;
  const { timeout } = request.retryParameters;
  const timer = timeout ? setTimeout(() => {
    timedOut = true;
    attempt.abort();
  }, timeout) : undefined;

  const send = async (): Promise<shaka.extern.Response> => {
    try {
      const { signal } = attempt;
      const { method, headers: added } = request;
      // A view can lie in shared memory, which fetch does not take.
      const body = ArrayBuffer.isView(request.body)
        ? new Uint8Array(request.body.buffer, request.body.byteOffset, request.body.byteLength).slice() : request.body;
      const response = await fetchMedia(rule.policy, { url, kind: rule.kind, signal }, 'dash',
        { method, headers: added, body });
      const headers = Object.fromEntries(response.headers);
      onHeaders(headers);
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw new shaka.util.Error(Severity.RECOVERABLE, Category.NETWORK, Code.BAD_HTTP_STATUS, url, response.status, '', headers, type, url);
      }
      const data = await read(response, signal, onProgress);
      return { uri: response.url || url, originalUri: url, data, status: response.status, headers, originalRequest: request, fromCache: false };
    } catch (error) {
      if (error instanceof shaka.util.Error) throw error;
      const own = error instanceof PlaybackError ? error : null;
      const code = timedOut ? Code.TIMEOUT : attempt.signal.aborted ? Code.OPERATION_ABORTED : Code.HTTP_ERROR;
      // A refusal stays one, however often it is asked.
      const severity = own && !own.detail.retryable ? Severity.CRITICAL : Severity.RECOVERABLE;
      throw new shaka.util.Error(severity, Category.NETWORK, code, url, own, type);
    } finally {
      clearTimeout(timer);
    }
  };
  return new shaka.util.AbortableOperation(send(), () => {
    attempt.abort();
    return Promise.resolve();
  });
};

/** Shaka measures the connection by the progress, and leaves a quality that is too much for it. */
async function read(response: Response, signal: AbortSignal, onProgress: shaka.extern.ProgressUpdated): Promise<ArrayBuffer> {
  const total = Number(response.headers.get('Content-Length')) || 0;
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let reported = 0;
  let last = performance.now();
  const reader = response.body?.getReader();
  for (let part = await reader?.read(); part?.value; part = await reader?.read()) {
    signal.throwIfAborted();
    chunks.push(part.value);
    loaded += part.value.length;
    const now = performance.now();
    if (now - last < PROGRESS_MS) continue;
    onProgress(now - last, loaded - reported, Math.max(0, total - loaded));
    last = now;
    reported = loaded;
  }
  onProgress(performance.now() - last, loaded - reported, 0);
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes.buffer;
}

/** Puts the requests of a player under the policy. */
export function applyDashPolicy(player: Pick<shaka.Player, 'getNetworkingEngine'>, policy: MediaRequestPolicy): void {
  if (!registered) {
    registered = true;
    ['http', 'https'].forEach(scheme =>
      NetworkingEngine.registerScheme(scheme, load, NetworkingEngine.PluginPriority.APPLICATION, true));
  }
  player.getNetworkingEngine()?.registerRequestFilter((type, request, context) => {
    policies.set(request, { policy, kind: requestKind(type, context) });
  });
}

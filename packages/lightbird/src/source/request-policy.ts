/**
 * Headers and credentials for the requests that LightBird makes itself. Loaded only when a
 * host passes a policy, so a player without one keeps the browser's defaults.
 */
import { PlaybackError, playbackRequestError, type PlaybackBackend } from '../utils/playback-error';

/**
 * What a request is for. `probe`: the first bytes of a URL whose format is unknown. `media`: a
 * progressive file. `manifest`, `segment` and `key`: the parts of a stream. `text`: subtitles.
 */
export type MediaRequestKind = 'probe' | 'media' | 'manifest' | 'segment' | 'key' | 'text';

export interface MediaRequest {
  /** The absolute address. */
  url: string;
  kind: MediaRequestKind;
  /** Aborted when the source is closed or replaced. */
  signal?: AbortSignal;
}

export interface MediaRequestRule {
  /** Origins the rule is for, such as `https://media.example.com`. They must match exactly. */
  origins: string[];
  /** Requests the rule is for. All of them when left out. */
  kinds?: MediaRequestKind[];
  /** Headers to add. A function runs for every request, so it can return a fresh token. */
  headers?: Record<string, string> | ((request: MediaRequest) => Record<string, string> | Promise<Record<string, string>>);
  /** As for `fetch`. `include` sends the cookies of another origin. */
  credentials?: RequestCredentials;
  /**
   * A request with headers, or with the credentials `include`, fails when the server redirects
   * it, since the browser would send them on. Set this if every redirect target may have them.
   */
  followRedirects?: boolean;
}

/** The first rule that matches the origin and the kind of a request applies. Others get the browser's defaults. */
export interface MediaRequestPolicy {
  rules: MediaRequestRule[];
}

const REACHABLE_TIMEOUT_MS = 3000;

function httpUrl(url: string): URL | undefined {
  try {
    const parsed = new URL(url, document.baseURI);
    // The origin of a blob: URL is that of its page.
    return /^https?:$/.test(parsed.protocol) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function sameOrigin(origin: string, url: URL): boolean {
  try {
    return new URL(origin).origin === url.origin;
  } catch {
    console.warn(`LightBird: "${origin}" in a request policy is not an origin such as https://media.example.com`);
    return false;
  }
}

function findRule(policy: MediaRequestPolicy, url: URL | undefined, kind: MediaRequestKind): MediaRequestRule | undefined {
  return url && policy.rules.find(({ origins, kinds }) =>
    (!kinds || kinds.includes(kind)) && origins.some(origin => sameOrigin(origin, url)));
}

/** Settles with the promise, or rejects as soon as the signal is aborted. */
function unlessAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/**
 * Browsers do not say whether CORS or the network stopped a request. If the server answers one
 * that needs no permission, and that carries nothing of the policy, it was CORS. Without an
 * answer it can be either: a cross-origin isolated page does not get to see one.
 */
async function explainFailure(url: URL, signal?: AbortSignal): Promise<'unavailable' | 'cors' | 'unreadable'> {
  if (url.origin === location.origin) return 'unavailable';
  const check = new AbortController();
  const abort = () => check.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, REACHABLE_TIMEOUT_MS);
  try {
    await fetch(url.href, { method: 'HEAD', mode: 'no-cors', credentials: 'omit', signal: check.signal });
    return 'cors';
  } catch {
    return 'unreadable';
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

/**
 * Fetches under the policy. A request without a matching rule is a plain `fetch`. One with a rule
 * rejects with a `PlaybackError` that says what to change, except for an HTTP status that has
 * nothing to do with access. `onSend` runs right before the request, when its headers are ready.
 */
export async function fetchMedia(
  policy: MediaRequestPolicy,
  { url, kind, signal }: MediaRequest,
  backend: PlaybackBackend,
  init: RequestInit = {},
  onSend?: () => void,
): Promise<Response> {
  const target = httpUrl(url);
  const rule = findRule(policy, target, kind);
  if (!rule || !target) {
    onSend?.();
    return fetch(url, { ...init, signal });
  }

  const stage = kind === 'manifest' ? 'manifest' : 'source';
  const headers = new Headers();
  try {
    const added = typeof rule.headers === 'function'
      ? await unlessAborted(Promise.resolve(rule.headers({ url: target.href, kind, signal })), signal)
      : rule.headers;
    Object.entries(added ?? {}).forEach(([name, value]) => headers.set(name, value));
  } catch {
    signal?.throwIfAborted();
    // Without its headers the request would only be refused.
    throw new PlaybackError('authorization', stage, backend);
  }
  const confined = !rule.followRedirects && (rule.credentials === 'include' || [...headers].length > 0);
  // The player's own headers, such as Range, take precedence.
  new Headers(init.headers).forEach((value, name) => headers.set(name, value));

  const options: RequestInit = { ...init, headers, signal };
  if (rule.credentials) options.credentials = rule.credentials;
  if (confined) options.redirect = 'manual';

  onSend?.();
  const response = await fetch(url, options).catch(async () => {
    signal?.throwIfAborted();
    const code = await explainFailure(target, signal);
    signal?.throwIfAborted();
    throw new PlaybackError(code, stage, backend);
  });
  if (response.type === 'opaqueredirect') throw new PlaybackError('redirect_blocked', stage, backend);
  if (response.status === 401 || response.status === 403) {
    void response.body?.cancel().catch(() => {});
    throw playbackRequestError(stage, backend, response.status);
  }
  return response;
}

/**
 * Prepares an element for a URL that the browser loads itself. It can send credentials but no
 * headers, so a rule with headers throws. Returns a function that restores the element.
 */
export function applyNativePolicy(
  video: HTMLVideoElement,
  policy: MediaRequestPolicy,
  url: string,
  kinds: MediaRequestKind[],
  backend: PlaybackBackend,
): () => void {
  const target = httpUrl(url);
  const rules = kinds.map(kind => findRule(policy, target, kind));
  if (rules.some(rule => rule?.headers)) throw new PlaybackError('headers_unsupported', 'source', backend);

  const credentials = rules.map(rule => rule?.credentials).filter(Boolean);
  if (!credentials.length) return () => {};
  const previous = video.getAttribute('crossorigin');
  video.setAttribute('crossorigin', credentials.includes('include') ? 'use-credentials' : 'anonymous');
  return () => {
    if (previous === null) video.removeAttribute('crossorigin');
    else video.setAttribute('crossorigin', previous);
  };
}

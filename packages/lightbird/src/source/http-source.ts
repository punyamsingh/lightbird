import type { PlaybackErrorDetail } from '../utils/playback-error';
import { PlaybackError, playbackRequestError } from '../utils/playback-error';
import { abortError, closedError, nextSourceId, type ByteSource } from './byte-source';

/** Bytes of the first request, and of the first one after a jump. */
export const FIRST_BYTES = 512 * 1024;
/** Each request that goes on where the last one ended asks for twice as much, up to this. */
const MOST_BYTES = 4 * 1024 * 1024;
/** With less than this left of a request, the next one starts. */
const READ_AHEAD = 1024 * 1024;
/** Requests that are open at a time, unless more of them are being waited for. */
const MOST_OPEN = 4;
/** With this much kept, the bytes that were not used for longest make room. */
const KEPT_BYTES = 16 * 1024 * 1024;
const RETRY_DELAYS_MS = [500, 1000, 2000, 4000, 8000];
/** A request that brings nothing for this long has failed. */
const SILENCE_MS = 15_000;
/** Failures in a row before the host is asked for another address. A refusal can look like a network failure. */
const ASK_AFTER = 2;
const MAX_RENEWALS = 2;
/** An address that has worked this long was a good one. */
const SETTLED_MS = 30_000;

/** Asks for the media, or for the part of it in a `Range` header. Rejects when no response can be read. */
export type RequestMedia = (url: string, range: string | undefined, signal: AbortSignal) => Promise<Response>;

/** What the first response said about the file. */
export interface HttpMedia {
  url: string;
  size: number;
  /** The start of the file. */
  first: Uint8Array;
  validators: Validators;
}

export interface Validators {
  etag: string | null;
  modified: string | null;
}

export interface HttpSourceOptions {
  request: RequestMedia;
  /** As `askForSource`. */
  renew?: (url: string, error: PlaybackErrorDetail, signal: AbortSignal) => Promise<string | null | undefined>;
}

/** A response for a part of a file. `undefined` when it does not say which part, or how long the file is. */
export function readContentRange(response: Response): { start: number; end: number; size: number } | undefined {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(response.headers.get('Content-Range')?.trim() ?? '');
  if (response.status !== 206 || !match) return undefined;
  const [start, last, size] = match.slice(1).map(Number);
  return start <= last && last < size && Number.isSafeInteger(size) ? { start, end: last + 1, size } : undefined;
}

export function readValidators({ headers }: Response): Validators {
  const etag = headers.get('ETag');
  // A weak one does not promise equal bytes.
  return { etag: etag?.startsWith('W/') ? null : etag, modified: headers.get('Last-Modified') };
}

/** Servers behind one address can have different tags for a file that is the same. */
function isSameFile(before: Validators, now: Validators): boolean {
  if (before.modified && now.modified) return before.modified === now.modified;
  return !before.etag || !now.etag || before.etag === now.etag;
}

/** One request, and what it has brought so far. */
class Piece {
  readonly data: Uint8Array;
  readonly controller = new AbortController();
  readonly waiting = new Set<{ until: number; resolve(): void; reject(error: unknown): void }>();
  filled = 0;
  used = 0;

  /** `follows` another one, so whoever reads it is likely to go on. */
  constructor(readonly start: number, public end: number, readonly follows: boolean) {
    this.data = new Uint8Array(end - start);
  }

  get reached(): number {
    return this.start + this.filled;
  }

  get done(): boolean {
    return this.reached === this.end;
  }

  add(bytes: Uint8Array): void {
    this.data.set(bytes, this.filled);
    this.filled += bytes.length;
    for (const reader of [...this.waiting]) if (reader.until <= this.reached) reader.resolve();
  }
}

class RequestFailure extends Error {
  constructor(readonly error: PlaybackError, readonly canRetry: boolean) {
    super(error.message);
  }
}

/**
 * Reads a file on a server by byte ranges. Requests grow while the file is read in order, and
 * one that nobody waits for any more after a jump is stopped.
 */
export class HttpSource implements ByteSource {
  readonly id = nextSourceId('http');
  readonly size: number;
  readonly seekable = true;
  /** What comes from a server is worth keeping longer than what lies on a disk. */
  readonly cacheBytes = 64 * 1024 * 1024;
  /** Why the last read that failed did so. */
  error: PlaybackError | undefined;
  private readonly pieces = new Set<Piece>();
  private readonly lifetime = new AbortController();
  private url: string;
  private validators: Validators;
  /** Set when no later read can succeed. */
  private final = false;
  private clock = 0;
  private renewing: Promise<boolean> | undefined;
  private renewals = 0;
  private renewedAt = -Infinity;

  constructor(media: HttpMedia, private readonly options: HttpSourceOptions) {
    this.url = media.url;
    this.size = media.size;
    this.validators = media.validators;
    const piece = new Piece(0, media.first.length, false);
    piece.add(media.first);
    this.pieces.add(piece);
  }

  async read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
    if (this.lifetime.signal.aborted) throw closedError();
    if (signal?.aborted) throw abortError();
    if (this.final) throw this.error;
    if (offset >= this.size || length <= 0) return new Uint8Array(0);

    const piece = this.find(offset) ?? this.request(offset);
    piece.used = ++this.clock;
    const until = Math.min(offset + length, piece.end);
    const ready = piece.reached < until && this.wait(piece, until, signal);
    if (piece.follows && piece.end - until < READ_AHEAD) this.readAhead(piece);
    await ready;
    return piece.data.slice(offset - piece.start, until - piece.start);
  }

  get address(): string {
    return this.url;
  }

  /** Goes on with the same file at another address. */
  renew(url: string): void {
    if (url === this.url) return;
    this.url = url;
    // Another server can have tags of its own. The size still has to be the same.
    this.validators = { etag: null, modified: null };
  }

  close(): void {
    this.lifetime.abort();
    for (const piece of [...this.pieces]) this.drop(piece, closedError());
  }

  private find(offset: number): Piece | undefined {
    for (const piece of this.pieces) if (offset >= piece.start && offset < piece.end) return piece;
    return undefined;
  }

  private request(offset: number): Piece {
    const before = [...this.pieces].find(({ end }) => end === offset);
    const length = before ? Math.min(MOST_BYTES, 2 * Math.max(FIRST_BYTES, before.end - before.start)) : FIRST_BYTES;
    // Up to the next piece that is there already.
    const next = Math.min(this.size, ...[...this.pieces].map(({ start }) => start).filter((start) => start > offset));
    const piece = new Piece(offset, Math.min(offset + length, next), !!before);
    piece.used = ++this.clock;
    this.makeRoom();
    this.pieces.add(piece);
    void this.load(piece);
    return piece;
  }

  private readAhead(piece: Piece): void {
    const { end } = piece;
    if (end < this.size && !this.find(end) && this.makeRoom(piece)) this.request(end);
  }

  /**
   * Forgets pieces that have not been used for longest. Size decides, not their number: a few short
   * ones after quick jumps must not push out a long one that has yet to be read. False when every
   * one that could go is being waited for.
   */
  private makeRoom(keep?: Piece): boolean {
    for (;;) {
      const pieces = [...this.pieces];
      const open = pieces.filter((piece) => !piece.done);
      const kept = pieces.reduce((sum, { data }) => sum + data.length, 0);
      const crowd = open.length >= MOST_OPEN ? open : kept >= KEPT_BYTES ? pieces : undefined;
      if (!crowd) return true;
      const [oldest] = crowd.filter((piece) => piece !== keep && !piece.waiting.size).sort((a, b) => a.used - b.used);
      if (!oldest) return false;
      this.drop(oldest);
    }
  }

  private drop(piece: Piece, reason: unknown = abortError()): void {
    this.pieces.delete(piece);
    piece.controller.abort();
    for (const reader of [...piece.waiting]) reader.reject(reason);
  }

  private wait(piece: Piece, until: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const settle = (act: () => void) => () => {
        piece.waiting.delete(reader);
        signal?.removeEventListener('abort', abort);
        act();
      };
      const reader = { until, resolve: settle(resolve), reject: (error: unknown) => settle(() => reject(error))() };
      const abort = () => {
        reader.reject(abortError());
        if (piece.waiting.size || piece.done) return;
        // Nobody needs the rest, nor what was going to follow.
        const next = this.find(piece.end);
        if (next && next.start === piece.end && !next.waiting.size && !next.done) this.drop(next);
        this.stop(piece);
      };
      piece.waiting.add(reader);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }

  /** Ends the request, and keeps what it has brought. */
  private stop(piece: Piece): void {
    piece.controller.abort();
    piece.end = piece.reached;
    if (!piece.filled) this.pieces.delete(piece);
  }

  private async load(piece: Piece): Promise<void> {
    const { signal } = piece.controller;
    for (let failures = 0; !signal.aborted;) {
      const { filled } = piece;
      const { url } = this;
      try {
        await this.fetchInto(piece, url);
        return;
      } catch (reason) {
        if (signal.aborted) return;
        if (piece.filled > filled) failures = 0;
        failures++;
        const { error, canRetry } = reason as RequestFailure;
        const { code, httpStatus } = error.detail;
        // The address has been replaced since.
        if (url !== this.url) continue;
        const refused = code === 'authorization' || httpStatus === 410;
        if (refused || (canRetry && httpStatus === undefined && failures === ASK_AFTER)) {
          if (await this.askForAddress(url, error.detail)) {
            failures = 0;
            continue;
          }
          if (signal.aborted) return;
        }
        if (!canRetry || failures > RETRY_DELAYS_MS.length) {
          this.final ||= !canRetry;
          this.error = error;
          for (const other of canRetry ? [piece] : [...this.pieces]) this.drop(other, error);
          return;
        }
        await pause(RETRY_DELAYS_MS[failures - 1], signal);
      }
    }
  }

  private async fetchInto(piece: Piece, url: string): Promise<void> {
    const attempt = new AbortController();
    const abort = () => attempt.abort();
    piece.controller.signal.addEventListener('abort', abort, { once: true });
    let timer = setTimeout(abort, SILENCE_MS);
    let body: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const response = await this.options.request(url, `bytes=${piece.reached}-${piece.end - 1}`, attempt.signal);
      body = response.body?.getReader();
      this.check(response, piece);
      while (body) {
        const { value, done } = await body.read();
        if (done || piece.controller.signal.aborted) break;
        clearTimeout(timer);
        timer = setTimeout(abort, SILENCE_MS);
        piece.add(value.subarray(0, piece.end - piece.reached));
        if (piece.done) return;
      }
      throw new RequestFailure(playbackRequestError('source', 'mkv'), true);
    } catch (reason) {
      if (reason instanceof RequestFailure) throw reason;
      const error = (reason as Error | null)?.name === 'PlaybackError' ? reason as PlaybackError : playbackRequestError('source', 'mkv');
      throw new RequestFailure(error, error.detail.code === 'unavailable' || error.detail.code === 'unreadable' || error.detail.code === 'cors');
    } finally {
      clearTimeout(timer);
      piece.controller.signal.removeEventListener('abort', abort);
      // Also closes the connection when there is more in it than was asked for.
      void body?.cancel().catch(() => {});
    }
  }

  /** Throws unless the response has the bytes that are missing, of the file that was opened. */
  private check(response: Response, piece: Piece): void {
    const { status } = response;
    const range = readContentRange(response);
    if (!range) {
      // 200 and 416 come from a server that has another file now, or that no longer knows ranges.
      const error = playbackRequestError('source', 'mkv', response.ok || status === 416 ? undefined : status);
      throw new RequestFailure(error, status === 408 || status === 425 || status === 429 || status >= 500);
    }
    const validators = readValidators(response);
    if (range.start !== piece.reached || range.end > piece.end || range.size !== this.size || !isSameFile(this.validators, validators)) {
      // Bytes of two files must never mix.
      throw new RequestFailure(playbackRequestError('source', 'mkv'), false);
    }
    this.validators = { etag: this.validators.etag ?? validators.etag, modified: this.validators.modified ?? validators.modified };
  }

  /** Whether there is another address now. Requests that fail together share one question. */
  private askForAddress(url: string, error: PlaybackErrorDetail): Promise<boolean> {
    const { renew } = this.options;
    if (performance.now() - this.renewedAt > SETTLED_MS) this.renewals = 0;
    if (!renew || (!this.renewing && this.renewals >= MAX_RENEWALS)) return Promise.resolve(false);
    this.renewing ??= renew(url, error, this.lifetime.signal).then((next) => {
      this.renewing = undefined;
      // The host has set one itself in the meantime.
      if (this.url !== url) return true;
      if (!next) return false;
      this.renewals++;
      this.renewedAt = performance.now();
      this.renew(next);
      return true;
    });
    return this.renewing;
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * Random access to the bytes of one media item. Internal: custom sources are not
 * part of the public API yet.
 */
export interface ByteSource {
  /** Unique to this object. Two sources over equal files have different ids. */
  readonly id: string;
  /** Total bytes, or `undefined` until the end has been reached. */
  readonly size: number | undefined;
  /** `false` when reads must follow each other from the start. */
  readonly seekable: boolean;
  /** Bytes worth keeping in memory, for a source that is slow to read again. */
  readonly cacheBytes?: number;
  /**
   * Reads up to `length` bytes at `offset`. The result can be shorter than asked
   * before the end; an empty result means the end. The caller owns the returned
   * bytes. An aborted read rejects with an `AbortError` and frees what it held.
   */
  read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array>;
  /** Aborts open reads. Final: to read the media again, make a new source. */
  close(): void;
}

let sources = 0;

export function nextSourceId(kind: string): string {
  return `${kind}:${++sources}`;
}

export function abortError(): DOMException {
  return new DOMException('The read was aborted.', 'AbortError');
}

export function closedError(): DOMException {
  return new DOMException('The media source is closed.', 'InvalidStateError');
}

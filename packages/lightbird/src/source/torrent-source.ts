import { abortError, closedError, nextSourceId, type ByteSource } from './byte-source';

/** The part of a WebTorrent file that reading its bytes needs. */
export interface TorrentBytes {
  readonly length: number;
  /** Downloads the range first where it is missing. `end` is the last byte, not the one after it. */
  [Symbol.asyncIterator](range: { start: number; end: number }): AsyncIterator<Uint8Array>;
}

/**
 * Reads a file of a torrent. A read waits until its pieces have been downloaded, which can
 * take any length of time.
 */
export class TorrentSource implements ByteSource {
  readonly id = nextSourceId('torrent');
  readonly size: number;
  readonly seekable = true;
  private readonly open = new Set<() => void>();
  private closed = false;

  constructor(private readonly file: TorrentBytes) {
    this.size = file.length;
  }

  async read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
    if (this.closed) throw closedError();
    if (signal?.aborted) throw abortError();
    const wanted = Math.min(length, this.size - offset);
    if (wanted <= 0) return new Uint8Array(0);

    // WebTorrent takes an end of 0 for no end at all.
    const chunks = this.file[Symbol.asyncIterator]({ start: offset, end: Math.max(1, offset + wanted - 1) });
    let abort!: () => void;
    // Its iterator only notices that it was stopped when some other piece arrives.
    const stopped = new Promise<never>((_, reject) => { abort = () => reject(abortError()); });
    this.open.add(abort);
    signal?.addEventListener('abort', abort, { once: true });
    const bytes = new Uint8Array(wanted);
    let filled = 0;
    try {
      while (filled < wanted) {
        const { value, done } = await Promise.race([chunks.next(), stopped]);
        if (done) break;
        const part = value.subarray(0, wanted - filled);
        bytes.set(part, filled);
        filled += part.length;
      }
    } finally {
      this.open.delete(abort);
      signal?.removeEventListener('abort', abort);
      // Takes back the request for these pieces.
      chunks.return?.().catch(() => {});
    }
    return bytes.subarray(0, filled);
  }

  /** In the shape of a Blob's slice. */
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> } {
    return {
      arrayBuffer: async () => {
        const bytes = await this.read(start, end - start);
        if (bytes.length < Math.min(end, this.size) - start) throw closedError();
        return bytes.slice().buffer as ArrayBuffer;
      },
    };
  }

  close(): void {
    this.closed = true;
    for (const abort of [...this.open]) abort();
  }
}

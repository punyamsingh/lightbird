import { abortError, closedError, nextSourceId, type ByteSource } from './byte-source';

/** Reads slices of a local file. Only the requested bytes are loaded. */
export class BlobSource implements ByteSource {
  readonly id = nextSourceId('blob');
  readonly size: number;
  readonly seekable = true;
  private readonly open = new Set<FileReader>();
  private closed = false;

  constructor(private readonly blob: Blob) {
    this.size = blob.size;
  }

  read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(closedError());
      if (signal?.aborted) return reject(abortError());

      // Unlike Blob.arrayBuffer(), a FileReader can stop a read that has started.
      const reader = new FileReader();
      const abort = () => reader.abort();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => reject(reader.error);
      reader.onabort = () => reject(abortError());
      reader.onloadend = () => {
        this.open.delete(reader);
        signal?.removeEventListener('abort', abort);
      };
      signal?.addEventListener('abort', abort, { once: true });
      this.open.add(reader);
      reader.readAsArrayBuffer(this.blob.slice(offset, offset + length));
    });
  }

  close(): void {
    this.closed = true;
    for (const reader of [...this.open]) reader.abort();
  }
}

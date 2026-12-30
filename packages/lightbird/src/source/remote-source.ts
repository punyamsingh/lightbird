import { abortError, nextSourceId, type ByteSource } from './byte-source';

export interface ByteRequests {
  ask(id: number, offset: number, length: number): void;
  drop(id: number): void;
}

/** Reads from a source in another thread, by messages. */
export class RemoteSource implements ByteSource {
  readonly id = nextSourceId('remote');
  readonly seekable = true;
  private readonly open = new Map<number, (data: Uint8Array | undefined) => void>();
  private lastId = 0;

  constructor(readonly size: number, private readonly requests: ByteRequests) {}

  read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(abortError());
      const id = ++this.lastId;
      const settle = () => {
        this.open.delete(id);
        signal?.removeEventListener('abort', abort);
      };
      const abort = () => {
        settle();
        this.requests.drop(id);
        reject(abortError());
      };
      this.open.set(id, (data) => {
        settle();
        if (data) resolve(data);
        else reject(new Error('The media could not be read.'));
      });
      signal?.addEventListener('abort', abort, { once: true });
      this.requests.ask(id, offset, length);
    });
  }

  /** The answer to a read, without data when it has failed. */
  receive(id: number, data: Uint8Array | undefined): void {
    this.open.get(id)?.(data);
  }

  /** The other thread closes its source itself. */
  close(): void {}
}

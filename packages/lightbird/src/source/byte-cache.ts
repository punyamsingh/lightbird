import { abortError, closedError, type ByteSource } from './byte-source';

/** `background` is for previews and read-ahead. It gives way to `playback`. */
export type ReadPriority = 'playback' | 'background';

export interface ByteCacheOptions {
  /** Unit of loading and eviction. Default 512 KiB. */
  blockSize?: number;
  /** Most bytes kept after a read. Default 64 MiB. */
  capacity?: number;
  /** Most source reads open at once. Default 4. */
  maxReads?: number;
}

export interface ByteCacheStats {
  /** Bytes received from the source, including reads whose result was dropped. */
  bytesRead: number;
  /** Bytes returned to readers. */
  bytesServed: number;
  /** Blocks found in the cache. */
  hits: number;
  /** Blocks that needed a source read. */
  misses: number;
  /** Blocks that joined a source read another request had asked for. */
  shared: number;
  evictions: number;
  cachedBytes: number;
  peakCachedBytes: number;
  openReads: number;
  peakOpenReads: number;
}

export interface ByteReader {
  /**
   * Reads `length` bytes at `offset`. The result is shorter only when the media
   * ends first. It is a copy: the caller can change or transfer it.
   */
  read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array>;
  /**
   * Keeps a range in the cache once it is loaded, until the returned function is
   * called. The capacity still holds: when pins fill it, new blocks are not kept.
   * A pin from a background reader does not hold back playback.
   */
  pin(offset: number, length: number): () => void;
  /** Aborts this reader's reads and removes its pins. Other readers continue. */
  close(): void;
}

interface Block {
  data: Uint8Array;
  priority: ReadPriority;
}

/** One `read()` call, waiting for the loads it still needs. */
interface Request {
  priority: ReadPriority;
  loads: Set<Load>;
  deliver(load: Load, data: Uint8Array): void;
  fail(error: unknown): void;
}

/** One block on its way from the source, shared by every request that needs it. */
interface Load {
  index: number;
  requests: Set<Request>;
  /** Set while the source read is open. */
  controller?: AbortController;
}

interface Pin {
  first: number;
  last: number;
  priority: ReadPriority;
}

/** The part of the capacity and of the open reads that background work can fill. */
const BACKGROUND_SHARE = 1 / 4;

/**
 * Bounded cache over one source, which it owns. Each media item gets its own
 * cache, so readers of different media cannot see each other's bytes.
 *
 * Memory is at most `capacity` for kept blocks, plus `maxReads * blockSize` for
 * open reads, plus the results that callers hold.
 */
export class ByteCache {
  private readonly blockSize: number;
  private readonly capacity: number;
  private readonly maxReads: number;
  /** Least recently used first. */
  private readonly blocks = new Map<number, Block>();
  /** Oldest first. Contains queued and open loads. */
  private readonly loads = new Map<number, Load>();
  /** Loads that hold a source read, including aborted ones that have not settled. */
  private readonly open = new Set<Load>();
  private readonly requests = new Set<Request>();
  private readonly pins = new Set<Pin>();
  private end: number | undefined;
  private closed = false;
  private backgroundBytes = 0;
  private readonly counters: ByteCacheStats = {
    bytesRead: 0, bytesServed: 0, hits: 0, misses: 0, shared: 0, evictions: 0,
    cachedBytes: 0, peakCachedBytes: 0, openReads: 0, peakOpenReads: 0,
  };

  constructor(private readonly source: ByteSource, options: ByteCacheOptions = {}) {
    const { blockSize = 512 * 1024, capacity = 64 * 1024 * 1024, maxReads = 4 } = options;
    for (const value of [blockSize, capacity, maxReads]) {
      if (!Number.isSafeInteger(value) || value < 1) throw new RangeError('Cache limits must be positive integers.');
    }
    if (!source.seekable) throw new TypeError('ByteCache needs a seekable source.');
    this.blockSize = blockSize;
    this.capacity = capacity;
    this.maxReads = maxReads;
    this.end = source.size;
  }

  /** Total bytes, or `undefined` until the end has been reached. */
  get size(): number | undefined {
    return this.end;
  }

  stats(): ByteCacheStats {
    return { ...this.counters };
  }

  openReader(priority: ReadPriority = 'playback'): ByteReader {
    const requests = new Set<Request>();
    const pins = new Set<Pin>();
    let closed = false;
    return {
      read: (offset, length, signal) => closed
        ? Promise.reject(closedError())
        : this.read(offset, length, priority, requests, signal),
      pin: (offset, length) => {
        checkRange(offset, length);
        if (closed || this.closed) throw closedError();
        if (length === 0) return () => {};
        const pin = {
          first: Math.floor(offset / this.blockSize),
          last: Math.floor((offset + length - 1) / this.blockSize),
          priority,
        };
        pins.add(pin);
        this.pins.add(pin);
        return () => {
          pins.delete(pin);
          this.pins.delete(pin);
        };
      },
      close: () => {
        closed = true;
        for (const pin of pins) this.pins.delete(pin);
        pins.clear();
        for (const request of [...requests]) request.fail(abortError());
      },
    };
  }

  /** Aborts every read, drops the blocks and closes the source. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const request of [...this.requests]) request.fail(abortError());
    this.blocks.clear();
    this.pins.clear();
    this.backgroundBytes = this.counters.cachedBytes = 0;
    this.source.close();
  }

  private read(
    offset: number,
    length: number,
    priority: ReadPriority,
    owner: Set<Request>,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      checkRange(offset, length);
      if (this.closed) throw closedError();
      if (signal?.aborted) throw abortError();
      const end = Math.min(offset + length, this.end ?? Infinity);
      if (end <= offset) return resolve(new Uint8Array(0));

      const result = new Uint8Array(end - offset);
      const copy = (index: number, data: Uint8Array) => {
        const start = index * this.blockSize;
        const from = Math.max(offset, start);
        const to = Math.min(end, start + data.length);
        if (to > from) result.set(data.subarray(from - start, to - start), from - offset);
      };
      const settle = () => {
        this.requests.delete(request);
        owner.delete(request);
        signal?.removeEventListener('abort', abort);
      };
      const finish = () => {
        settle();
        // The end can have been found by one of these loads.
        const available = Math.max(0, Math.min(end, this.end ?? Infinity) - offset);
        this.counters.bytesServed += available;
        resolve(available < result.length ? result.slice(0, available) : result);
      };
      const request: Request = {
        priority,
        loads: new Set(),
        deliver: (load, data) => {
          copy(load.index, data);
          request.loads.delete(load);
          if (request.loads.size === 0) finish();
        },
        fail: (error) => {
          settle();
          for (const load of request.loads) this.leave(load, request);
          request.loads.clear();
          reject(error);
          this.startLoads();
        },
      };
      const abort = () => request.fail(abortError());

      for (let index = Math.floor(offset / this.blockSize); index * this.blockSize < end; index++) {
        const block = this.blocks.get(index);
        if (block) {
          this.counters.hits++;
          this.touch(index, block, priority);
          copy(index, block.data);
        } else {
          this.join(index, request);
        }
      }
      if (request.loads.size === 0) return finish();
      this.requests.add(request);
      owner.add(request);
      signal?.addEventListener('abort', abort, { once: true });
      this.startLoads();
    });
  }

  private join(index: number, request: Request): void {
    let load = this.loads.get(index);
    if (load) {
      this.counters.shared++;
    } else {
      this.counters.misses++;
      load = { index, requests: new Set() };
      this.loads.set(index, load);
    }
    load.requests.add(request);
    request.loads.add(load);
  }

  /** The last request to leave a load cancels it. */
  private leave(load: Load, request: Request): void {
    load.requests.delete(request);
    if (load.requests.size > 0 || this.loads.get(load.index) !== load) return;
    this.loads.delete(load.index);
    load.controller?.abort();
  }

  private startLoads(): void {
    while (!this.closed && this.open.size < this.maxReads) {
      const load = this.nextLoad();
      if (!load) return;
      void this.run(load);
    }
  }

  private nextLoad(): Load | undefined {
    let background: Load | undefined;
    for (const load of this.loads.values()) {
      if (load.controller) continue;
      if (priorityOf(load) === 'playback') return load;
      background ??= load;
    }
    // Keep reads free for playback, which can ask at any time.
    const limit = Math.max(1, Math.floor(this.maxReads * BACKGROUND_SHARE));
    const running = [...this.open].filter((load) => priorityOf(load) === 'background').length;
    return running < limit ? background : undefined;
  }

  private async run(load: Load): Promise<void> {
    load.controller = new AbortController();
    this.open.add(load);
    this.counters.openReads = this.open.size;
    this.counters.peakOpenReads = Math.max(this.counters.peakOpenReads, this.open.size);
    let data: Uint8Array | undefined;
    let failure: unknown;
    try {
      data = await this.readBlock(load.index, load.controller.signal);
    } catch (error) {
      failure = error;
    }
    this.open.delete(load);
    this.counters.openReads = this.open.size;

    // An abandoned load has left the map, and its block may be loading again.
    if (this.loads.get(load.index) === load) {
      this.loads.delete(load.index);
      if (data) {
        this.keep(load.index, data, priorityOf(load));
        for (const request of [...load.requests]) request.deliver(load, data);
      } else {
        for (const request of [...load.requests]) request.fail(failure);
      }
    }
    this.startLoads();
  }

  private async readBlock(index: number, signal: AbortSignal): Promise<Uint8Array> {
    const start = index * this.blockSize;
    const wanted = Math.min(this.blockSize, (this.source.size ?? Infinity) - start);
    let block: Uint8Array | undefined;
    let filled = 0;
    while (filled < wanted) {
      const part = await this.source.read(start + filled, wanted - filled, signal);
      this.counters.bytesRead += part.length;
      if (signal.aborted) throw abortError();
      if (part.length === wanted) return part;
      if (part.length === 0) {
        if (this.source.size !== undefined) throw new Error('The media ended before its stated size.');
        this.end = Math.min(this.end ?? Infinity, start + filled);
        break;
      }
      block ??= new Uint8Array(wanted);
      block.set(part, filled);
      filled += part.length;
    }
    // slice() so that a short last block does not hold on to a full one.
    return filled === wanted && block ? block : (block ?? new Uint8Array(0)).slice(0, filled);
  }

  private touch(index: number, block: Block, priority: ReadPriority): void {
    // A preview must not make playback data look recent, or the reverse.
    if (priority === 'background' && block.priority === 'playback') return;
    if (priority === 'playback' && block.priority === 'background') {
      block.priority = 'playback';
      this.backgroundBytes -= block.data.length;
    }
    this.blocks.delete(index);
    this.blocks.set(index, block);
  }

  private keep(index: number, data: Uint8Array, priority: ReadPriority): void {
    const size = data.length;
    if (size === 0 || size > this.capacity) return;
    if (priority === 'background') {
      const share = this.capacity * BACKGROUND_SHARE;
      if (size > share) return;
      while (this.backgroundBytes + size > share) if (!this.evict(priority, true)) return;
    }
    while (this.counters.cachedBytes + size > this.capacity) if (!this.evict(priority)) return;
    this.blocks.set(index, { data, priority });
    if (priority === 'background') this.backgroundBytes += size;
    this.counters.cachedBytes += size;
    this.counters.peakCachedBytes = Math.max(this.counters.peakCachedBytes, this.counters.cachedBytes);
  }

  /** Drops the least recently used block. False when every candidate is pinned. */
  private evict(evictor: ReadPriority, backgroundOnly = false): boolean {
    for (const [index, block] of this.blocks) {
      if ((backgroundOnly && block.priority !== 'background') || this.isPinned(index, evictor)) continue;
      this.blocks.delete(index);
      if (block.priority === 'background') this.backgroundBytes -= block.data.length;
      this.counters.cachedBytes -= block.data.length;
      this.counters.evictions++;
      return true;
    }
    return false;
  }

  private isPinned(index: number, evictor: ReadPriority): boolean {
    for (const { first, last, priority } of this.pins) {
      if (index >= first && index <= last && (evictor === 'background' || priority === 'playback')) return true;
    }
    return false;
  }
}

function priorityOf(load: Load): ReadPriority {
  for (const { priority } of load.requests) if (priority === 'playback') return 'playback';
  return 'background';
}

function checkRange(offset: number, length: number): void {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0 ||
      !Number.isSafeInteger(offset + length)) {
    throw new RangeError(`Invalid byte range: ${offset}, ${length}`);
  }
}

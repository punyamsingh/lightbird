import { getAssetBase } from '../config';
import type { ByteSource } from '../source/byte-source';
import { assetError } from '../utils/fetch-asset';
import { PlaybackError } from '../utils/playback-error';
import { createEngineWorker } from '../workers/create-engine-worker';
import type { PcmSource } from './pcm';
import type { EmbeddedCue, EngineRequest, EngineResponse, Failure, Fragment, MediaInfo, ReadItems, ReadKind, StreamInfo } from './protocol';

export interface MediaEngineOptions {
  /** Stops the opening. Later on, use close(). */
  signal?: AbortSignal;
}

export interface SubtitleSource {
  /**
   * Cues in file order, from those shown at `from` on. One that began more than ten seconds
   * earlier can be missing. Most containers can only be searched by reading all of it, so the
   * file is read only a few seconds further than cues are taken. A cue without text comes
   * where there are none for a while, to show how far that is.
   */
  read(from: number, signal: AbortSignal): AsyncIterable<EmbeddedCue>;
}

export interface FragmentSource {
  /** From the last key frame at or before `from` on. Only one read at a time. */
  read(from: number, signal: AbortSignal): AsyncIterable<Fragment>;
}

/**
 * Reads the tracks of one media file and decodes its audio, in a worker of its own.
 *
 * Every stream can be read at the same time as the others. A new read of a stream ends
 * the one before it with an AbortError.
 */
export class MediaEngine {
  info!: MediaInfo;
  private readonly worker: Worker;
  private readonly reads = new Map<number, Read<ReadItems[ReadKind]>>();
  /** The id of the newest read of each stream. */
  private readonly newest = new Map<string, number>();
  private lastId = 0;
  /** Set once the engine can no longer be used. */
  private failure: Error | undefined;
  /** Bytes that the worker has asked for. */
  private readonly asked = new Map<number, AbortController>();
  private opening: { resolve(): void; reject(error: Error): void } | undefined;

  private constructor(private readonly source: ByteSource | undefined) {
    try {
      this.worker = createEngineWorker();
    } catch {
      throw assetError();
    }
    this.worker.onmessage = ({ data }: MessageEvent<EngineResponse>) => this.receive(data);
    this.worker.onerror = (event) => {
      event.preventDefault?.();
      this.stop(this.info ? toError({ code: 'unknown', stage: 'worker' }) : assetError());
    };
    this.worker.onmessageerror = () => this.stop(toError({ code: 'unknown', stage: 'worker' }));
  }

  /** A source is read in this thread, and closed with the engine. */
  static async open(file: Blob | ByteSource, { signal }: MediaEngineOptions = {}): Promise<MediaEngine> {
    if (signal?.aborted) throw aborted();
    const source = file instanceof Blob ? undefined : file;
    const engine = new MediaEngine(source);
    const abort = () => engine.close();
    signal?.addEventListener('abort', abort, { once: true });
    try {
      await new Promise<void>((resolve, reject) => {
        engine.opening = { resolve, reject };
        engine.send({ type: 'open', file: source ? { size: source.size!, cacheBytes: source.cacheBytes } : file as Blob, baseURL: getAssetBase() });
      });
    } catch (error) {
      engine.close();
      throw error;
    } finally {
      signal?.removeEventListener('abort', abort);
    }
    return engine;
  }

  /** Throws a RangeError unless the stream is audio. */
  audio(stream: number): PcmSource {
    this.check(stream, 'audio');
    return { read: (from, signal) => this.read('audio', stream, from, signal) };
  }

  /** Throws a RangeError unless the stream is a subtitle. */
  subtitles(stream: number): SubtitleSource {
    this.check(stream, 'subtitle');
    return { read: (from, signal) => this.read('subtitles', stream, from, signal) };
  }

  /** The picture, and the sound of `audio`, for a browser that can decode both but not read the file. */
  fragments(stream: number, audio?: number): FragmentSource {
    this.check(stream, 'video');
    if (audio !== undefined) this.check(audio, 'audio');
    return { read: (from, signal) => this.read('fragments', stream, from, signal, audio) };
  }

  /** The picture, for moments other than the one that plays. Gives way to the other reads. */
  preview(stream: number): FragmentSource {
    this.check(stream, 'video');
    return { read: (from, signal) => this.read('preview', stream, from, signal) };
  }

  /** Ends everything that is still open with an AbortError. */
  close(): void {
    this.stop(aborted());
  }

  private check(stream: number, type: StreamInfo['type']): void {
    if (this.info.streams.find(({ index }) => index === stream)?.type !== type) {
      throw new RangeError(`No ${type} stream at index ${stream}`);
    }
  }

  private async *read<K extends ReadKind>(
    kind: K,
    stream: number,
    from: number,
    signal: AbortSignal,
    audio?: number,
  ): AsyncGenerator<ReadItems[K], void, undefined> {
    if (!Number.isFinite(from)) throw new RangeError(`Invalid time: ${from}`);
    if (this.failure) throw this.failure;
    if (signal.aborted) throw aborted();
    const key = `${kind}:${stream}`;
    this.cancel(this.newest.get(key));
    const id = ++this.lastId;
    const read = new Read<ReadItems[K]>();
    this.reads.set(id, read);
    this.newest.set(key, id);
    const abort = () => this.cancel(id);
    signal.addEventListener('abort', abort, { once: true });
    try {
      this.send({ type: 'read', id, kind, stream, from, audio });
      for (let item; (item = await read.next());) {
        this.send({ type: 'take', id });
        yield item;
      }
    } finally {
      signal.removeEventListener('abort', abort);
      this.cancel(id);
      if (this.newest.get(key) === id) this.newest.delete(key);
    }
  }

  private cancel(id: number | undefined): void {
    const read = id !== undefined && this.reads.get(id);
    if (!read) return;
    this.reads.delete(id);
    read.abort(aborted());
    this.send({ type: 'cancel', id });
  }

  private async answer(id: number, offset: number, length: number): Promise<void> {
    const controller = new AbortController();
    this.asked.set(id, controller);
    const data = await this.source!.read(offset, length, controller.signal).catch(() => undefined);
    if (!this.asked.delete(id) || controller.signal.aborted) return;
    this.send({ type: 'bytes', id, data }, data && [data.buffer as ArrayBuffer]);
  }

  private receive(message: EngineResponse): void {
    switch (message.type) {
      case 'ask':
        void this.answer(message.id, message.offset, message.length);
        break;
      case 'drop':
        this.asked.get(message.id)?.abort();
        break;
      case 'opened':
        this.info = message.info;
        this.opening?.resolve();
        break;
      case 'open-failed':
        this.stop(toError(message.failure));
        break;
      case 'item':
        this.reads.get(message.id)?.push(message.item);
        break;
      case 'end':
        this.reads.get(message.id)?.end(message.failure && toError(message.failure));
    }
  }

  private send(message: EngineRequest, transfer: Transferable[] = []): void {
    if (!this.failure) this.worker.postMessage(message, transfer);
  }

  private stop(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    // Also ends the file reads that the worker has open.
    this.worker.terminate();
    for (const controller of this.asked.values()) controller.abort();
    this.source?.close();
    this.opening?.reject(error);
    for (const read of this.reads.values()) read.abort(error);
    this.reads.clear();
    this.newest.clear();
  }
}

/** The items of one read that have arrived. The worker limits how many. */
class Read<T> {
  private items: T[] = [];
  private ended = false;
  private error: Error | undefined;
  private wake: (() => void) | undefined;

  push(item: T): void {
    this.items.push(item);
    this.wake?.();
  }

  /** Items that have arrived can still be taken. */
  end(error?: Error): void {
    this.ended = true;
    this.error = error;
    this.wake?.();
  }

  abort(error: Error): void {
    this.items = [];
    this.end(error);
  }

  async next(): Promise<T | undefined> {
    while (!this.items.length && !this.ended) await new Promise<void>((resolve) => { this.wake = resolve; });
    if (!this.items.length && this.error) throw this.error;
    return this.items.shift();
  }
}

function toError({ code, stage, asset }: Failure): PlaybackError {
  return new PlaybackError(code, stage, 'mkv', undefined, asset);
}

/** Has the name that callers of abortable functions look for, and a code like any other error here. */
function aborted(): PlaybackError {
  return Object.assign(new PlaybackError('aborted', 'source', 'mkv'), { name: 'AbortError' });
}

import { BlobSource } from '../source/blob-source';
import { ByteCache } from '../source/byte-cache';
import { RemoteSource } from '../source/remote-source';
import { assetError } from '../utils/fetch-asset';
import { PlaybackError } from '../utils/playback-error';
import { Demuxer } from './demuxer';
import { loadEngine, type CreateEngine } from './engine-module';
import { WINDOW, type EngineRequest, type EngineResponse, type Failure, type ReadItems, type ReadKind } from './protocol';
import { readAudio } from './read-audio';
import { readFragments } from './read-fragments';
import { readPictures } from './read-pictures';
import { readSubtitles } from './read-subtitles';

/** The part of a worker's global scope that the host uses. */
export interface HostPort {
  onmessage: ((event: MessageEvent<EngineRequest>) => void) | null;
  postMessage(message: EngineResponse, transfer: Transferable[]): void;
}

/** Bytes of the file kept in memory. Enough for a few reading positions and the file's index. */
const CACHE_BYTES = 16 * 1024 * 1024;

const readVideo: typeof readFragments = (demuxer, stream, from, audio) => {
  const info = demuxer.info.streams.find(({ index }) => index === stream);
  return (info?.type === 'video' && info.decoded ? readPictures : readFragments)(demuxer, stream, from, audio);
};

const READERS = { audio: readAudio, subtitles: readSubtitles, fragments: readVideo, preview: readVideo };

type ReadRequest = Extract<EngineRequest, { type: 'read' }>;

interface Read {
  controller: AbortController;
  /** Times of the items that were sent and not yet taken, in that order. */
  waiting: number[];
  resume?: () => void;
  done: Promise<void>;
}

/** Runs in the worker. Holds one media item until the worker is terminated. */
export function serveEngine(port: HostPort, load: typeof loadEngine = loadEngine): void {
  let createEngine: CreateEngine;
  let cache: ByteCache;
  let remote: RemoteSource | undefined;
  /** Kept for the next read, so that a seek does not start a new engine. */
  let idle: Demuxer | undefined;
  const reads = new Map<number, Read>();
  /** The newest read of each stream. */
  const newest = new Map<string, Read>();

  const post = (message: EngineResponse, transfer: Transferable[] = []) => port.postMessage(message, transfer);

  async function open(file: Extract<EngineRequest, { type: 'open' }>['file'], baseURL: string): Promise<void> {
    try {
      if (!(file instanceof Blob)) {
        remote = new RemoteSource(file.size, {
          ask: (id, offset, length) => post({ type: 'ask', id, offset, length }),
          drop: (id) => post({ type: 'drop', id }),
        });
      }
      cache = new ByteCache(remote ?? new BlobSource(file as Blob), {
        capacity: (file instanceof Blob ? undefined : file.cacheBytes) ?? CACHE_BYTES,
      });
      let demuxer: Demuxer;
      try {
        createEngine = await load(baseURL);
        demuxer = await Demuxer.create(createEngine, cache);
      } catch (error) {
        throw error instanceof PlaybackError ? error : assetError();
      }
      await demuxer.use(new AbortController().signal, 'playback');
      idle = demuxer;
      post({ type: 'opened', info: demuxer.info });
      // Nothing else can show this picture, so the add-on will be needed. An error shows when it is.
      const picture = demuxer.info.streams.find((stream) => stream.type === 'video' && stream.decoded);
      if (picture && createEngine.addons?.has(picture.codec)) createEngine.addons.load(picture.codec).catch(() => {});
    } catch (error) {
      post({ type: 'open-failed', failure: describe(error) });
    }
  }

  async function run(id: number, read: Read, before: Read | undefined, request: ReadRequest) {
    const { kind, stream, from, audio } = request;
    const { signal } = read.controller;
    // It has been cancelled, and hands over its engine as soon as it has unwound.
    await before?.done;
    if (signal.aborted) return;
    const { waiting } = read;
    const full = () => waiting.length >= WINDOW[kind].items ||
      waiting[waiting.length - 1] - waiting[0] >= WINDOW[kind].seconds;
    let demuxer = idle;
    idle = undefined;
    let failure: Failure | undefined;
    try {
      demuxer ??= await Demuxer.create(createEngine, cache);
      await demuxer.use(signal, kind === 'audio' || kind === 'fragments' ? 'playback' : 'background');
      const items = READERS[kind](demuxer, stream, from, audio);
      try {
        for (;;) {
          while (full() && !signal.aborted) await new Promise<void>((resolve) => { read.resume = resolve; });
          if (signal.aborted) break;
          const { value: item, done } = await items.next();
          if (done || signal.aborted) break;
          waiting.push('channels' in item ? item.time : 'data' in item ? item.start : item.startTime);
          post({ type: 'item', id, item }, buffersOf(item));
        }
      } finally {
        await items.return(undefined);
      }
    } catch (error) {
      failure = describe(error);
      // After any other error the instance can be in any state.
      if (!(error instanceof PlaybackError) && (error as Error).name !== 'AbortError') demuxer = undefined;
    }
    idle ??= demuxer;
    if (!signal.aborted) post({ type: 'end', id, failure });
  }

  port.onmessage = ({ data }) => {
    switch (data.type) {
      case 'open':
        void open(data.file, data.baseURL);
        break;
      case 'bytes':
        remote?.receive(data.id, data.data);
        break;
      case 'read': {
        const { id, kind, stream } = data;
        const key = `${kind}:${stream}`;
        const read: Read = { controller: new AbortController(), waiting: [], done: Promise.resolve() };
        const before = newest.get(key);
        reads.set(id, read);
        newest.set(key, read);
        read.done = run(id, read, before, data).finally(() => {
          reads.delete(id);
          if (newest.get(key) === read) newest.delete(key);
        });
        break;
      }
      case 'take': {
        const read = reads.get(data.id);
        if (!read) break;
        read.waiting.shift();
        read.resume?.();
        break;
      }
      case 'cancel': {
        const read = reads.get(data.id);
        read?.controller.abort();
        read?.resume?.();
      }
    }
  };
}

function buffersOf(item: ReadItems[ReadKind]): ArrayBuffer[] {
  const arrays = 'channels' in item ? item.channels : 'data' in item ? [item.data]
    : item.screen?.pictures.flatMap(({ pixels, colours }) => [pixels, colours]) ?? [];
  return arrays.map(({ buffer }) => buffer as ArrayBuffer);
}

function describe(error: unknown): Failure {
  return error instanceof PlaybackError
    ? { code: error.detail.code, stage: error.detail.stage, asset: error.detail.asset }
    : { code: 'unknown', stage: 'worker' };
}

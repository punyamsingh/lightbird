import { PlaybackError } from '../utils/playback-error';

/** Returns up to `length` bytes, or none at the end. */
export type ReadBytes = (id: number, offset: number, length: number) => Promise<Uint8Array>;

/**
 * One instance of wasm/engine.c. Its memory can move whenever it grows, so take the
 * HEAP views from here each time. Pointers are numbers, and 0 is a failure.
 */
export interface EngineModule {
  readonly HEAPU8: Uint8Array;
  readonly HEAP32: Int32Array;
  readonly HEAPF32: Float32Array;
  readonly HEAPF64: Float64Array;
  /** Only for functions marked ASYNC, one at a time. */
  ccall(
    name: 'lb_open' | 'lb_seek' | 'lb_read_packet',
    returns: 'number',
    types: 'number'[],
    args: number[],
    options: { async: true },
  ): Promise<number>;
  UTF8ToString(pointer: number): string;
  _lb_create(id: number): number;
  _lb_destroy(engine: number): void;
  _lb_abort(engine: number): void;
  _lb_describe(engine: number): number;
  _lb_select(engine: number, stream: number, on: number): number;
  _lb_audio_open(engine: number, stream: number, maxChannels: number, rate: number): number;
  _lb_audio_buffer(decoder: number, size: number): number;
  _lb_audio_send(decoder: number, pts: number): number;
  _lb_audio_receive(decoder: number): number;
  _lb_audio_end(decoder: number): number;
  _lb_audio_close(decoder: number): void;
}

export type CreateEngine = (onRead: ReadBytes) => Promise<EngineModule>;

type EmscriptenFactory = (options: {
  onRead: ReadBytes;
  locateFile(name: string): string;
  instantiateWasm(
    imports: WebAssembly.Imports,
    done: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
  ): object;
}) => Promise<EngineModule>;

async function fetchAsset(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.arrayBuffer();
}

/** Loads and compiles the engine once. Each call of the result makes a separate instance. */
export async function loadEngine(baseURL: string): Promise<CreateEngine> {
  const [script, binary] = await Promise.all([
    fetchAsset(`${baseURL}/engine.mjs`),
    fetchAsset(`${baseURL}/engine.wasm`),
  ]);
  const wasm = await WebAssembly.compile(binary);
  // From a blob, because many servers do not send .mjs files as JavaScript.
  const url = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }));
  let factory: EmscriptenFactory;
  try {
    factory = (await import(/* webpackIgnore: true */ /* @vite-ignore */ url)).default;
  } finally {
    URL.revokeObjectURL(url);
  }
  return (onRead) => new Promise((resolve, reject) => {
    factory({
      onRead,
      locateFile: (name) => `${baseURL}/${name}`,
      instantiateWasm(imports, done) {
        // The factory does not notice when this fails.
        WebAssembly.instantiate(wasm, imports).then((instance) => done(instance, wasm)).catch(reject);
        return {};
      },
    }).then(resolve, reject);
  });
}

export function assetError(): PlaybackError {
  return new PlaybackError('worker_asset', 'worker', 'mkv');
}

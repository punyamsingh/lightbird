import { fetchAsset, fileError } from '../utils/fetch-asset';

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
  /** INT_MIN when unknown. Engines of before 3.30 do not have it. */
  _lb_picture_order?(engine: number): number;
  _lb_audio_open(engine: number, stream: number, maxChannels: number, rate: number): number;
  _lb_audio_buffer(decoder: number, size: number): number;
  _lb_audio_send(decoder: number, pts: number): number;
  _lb_audio_receive(decoder: number): number;
  _lb_audio_end(decoder: number): number;
  _lb_audio_close(decoder: number): void;
  _lb_video_open(engine: number, stream: number): number;
  _lb_video_buffer(decoder: number, size: number): number;
  _lb_video_send(decoder: number, pts: number, dts: number, key: number): number;
  _lb_video_receive(decoder: number): number;
  _lb_video_end(decoder: number): number;
  _lb_video_close(decoder: number): void;
  /** These five are missing in engines of before 3.31. */
  _lb_subtitle_open?(engine: number, stream: number): number;
  _lb_subtitle_buffer?(decoder: number, size: number): number;
  _lb_subtitle_send?(decoder: number, pts: number): number;
  _lb_subtitle_picture?(decoder: number, index: number): number;
  _lb_subtitle_close?(decoder: number): void;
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

/**
 * The functions and struct offsets that this package expects: ENGINE_INTERFACE in
 * wasm/versions.env. Raise both when a change to engine.c breaks older callers.
 */
export const ENGINE_INTERFACE = 1;

interface EngineManifest {
  interface?: number;
  files?: Record<string, { sha256?: string }>;
}

/**
 * Downloads the engine and checks that its files belong together and fit this package. The
 * manifest served next to them decides, so a build of one's own passes with its own manifest.
 * Without a manifest nothing is checked.
 */
export async function fetchEngine(baseURL: string): Promise<{ script: ArrayBuffer; binary: ArrayBuffer }> {
  const attempt = async (cache: RequestCache) => {
    const [script, binary, manifest] = await Promise.all([
      fetchAsset(baseURL, 'engine.mjs', cache),
      fetchAsset(baseURL, 'engine.wasm', cache),
      fetch(`${baseURL}/manifest.json`, { cache })
        .then((response): Promise<EngineManifest> | undefined => (response.ok ? response.json() : undefined))
        .catch(() => undefined),
    ]);
    return { script, binary, mismatched: await findMismatch(script, binary, manifest) };
  };
  let engine = await attempt('default');
  // The browser can still hold one of the files from before an update.
  if (engine.mismatched) engine = await attempt('reload');
  if (engine.mismatched) throw fileError(engine.mismatched, 'mismatched');
  return engine;
}

async function findMismatch(script: ArrayBuffer, binary: ArrayBuffer, manifest?: EngineManifest) {
  // Builds from before the number was introduced have the first interface.
  if ((manifest?.interface ?? 1) !== ENGINE_INTERFACE) return 'engine.wasm';
  for (const [file, data] of [['engine.mjs', script], ['engine.wasm', binary]] as const) {
    const expected = manifest?.files?.[file]?.sha256;
    // Pages served over plain HTTP have no crypto.subtle.
    if (!expected || !globalThis.crypto?.subtle) continue;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    if (Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') !== expected) return file;
  }
  return undefined;
}

/** Loads and compiles the engine once. Each call of the result makes a separate instance. */
export async function loadEngine(baseURL: string): Promise<CreateEngine> {
  const { script, binary } = await fetchEngine(baseURL);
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

import { fetchAsset, fileError } from '../utils/fetch-asset';
import { PlaybackError, type PlaybackAsset } from '../utils/playback-error';

/** Returns up to `length` bytes, or none at the end. */
export type ReadBytes = (id: number, offset: number, length: number) => Promise<Uint8Array>;

/**
 * What wasm/decoders.h offers, in the engine and in each add-on. Its memory can move whenever it
 * grows, so take the HEAP views from here each time. Pointers are numbers, and 0 is a failure.
 */
export interface DecoderModule {
  readonly HEAPU8: Uint8Array;
  readonly HEAP32: Int32Array;
  readonly HEAPF32: Float32Array;
  readonly HEAPF64: Float64Array;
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
}

/** One instance of wasm/engine.c. */
export interface EngineModule extends DecoderModule {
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
  /** Bytes for an add-on, which start with how many they are. Engines without add-ons do not have it. */
  _lb_params?(engine: number, stream: number): number;
  /** These five are missing in older engines. */
  _lb_subtitle_open?(engine: number, stream: number): number;
  _lb_subtitle_buffer?(decoder: number, size: number): number;
  _lb_subtitle_send?(decoder: number, pts: number): number;
  _lb_subtitle_picture?(decoder: number, index: number): number;
  _lb_subtitle_close?(decoder: number): void;
}

/** One instance of wasm/addon.c. */
interface AddonModule extends DecoderModule {
  _lb_source(bytes: number): number;
  _malloc(size: number): number;
  _free(pointer: number): void;
}

/** Where the decoder of a stream is opened, and with what. */
export interface Decoders {
  readonly module: DecoderModule;
  /** The engine, or what stands in for it in an add-on. */
  readonly engine: number;
}

/** Decoders that few files need. Each add-on is downloaded with the first of them. */
export interface Addons {
  has(codec: string): boolean;
  /** Starts the download. One that failed starts again. */
  load(codec: string): Promise<unknown>;
  /** A new instance for one stream, which the bytes of lb_params describe. */
  open(codec: string, params: Uint8Array): Promise<Decoders>;
}

export interface CreateEngine {
  (onRead: ReadBytes): Promise<EngineModule>;
  addons?: Addons;
}

type EmscriptenFactory<Module> = (options: {
  onRead?: ReadBytes;
  locateFile(name: string): string;
  instantiateWasm(
    imports: WebAssembly.Imports,
    done: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
  ): object;
}) => Promise<Module>;

/**
 * The functions and struct offsets that this package expects: ENGINE_INTERFACE in
 * wasm/versions.env. Raise both when a change to engine.c breaks older callers.
 */
export const ENGINE_INTERFACE = 1;

interface EngineManifest {
  interface?: number;
  files?: Record<string, { sha256?: string }>;
  /** Engines of before 3.32 have none. */
  addons?: Array<{ files: AssetPair; codecs: string[] }>;
}

/** A script and its WebAssembly file. */
type AssetPair = [PlaybackAsset['file'], PlaybackAsset['file']];

interface Download {
  script: ArrayBuffer;
  binary: ArrayBuffer;
  manifest?: EngineManifest;
}

const ENGINE: AssetPair = ['engine.mjs', 'engine.wasm'];

/**
 * Downloads the engine and checks that its files belong together and fit this package. The
 * manifest served next to them decides, so a build of one's own passes with its own manifest.
 * Without a manifest nothing is checked.
 */
export const fetchEngine = (baseURL: string): Promise<Download> =>
  fetchPair(baseURL, ENGINE, (cache) => fetch(`${baseURL}/manifest.json`, { cache })
    .then((response): Promise<EngineManifest> | undefined => (response.ok ? response.json() : undefined))
    .catch(() => undefined));

/** The manifest of an add-on is the one that came with the engine, as both have to be from one build. */
export async function fetchPair(
  baseURL: string, files: AssetPair, getManifest: (cache: RequestCache) => Promise<EngineManifest | undefined>,
): Promise<Download> {
  const attempt = async (cache: RequestCache) => {
    const [script, binary, manifest] = await Promise.all([
      fetchAsset(baseURL, files[0], cache), fetchAsset(baseURL, files[1], cache), getManifest(cache),
    ]);
    return { script, binary, manifest, mismatched: await findMismatch(files, [script, binary], manifest) };
  };
  let found = await attempt('default');
  // The browser can still hold one of the files from before an update.
  if (found.mismatched) found = await attempt('reload');
  if (found.mismatched) throw fileError(found.mismatched, 'mismatched');
  return found;
}

async function findMismatch(files: AssetPair, contents: ArrayBuffer[], manifest?: EngineManifest) {
  // Builds from before the number was introduced have the first interface.
  if ((manifest?.interface ?? 1) !== ENGINE_INTERFACE) return files[1];
  for (const [i, file] of files.entries()) {
    const expected = manifest?.files?.[file]?.sha256;
    // Pages served over plain HTTP have no crypto.subtle.
    if (!expected || !globalThis.crypto?.subtle) continue;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', contents[i]));
    if (Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') !== expected) return file;
  }
  return undefined;
}

/** Loads and compiles the engine once. Each call of the result makes a separate instance. */
export async function loadEngine(baseURL: string): Promise<CreateEngine> {
  const engine = await fetchEngine(baseURL);
  const create = await compile<EngineModule>(baseURL, engine);
  return Object.assign((onRead: ReadBytes) => create(onRead), {
    addons: findAddons(engine.manifest, async (files) =>
      compile<AddonModule>(baseURL, await fetchPair(baseURL, files, async () => engine.manifest))),
  });
}

/** What the manifest next to the engine lists. `load` downloads and compiles one. */
export function findAddons(
  manifest: EngineManifest | undefined, load: (files: AssetPair) => Promise<() => Promise<AddonModule>>,
): Addons {
  const loads = new Map<string, Promise<() => Promise<AddonModule>>>();
  const find = (codec: string) => manifest?.addons?.find(({ codecs }) => codecs.includes(codec))?.files;
  const get = (files: AssetPair) => {
    let loading = loads.get(files[1]);
    if (!loading) {
      loading = load(files).catch((error) => {
        loads.delete(files[1]);
        // The browser refuses a file that is no WebAssembly.
        throw error instanceof PlaybackError ? error : fileError(files[1], 'mismatched');
      });
      loads.set(files[1], loading);
    }
    return loading;
  };
  return {
    has: (codec) => !!find(codec),
    load: (codec) => get(find(codec)!),
    async open(codec, params) {
      const files = find(codec)!;
      const create = await get(files);
      const module = await create().catch((error) => {
        // A script and a WebAssembly file that do not fit together. A RangeError means that there is no memory left.
        throw error instanceof RangeError ? error : fileError(files[1], 'mismatched');
      });
      const bytes = module._malloc(params.length);
      module.HEAPU8.set(params, bytes);
      const engine = module._lb_source(bytes);
      module._free(bytes);
      // Over plain HTTP, only this shows that it is from another build.
      if (!engine) throw fileError(files[1], 'mismatched');
      return { module, engine };
    },
  };
}

async function compile<Module>(baseURL: string, { script, binary }: Download): Promise<(onRead?: ReadBytes) => Promise<Module>> {
  const wasm = await WebAssembly.compile(binary);
  // From a blob, because many servers do not send .mjs files as JavaScript.
  const url = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }));
  let factory: EmscriptenFactory<Module>;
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

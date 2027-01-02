import { createHash, webcrypto } from 'node:crypto';
import { ENGINE_INTERFACE, fetchEngine, fetchPair, findAddons } from '../../src/engine/engine-module';

const BASE = 'https://cdn.example/player';
const script = Buffer.from('script');
const binary = Buffer.from('binary');
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const manifest = (more: object = {}) => Buffer.from(JSON.stringify({
  interface: ENGINE_INTERFACE,
  files: { 'engine.mjs': { sha256: sha256(script) }, 'engine.wasm': { sha256: sha256(binary) } },
  ...more,
}));

type Files = Record<string, Buffer | undefined>;
const complete = (): Files => ({ 'engine.mjs': script, 'engine.wasm': binary, 'manifest.json': manifest() });

/** `cached` is what the browser still has. Only a reload gets past it. */
function serve(files: Files, cached: Files = {}) {
  const request = jest.fn(async (url: string, { cache }: RequestInit) => {
    const name = url.slice(BASE.length + 1);
    const data = (cache !== 'reload' && cached[name]) || files[name];
    return {
      ok: Boolean(data),
      headers: new Headers(),
      arrayBuffer: async () => Uint8Array.from(data!).buffer,
      json: async () => JSON.parse(String(data)),
    };
  });
  globalThis.fetch = request as unknown as typeof fetch;
  return request;
}

beforeAll(() => Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true }));

const loads = async () => {
  const engine = await fetchEngine(BASE);
  expect(Buffer.from(engine.binary)).toEqual(binary);
  expect(Buffer.from(engine.script)).toEqual(script);
};

it('takes files that match their manifest, in one round', async () => {
  const request = serve(complete());
  await loads();
  expect(request).toHaveBeenCalledTimes(3);
});

it.each([
  ['no manifest', undefined],
  ['a manifest from before interfaces were numbered', manifest({ interface: undefined })],
  ['a manifest that is not JSON', Buffer.from('<!doctype html>')],
])('takes files with %s', async (_, served) => {
  serve({ ...complete(), 'manifest.json': served });
  await loads();
});

it('takes a modified build with its own manifest', async () => {
  const other = Buffer.from('my own build');
  serve({ ...complete(), 'engine.wasm': other, 'manifest.json': manifest({ files: { 'engine.wasm': { sha256: sha256(other) } } }) });
  expect(Buffer.from((await fetchEngine(BASE)).binary)).toEqual(other);
});

it.each(['engine.mjs', 'engine.wasm'])('names %s when it is missing', async (file) => {
  serve({ ...complete(), [file]: undefined });
  await expect(fetchEngine(BASE)).rejects.toMatchObject({ detail: { code: 'worker_asset', asset: { file, problem: 'missing' } } });
});

it.each([
  ['engine.mjs', { 'engine.mjs': Buffer.from('old') }],
  ['engine.wasm', { 'engine.wasm': Buffer.from('old') }],
  ['engine.wasm', { 'manifest.json': manifest({ interface: ENGINE_INTERFACE + 1 }) }],
])('names %s when it is from another version', async (file, files) => {
  const request = serve({ ...complete(), ...files });
  await expect(fetchEngine(BASE)).rejects.toMatchObject({ detail: { code: 'worker_asset', asset: { file, problem: 'mismatched' } } });
  expect(request).toHaveBeenCalledTimes(6);
});

it('gets past a file that the browser kept from before an update', async () => {
  serve(complete(), { 'engine.wasm': Buffer.from('old') });
  await loads();
});

describe('add-ons', () => {
  const files: ['wmv.mjs', 'wmv.wasm'] = ['wmv.mjs', 'wmv.wasm'];
  const listed = {
    interface: ENGINE_INTERFACE,
    files: { 'wmv.mjs': { sha256: sha256(script) }, 'wmv.wasm': { sha256: sha256(binary) } },
    addons: [{ files, codecs: ['wmv3', 'wmav2'] }],
  };
  const served = (): Files => ({ 'wmv.mjs': script, 'wmv.wasm': binary });
  const get = () => fetchPair(BASE, files, async () => listed);

  /** Has memory of its own, like each instance. */
  const makeModule = (source = 64) => {
    const module = { HEAPU8: new Uint8Array(256), _malloc: () => 100, _free: jest.fn(), _lb_source: jest.fn(() => source) };
    return module as typeof module & Awaited<ReturnType<Awaited<ReturnType<Parameters<typeof findAddons>[1]>>>>;
  };

  it('come with files that match the manifest of the engine', async () => {
    const request = serve(served());
    expect(Buffer.from((await get()).binary)).toEqual(binary);
    expect(request.mock.calls.map(([url]) => url)).toEqual([`${BASE}/wmv.mjs`, `${BASE}/wmv.wasm`]);
  });

  it('get past a file that the browser kept from before an update', async () => {
    serve(served(), { 'wmv.wasm': Buffer.from('old') });
    expect(Buffer.from((await get()).binary)).toEqual(binary);
  });

  it.each(files)('name %s when it was not copied, or is from another build', async (file) => {
    serve({ ...served(), [file]: undefined });
    await expect(get()).rejects.toMatchObject({ detail: { code: 'worker_asset', asset: { file, problem: 'missing' } } });
    const request = serve({ ...served(), [file]: Buffer.from('old') });
    await expect(get()).rejects.toMatchObject({ detail: { code: 'worker_asset', asset: { file, problem: 'mismatched' } } });
    expect(request).toHaveBeenCalledTimes(4);
  });

  it.each([['an engine without any', {}], ['no manifest', undefined]])('are not there with %s', (_what, found) => {
    expect(findAddons(found, jest.fn()).has('wmv3')).toBe(false);
  });

  it('are downloaded once, for an instance per stream', async () => {
    const modules = [makeModule(), makeModule()];
    let made = 0;
    const load = jest.fn(async () => async () => modules[made++]);
    const addons = findAddons(listed, load);
    expect([addons.has('wmv3'), addons.has('wmav2'), addons.has('h264')]).toEqual([true, true, false]);
    await addons.load('wmv3');
    expect(made).toBe(0);
    const params = Uint8Array.of(3, 1, 4);
    await expect(addons.open('wmv3', params)).resolves.toEqual({ module: modules[0], engine: 64 });
    await expect(addons.open('wmav2', params)).resolves.toEqual({ module: modules[1], engine: 64 });
    expect(load.mock.calls).toEqual([[files]]);
    expect([...modules[0].HEAPU8.subarray(100, 103)]).toEqual([3, 1, 4]);
    expect(modules[0]._lb_source).toHaveBeenCalledWith(100);
    expect(modules[0]._free).toHaveBeenCalledWith(100);
  });

  it('can be downloaded after a failure', async () => {
    serve({});
    const addons = findAddons(listed, async () => { await get(); return async () => makeModule(); });
    await expect(addons.load('wmv3')).rejects.toMatchObject({ detail: { code: 'worker_asset' } });
    serve(served());
    await expect(addons.open('wmv3', new Uint8Array(4))).resolves.toMatchObject({ engine: 64 });
  });

  it('do not blame the file when the memory is full', async () => {
    const full = new RangeError('could not allocate memory');
    await expect(findAddons(listed, async () => async () => { throw full; }).open('wmv3', new Uint8Array(4))).rejects.toBe(full);
  });

  it.each([
    ['that the browser does not compile', async () => { throw new WebAssembly.CompileError('no magic word'); }],
    ['that does not fit its script', async () => async () => { throw new WebAssembly.LinkError('no such import'); }],
    ['that does not know the FFmpeg of the engine', async () => async () => makeModule(0)],
  ])('name a file %s', async (_what, load) => {
    await expect(findAddons(listed, load).open('wmv3', new Uint8Array(4)))
      .rejects.toMatchObject({ detail: { code: 'worker_asset', asset: { file: 'wmv.wasm', problem: 'mismatched' } } });
  });
});

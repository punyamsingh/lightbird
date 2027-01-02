import { createHash, webcrypto } from 'node:crypto';
import { ENGINE_INTERFACE, fetchEngine } from '../../src/engine/engine-module';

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

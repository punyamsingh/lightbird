import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';
import type { WorkerInbound } from '../src/workers/ffmpeg-worker';

jest.mock('@ffmpeg/ffmpeg', () => ({
  FFFSType: { WORKERFS: 'WORKERFS' },
  FFmpeg: jest.fn(),
}));
jest.mock('@ffmpeg/util', () => ({ fetchFile: jest.fn() }));

const stream = '  Stream #0:0: Video: h264';
let onLog: (event: { message: string }) => void;
const ffmpeg = {
  load: jest.fn(),
  terminate: jest.fn(),
  createDir: jest.fn(),
  mount: jest.fn(),
  unmount: jest.fn(),
  deleteDir: jest.fn(),
  on: jest.fn((_event, handler: typeof onLog) => { onLog = handler; }),
  off: jest.fn(),
  exec: jest.fn(),
};

const serve = jest.fn();
const answer = (ok: boolean, type = 'application/wasm') =>
  ({ ok, headers: new Headers({ 'content-type': type }), arrayBuffer: async () => new ArrayBuffer(1) });

beforeAll(async () => {
  globalThis.fetch = serve;
  URL.createObjectURL = jest.fn(() => 'blob:core');
  URL.revokeObjectURL = jest.fn();
  jest.mocked(FFmpeg).mockImplementation(() => ffmpeg as unknown as FFmpeg);
  await import('../src/workers/ffmpeg-worker');
});

afterAll(() => { self.onmessage = null; });

beforeEach(() => {
  jest.clearAllMocks();
  serve.mockResolvedValue(answer(true));
  ffmpeg.mount.mockResolvedValue(true);
  ffmpeg.exec.mockImplementation(async () => {
    onLog({ message: stream });
    return 1;
  });
});

function probe(file: File): Promise<unknown> {
  return new Promise(resolve => {
    const reply = jest.spyOn(self, 'postMessage').mockImplementation(message => {
      reply.mockRestore();
      resolve(message);
    });
    const data: WorkerInbound = { id: 'metadata', type: 'PROBE', payload: { file }, baseURL: 'https://cdn.example/player' };
    self.dispatchEvent(new MessageEvent('message', { data }));
  });
}

describe('without a working FFmpeg core', () => {
  const mkv = () => new File([], 'example.mkv');

  it.each([
    ['is not there', () => answer(false)],
    ['is answered with a page', () => answer(true, 'text/html; charset=utf-8')],
    ['cannot be reached', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('names a file that %s', async (_, reply) => {
    serve.mockImplementation(async (url: string) => (url.endsWith('.wasm') ? reply() : answer(true)));
    await expect(probe(mkv())).resolves.toMatchObject({
      type: 'ERROR', code: 'worker_asset', asset: { file: 'ffmpeg-core.wasm', problem: 'missing' },
    });
    expect(serve).toHaveBeenCalledWith('https://cdn.example/player/ffmpeg-core.wasm', expect.anything());
    expect(ffmpeg.load).not.toHaveBeenCalled();
  });

  it.each([
    ['Error: failed to import ffmpeg-core.js', { file: 'ffmpeg-core.js', problem: 'mismatched' }],
    ["Error: Cannot find module 'blob:core'", { file: 'ffmpeg-core.js', problem: 'mismatched' }],
    ['RuntimeError: Aborted(LinkError: WebAssembly.instantiate())', { file: 'ffmpeg-core.wasm', problem: 'mismatched' }],
    ['RuntimeError: null function', { file: 'ffmpeg-core.wasm', problem: 'mismatched' }],
    ['RuntimeError: Aborted(RangeError: WebAssembly.Memory(): could not allocate memory)', undefined],
  ])('explains "%s" and downloads the files again next time', async (reason, asset) => {
    ffmpeg.load.mockRejectedValueOnce(reason);
    const reply = await probe(mkv()) as { code: string; asset?: object };
    expect(reply.code).toBe('worker_asset');
    if (asset) expect(reply.asset).toMatchObject(asset);
    else expect(reply.asset).toBeUndefined();
    expect(serve).toHaveBeenCalledTimes(2);
  });
});

it('mounts the original File read-only and returns the input log without fetching the file', async () => {
  const file = new File([], 'example.mkv');
  await expect(probe(file)).resolves.toEqual({ id: 'metadata', type: 'PROBE_DONE', logs: stream });
  expect(ffmpeg.mount).toHaveBeenCalledWith('WORKERFS', {
    blobs: [{ name: 'input.mkv', data: file }],
  }, '/probe');
  expect(ffmpeg.exec).toHaveBeenCalledWith(['-hide_banner', '-i', '/probe/input.mkv']);
  expect(fetchFile).not.toHaveBeenCalled();
  expect(ffmpeg.unmount).toHaveBeenCalledWith('/probe');
  expect(ffmpeg.deleteDir).toHaveBeenCalledWith('/probe');
});

it('reports insufficient metadata and unmounts before the next probe', async () => {
  ffmpeg.exec.mockResolvedValueOnce(1);
  const file = new File([], 'truncated.mkv');
  await expect(probe(file)).resolves.toMatchObject({ type: 'ERROR', code: 'corrupt' });
  expect(ffmpeg.unmount).toHaveBeenCalledWith('/probe');
  await expect(probe(new File([], 'next.mkv'))).resolves.toMatchObject({ type: 'PROBE_DONE' });
});

it('discards the failed FFmpeg instance and starts a fresh probe', async () => {
  ffmpeg.exec.mockRejectedValueOnce(new DOMException('File is unavailable', 'NotReadableError'));
  await expect(probe(new File([], 'revoked.mkv'))).resolves.toMatchObject({ type: 'ERROR' });
  expect(ffmpeg.unmount).toHaveBeenCalledWith('/probe');
  expect(ffmpeg.deleteDir).toHaveBeenCalledWith('/probe');
  expect(ffmpeg.terminate).toHaveBeenCalledTimes(1);
  expect(ffmpeg.deleteDir.mock.invocationCallOrder[0]).toBeLessThan(ffmpeg.terminate.mock.invocationCallOrder[0]);
  expect(fetchFile).not.toHaveBeenCalled();

  await expect(probe(new File([], 'next.mkv'))).resolves.toMatchObject({ type: 'PROBE_DONE' });
  expect(FFmpeg).toHaveBeenCalledTimes(1);
  expect(ffmpeg.load).toHaveBeenCalledTimes(1);
});

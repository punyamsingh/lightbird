import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';
import type { WorkerInbound } from '../src/workers/ffmpeg-worker';

jest.mock('@ffmpeg/ffmpeg', () => ({
  FFFSType: { WORKERFS: 'WORKERFS' },
  FFmpeg: jest.fn(),
}));
jest.mock('@ffmpeg/util', () => ({ toBlobURL: jest.fn(), fetchFile: jest.fn() }));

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

beforeAll(async () => {
  jest.mocked(FFmpeg).mockImplementation(() => ffmpeg as unknown as FFmpeg);
  await import('../src/workers/ffmpeg-worker');
});

afterAll(() => { self.onmessage = null; });

beforeEach(() => {
  jest.clearAllMocks();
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
    const data: WorkerInbound = { id: 'metadata', type: 'PROBE', payload: { file } };
    self.dispatchEvent(new MessageEvent('message', { data }));
  });
}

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

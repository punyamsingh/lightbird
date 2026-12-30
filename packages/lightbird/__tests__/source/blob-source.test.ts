import { BlobSource } from '../../src/source/blob-source';

const bytes = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
const source = () => new BlobSource(new Blob([bytes]));

test('reads the requested slice', async () => {
  const blob = source();
  expect(blob.size).toBe(1000);
  expect(Array.from(await blob.read(300, 5))).toEqual(Array.from(bytes.slice(300, 305)));
});

test('returns fewer bytes at the end and none after it', async () => {
  expect(await source().read(990, 100)).toHaveLength(10);
  expect(await source().read(1000, 100)).toHaveLength(0);
});

test('loads only the slice, not the whole file', async () => {
  const blob = new Blob([bytes]);
  const slice = jest.spyOn(blob, 'slice');
  const read = jest.spyOn(FileReader.prototype, 'readAsArrayBuffer');
  await new BlobSource(blob).read(100, 20);
  expect(slice).toHaveBeenCalledWith(100, 120);
  expect(read.mock.calls.map(([part]) => part.size)).toEqual([20]);
  read.mockRestore();
});

test('sources over equal files have different ids', () => {
  expect(source().id).not.toBe(source().id);
});

test('aborts an open read', async () => {
  const stop = jest.spyOn(FileReader.prototype, 'abort');
  const controller = new AbortController();
  const read = source().read(0, 500, controller.signal);
  controller.abort();
  await expect(read).rejects.toMatchObject({ name: 'AbortError' });
  expect(stop).toHaveBeenCalledTimes(1);
  stop.mockRestore();
});

test('rejects when the signal is already aborted', async () => {
  await expect(source().read(0, 1, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
});

test('close aborts open reads and refuses new ones', async () => {
  const blob = source();
  const read = blob.read(0, 500);
  blob.close();
  await expect(read).rejects.toMatchObject({ name: 'AbortError' });
  await expect(blob.read(0, 1)).rejects.toMatchObject({ name: 'InvalidStateError' });
});

test('passes on the reason a file cannot be read', async () => {
  const failure = new DOMException('changed on disk', 'NotReadableError');
  const read = jest.spyOn(FileReader.prototype, 'readAsArrayBuffer').mockImplementation(function (this: FileReader) {
    Object.defineProperty(this, 'error', { value: failure });
    this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>);
  });
  await expect(source().read(0, 1)).rejects.toBe(failure);
  read.mockRestore();
});

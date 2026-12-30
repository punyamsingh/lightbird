import { saveTorrentFile } from '../src/save-torrent-file';

const MB = 1024 * 1024;
const content = new Uint8Array(9 * MB).map((_, i) => i % 251);

function torrentFile({ stopAt = Infinity } = {}) {
  return {
    name: 'Film.mkv',
    length: content.length,
    async *[Symbol.asyncIterator]({ start, end }: { start: number; end: number }) {
      for (let at = start; at <= end && at < stopAt; at += MB) yield content.subarray(at, Math.min(at + MB, end + 1));
    },
  };
}

function savePicker() {
  const parts: Uint8Array[] = [];
  const target = { write: jest.fn(async (part: Uint8Array) => { parts.push(part); }), close: jest.fn(async () => {}), abort: jest.fn(async () => {}) };
  const pick = jest.fn(async () => ({ createWritable: async () => target }));
  Object.assign(window, { showSaveFilePicker: pick });
  return { target, pick, saved: () => Buffer.concat(parts) };
}

let click: jest.SpyInstance;
let blob: Blob;
const signal = new AbortController().signal;
beforeEach(() => {
  click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  Object.assign(URL, { createObjectURL: (value: Blob) => { blob = value; return 'blob:video'; }, revokeObjectURL: jest.fn() });
});
afterEach(() => {
  delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  jest.restoreAllMocks();
});

it('writes the file where the viewer chooses, also when it is still downloading', async () => {
  const { target, pick, saved } = savePicker();
  const onProgress = jest.fn();
  await expect(saveTorrentFile(torrentFile(), { signal, onProgress })).resolves.toBe('saved');
  expect(pick).toHaveBeenCalledWith({ suggestedName: 'Film.mkv' });
  expect(saved().equals(Buffer.from(content))).toBe(true);
  expect(target.close).toHaveBeenCalled();
  expect(onProgress).toHaveBeenLastCalledWith(1);
  expect(click).not.toHaveBeenCalled();
});

it('does nothing when the viewer closes the dialog', async () => {
  Object.assign(window, { showSaveFilePicker: async () => { throw new DOMException('', 'AbortError'); } });
  await expect(saveTorrentFile(torrentFile(), { signal })).resolves.toBe('cancelled');
  expect(click).not.toHaveBeenCalled();
});

it.each([['stopped', {}, true], ['cut off from its torrent', { stopAt: 5 * MB }, false]])('leaves no half file when %s', async (_, options, abort) => {
  const { target } = savePicker();
  const controller = new AbortController();
  const saving = saveTorrentFile(torrentFile(options), { signal: controller.signal, onProgress: () => { if (abort) controller.abort(); } });
  await expect(saving).rejects.toBeTruthy();
  expect(target.abort).toHaveBeenCalled();
  expect(target.close).not.toHaveBeenCalled();
});

/** jsdom's Blob cannot be read directly. */
const read = (value: Blob) => new Promise<Buffer>((resolve) => {
  const reader = new FileReader();
  reader.onload = () => resolve(Buffer.from(reader.result as ArrayBuffer));
  reader.readAsArrayBuffer(value);
});

it.each([
  ['cannot ask for a place', undefined],
  ['refuses to ask here', async () => { throw new DOMException('', 'SecurityError'); }],
])('hands the complete video to the browser as a download when it %s', async (_, showSaveFilePicker) => {
  if (showSaveFilePicker) Object.assign(window, { showSaveFilePicker });
  const onProgress = jest.fn(() => expect(click).not.toHaveBeenCalled());
  await expect(saveTorrentFile(torrentFile(), { signal, onProgress })).resolves.toBe('downloading');
  expect(onProgress).toHaveBeenLastCalledWith(1);
  const link = click.mock.contexts[0] as HTMLAnchorElement;
  // Not the address of the stream: a download from there skips the service worker and gets a 404 page.
  expect([link.href, link.download]).toEqual(['blob:video', 'Film.mkv']);
  expect((await read(blob)).equals(Buffer.from(content))).toBe(true);
});

it('refers to what is on disk, and holds only the rest in memory', async () => {
  const PIECE = 3 * MB;
  const storedPart = jest.fn(async (start: number) => {
    const piece = Math.floor(start / PIECE);
    return piece === 1 ? undefined : new Blob([content.subarray(start, (piece + 1) * PIECE)]);
  });
  await saveTorrentFile(torrentFile(), { signal }, storedPart);
  expect((await read(blob)).equals(Buffer.from(content))).toBe(true);
  expect(storedPart.mock.calls.flat()).toEqual([0, 3 * MB, 4 * MB, 5 * MB, 6 * MB]);
});

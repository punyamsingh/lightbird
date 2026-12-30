import { saveTorrentFile } from '../src/save-torrent-file';

const MB = 1024 * 1024;
const content = new Uint8Array(9 * MB).map((_, i) => i % 251);

function torrentFile({ done = false, stopAt = Infinity } = {}) {
  return {
    name: 'Film.mkv',
    length: content.length,
    done,
    streamURL: 'http://localhost/webtorrent/abc/Film.mkv',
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
const signal = new AbortController().signal;
beforeEach(() => { click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {}); });
afterEach(() => {
  delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  jest.restoreAllMocks();
});

it('writes the file where the viewer chooses, also when it is still downloading', async () => {
  const { target, pick, saved } = savePicker();
  const onProgress = jest.fn();
  await expect(saveTorrentFile(torrentFile(), { signal, onProgress })).resolves.toBe(true);
  expect(pick).toHaveBeenCalledWith({ suggestedName: 'Film.mkv' });
  expect(saved().equals(Buffer.from(content))).toBe(true);
  expect(target.close).toHaveBeenCalled();
  expect(onProgress).toHaveBeenLastCalledWith(1);
  expect(click).not.toHaveBeenCalled();
});

it('does nothing when the viewer closes the dialog', async () => {
  Object.assign(window, { showSaveFilePicker: async () => { throw new DOMException('', 'AbortError'); } });
  await expect(saveTorrentFile(torrentFile(), { signal })).resolves.toBe(false);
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

it.each([
  ['cannot ask for a place', undefined],
  ['refuses to ask here', async () => { throw new DOMException('', 'SecurityError'); }],
])('downloads the complete file like any other when the browser %s', async (_, showSaveFilePicker) => {
  if (showSaveFilePicker) Object.assign(window, { showSaveFilePicker });
  const onProgress = jest.fn(() => expect(click).not.toHaveBeenCalled());
  await expect(saveTorrentFile(torrentFile(), { signal, onProgress })).resolves.toBe(true);
  expect(onProgress).toHaveBeenLastCalledWith(1);
  const link = click.mock.contexts[0] as HTMLAnchorElement;
  expect([link.href, link.download]).toEqual(['http://localhost/webtorrent/abc/Film.mkv', 'Film.mkv']);
});

/**
 * @jest-environment jsdom
 */
import { clearOldDownloads } from "@/lib/clear-old-downloads";

const removeEntry = jest.fn(async () => {});
function storage(entries: Record<string, "directory" | "file">) {
  Object.defineProperty(navigator, "storage", {
    configurable: true,
    value: {
      getDirectory: async () => ({
        removeEntry,
        async *[Symbol.asyncIterator]() {
          for (const [name, kind] of Object.entries(entries)) yield [name, { kind }];
        },
      }),
    },
  });
}

beforeEach(() => {
  localStorage.clear();
  removeEntry.mockClear();
});
afterEach(() => {
  delete (navigator as { storage?: unknown }).storage;
  delete (navigator as { locks?: unknown }).locks;
});

it("removes the torrents that nothing keeps track of, once", async () => {
  localStorage.setItem("lightbird-torrent-files", JSON.stringify([{ folder: 'My "best" film - 0123abcd' }]));
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { query: async () => ({ held: [{ name: "lightbird-torrent:Open elsewhere - 4567cdef" }] }) },
  });
  storage({
    "Open elsewhere - 4567cdef": "directory",
    "Old film - 89abcdef": "directory",
    'My "best" film - 0123abcd': "directory",
    "Something else": "directory",
    "A file - 89abcdef": "file",
  });
  await clearOldDownloads();
  expect(removeEntry.mock.calls).toEqual([["Old film - 89abcdef", { recursive: true }]]);
  await clearOldDownloads();
  expect(removeEntry).toHaveBeenCalledTimes(1);
});

it("does nothing in a browser without this storage", async () => {
  await expect(clearOldDownloads()).resolves.toBeUndefined();
  expect(localStorage.length).toBe(0);
});

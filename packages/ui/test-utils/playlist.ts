import type { PlaylistItem } from '@lightbird/core';

/**
 * The real usePlaylist, for tests that add local files. Its addFiles waits for
 * each file's metadata, which jsdom never loads, so this one adds the items
 * straight away. Use it from a jest.mock factory for '@lightbird/core/react'.
 */
export function usePlaylistWithInstantFiles() {
  const playlist = jest.requireActual('@lightbird/core/react').usePlaylist();
  const addFiles = async (files: File[]) => {
    const items: PlaylistItem[] = files.map((file) => ({
      id: file.name, name: file.name, url: `blob:${file.name}`, type: 'video', file,
    }));
    playlist.setPlaylist((previous: PlaylistItem[]) => [...previous, ...items]);
    return items;
  };
  return { ...playlist, addFiles };
}

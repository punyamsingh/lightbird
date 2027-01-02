import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import PlaylistPanel from '../src/playlist-panel';
import type { PlaylistItem } from '@lightbird/core';

// Mock @dnd-kit to avoid needing pointer events in jsdom
jest.mock('@dnd-kit/core', () => ({
  DndContext: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  closestCenter: jest.fn(),
  PointerSensor: jest.fn(), KeyboardSensor: jest.fn(),
  useSensor: jest.fn(), useSensors: jest.fn(() => []),
}));
jest.mock('@dnd-kit/sortable', () => ({
  SortableContext: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  verticalListSortingStrategy: jest.fn(),
  useSortable: () => ({
    attributes: {},
    listeners: {},
    setNodeRef: jest.fn(),
    transform: null,
    transition: null,
    isDragging: false,
  }),
  arrayMove: (arr: unknown[], from: number, to: number) => {
    const result = [...arr];
    const [removed] = result.splice(from, 1);
    result.splice(to, 0, removed);
    return result;
  },
}));
jest.mock('@dnd-kit/utilities', () => ({
  CSS: { Transform: { toString: () => '' } },
}));

// Mock m3u-parser to avoid DOM side effects in export tests
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  exportPlaylist: jest.fn(),
  parseM3U8: jest.fn().mockReturnValue([]),
}));

const idleTorrentStatus = {
  status: 'idle' as const,
  torrentName: '',
  numPeers: 0,
  downloadSpeed: 0,
  uploadSpeed: 0,
  progress: 0,
  error: null,
};

const defaultProps = {
  playlist: [] as PlaylistItem[],
  currentVideoIndex: null,
  onSelectVideo: jest.fn(),
  onFilesAdded: jest.fn(),
  onFolderFilesAdded: jest.fn(),
  onAddStream: jest.fn(),
  onAddMagnet: jest.fn().mockResolvedValue(true),
  torrentStatus: idleTorrentStatus,
  showMagnet: true,
  onRemoveItem: jest.fn(),
  onReorder: jest.fn(),
  onImportM3U: jest.fn(),
  isOpen: true,
  isPinned: false,
  size: 'md' as const,
  onToggle: jest.fn(),
  onTogglePin: jest.fn(),
  onSizeChange: jest.fn(),
};

const mockPlaylist: PlaylistItem[] = [
  { id: 'id-1', name: 'Video 1.mp4', url: 'blob:url1', type: 'video' },
  { id: 'id-2', name: 'Video 2.mkv', url: 'blob:url2', type: 'video' },
  { id: 'id-3', name: 'Live Stream', url: 'http://example.com/stream', type: 'stream' },
];

describe('PlaylistPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders an empty state message when playlist is empty', () => {
    render(<PlaylistPanel {...defaultProps} />);
    expect(screen.getByText(/Your playlist is empty/)).toBeInTheDocument();
  });

  it('renders each playlist item name', () => {
    render(<PlaylistPanel {...defaultProps} playlist={mockPlaylist} />);
    expect(screen.getByText('Video 1.mp4')).toBeInTheDocument();
    expect(screen.getByText('Video 2.mkv')).toBeInTheDocument();
    expect(screen.getByText('Live Stream')).toBeInTheDocument();
  });

  it('does not render the empty state when playlist has items', () => {
    render(<PlaylistPanel {...defaultProps} playlist={mockPlaylist} />);
    expect(screen.queryByText(/Your playlist is empty/)).not.toBeInTheDocument();
  });

  it('applies visual distinction to the currently playing item', () => {
    render(<PlaylistPanel {...defaultProps} playlist={mockPlaylist} currentVideoIndex={1} />);
    // The active item wrapper div has bg-primary class
    const activeItem = screen.getByText('Video 2.mkv').closest('button');
    // The parent div should have bg-primary class
    expect(activeItem?.parentElement?.className).toContain('bg-primary');
  });

  it('does not mark other items as active', () => {
    render(<PlaylistPanel {...defaultProps} playlist={mockPlaylist} currentVideoIndex={0} />);
    const inactiveItem = screen.getByText('Video 2.mkv').closest('button');
    expect(inactiveItem?.parentElement?.className).not.toContain('bg-primary');
  });

  it('calls onSelectVideo with the correct index when an item is clicked', () => {
    render(<PlaylistPanel {...defaultProps} playlist={mockPlaylist} />);
    fireEvent.click(screen.getByText('Video 2.mkv'));
    expect(defaultProps.onSelectVideo).toHaveBeenCalledWith(1);
  });

  it('calls onSelectVideo with index 0 for the first item', () => {
    render(<PlaylistPanel {...defaultProps} playlist={mockPlaylist} />);
    fireEvent.click(screen.getByText('Video 1.mp4'));
    expect(defaultProps.onSelectVideo).toHaveBeenCalledWith(0);
  });

  it('calls onAddStream with the entered URL on form submit', () => {
    render(<PlaylistPanel {...defaultProps} />);
    const urlInput = screen.getByPlaceholderText('Enter stream URL');
    fireEvent.change(urlInput, { target: { value: 'http://example.com/stream.m3u8' } });
    fireEvent.submit(urlInput.closest('form')!);
    expect(defaultProps.onAddStream).toHaveBeenCalledWith('http://example.com/stream.m3u8');
  });

  it('clears the URL input after a stream is added', () => {
    render(<PlaylistPanel {...defaultProps} />);
    const urlInput = screen.getByPlaceholderText('Enter stream URL') as HTMLInputElement;
    fireEvent.change(urlInput, { target: { value: 'http://example.com/stream.m3u8' } });
    fireEvent.submit(urlInput.closest('form')!);
    expect(urlInput.value).toBe('');
  });

  it('does not call onAddStream when stream URL is empty', () => {
    render(<PlaylistPanel {...defaultProps} />);
    const urlInput = screen.getByPlaceholderText('Enter stream URL');
    fireEvent.submit(urlInput.closest('form')!);
    expect(defaultProps.onAddStream).not.toHaveBeenCalled();
  });

  it('calls onToggle when the collapse button is clicked', () => {
    render(<PlaylistPanel {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /collapse/i }));
    expect(defaultProps.onToggle).toHaveBeenCalledTimes(1);
  });

  it('calls onTogglePin when the pin button is clicked', () => {
    render(<PlaylistPanel {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /pin playlist/i }));
    expect(defaultProps.onTogglePin).toHaveBeenCalledTimes(1);
  });

  it('calls onSizeChange when the resize button is clicked', () => {
    render(<PlaylistPanel {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /resize playlist/i }));
    expect(defaultProps.onSizeChange).toHaveBeenCalledTimes(1);
  });

  it('shows collapsed drawer strip when isOpen is false', () => {
    render(<PlaylistPanel {...defaultProps} isOpen={false} />);
    expect(screen.getByRole('button', { name: /expand playlist/i })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Enter stream URL')).not.toBeInTheDocument();
  });

  it('calls onToggle when the expand button is clicked in collapsed state', () => {
    render(<PlaylistPanel {...defaultProps} isOpen={false} />);
    fireEvent.click(screen.getByRole('button', { name: /expand playlist/i }));
    expect(defaultProps.onToggle).toHaveBeenCalledTimes(1);
  });

  it('shows item count badge in collapsed state when playlist has items', () => {
    render(<PlaylistPanel {...defaultProps} isOpen={false} playlist={mockPlaylist} />);
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('shows Unpin label when isPinned is true', () => {
    render(<PlaylistPanel {...defaultProps} isPinned={true} />);
    expect(screen.getByRole('button', { name: /unpin playlist/i })).toBeInTheDocument();
  });

  it('renders a remove button for each playlist item', () => {
    render(<PlaylistPanel {...defaultProps} playlist={mockPlaylist} />);
    const removeButtons = screen.getAllByRole('button', { name: /remove from playlist/i });
    expect(removeButtons).toHaveLength(mockPlaylist.length);
  });

  it('calls onRemoveItem with the correct index when remove is clicked', () => {
    render(<PlaylistPanel {...defaultProps} playlist={mockPlaylist} />);
    const removeButtons = screen.getAllByRole('button', { name: /remove from playlist/i });
    fireEvent.click(removeButtons[1]);
    expect(defaultProps.onRemoveItem).toHaveBeenCalledWith(1);
  });

  it('shows an Export button when playlist has items', () => {
    render(<PlaylistPanel {...defaultProps} playlist={mockPlaylist} />);
    expect(screen.getByRole('button', { name: /export playlist/i })).toBeInTheDocument();
  });

  it('does not show Export button when playlist is empty', () => {
    render(<PlaylistPanel {...defaultProps} />);
    expect(screen.queryByRole('button', { name: /export playlist/i })).not.toBeInTheDocument();
  });

  it('shows an Import Playlist button', () => {
    render(<PlaylistPanel {...defaultProps} />);
    expect(screen.getByRole('button', { name: /import playlist/i })).toBeInTheDocument();
  });

  it('shows the Open Folder button', () => {
    render(<PlaylistPanel {...defaultProps} />);
    expect(screen.getByRole('button', { name: /open folder/i })).toBeInTheDocument();
  });

  it('adds every kind of video in a folder, in order, and leaves other files out', () => {
    const onFolderFilesAdded = jest.fn();
    const { container } = render(<PlaylistPanel {...defaultProps} onFolderFilesAdded={onFolderFilesAdded} />);
    const videos = ['1.mp4', '2.m4v', '3.mov', '4.mkv', '5.webm', '6.avi', '7.wmv', '8.flv', '9.ts',
      '10.MTS', '11.m2ts', '12.mpg', '13.mpeg', '14.VOB', '15.asf'];
    const files = ['notes.txt', 'notes.2ts', 'cover.jpg', 'film.srt', ...[...videos].reverse()].map((name) => new File(['x'], name));
    fireEvent.change(container.querySelector('input[webkitdirectory]')!, { target: { files } });
    expect(onFolderFilesAdded.mock.calls[0][0].map(({ name }: File) => name)).toEqual(videos);
  });

  it('shows sort control when playlist has more than 1 item', () => {
    render(<PlaylistPanel {...defaultProps} playlist={mockPlaylist} />);
    expect(screen.getByRole('combobox', { name: /sort playlist/i })).toBeInTheDocument();
  });

  it('does not show sort control when playlist has 1 or fewer items', () => {
    render(<PlaylistPanel {...defaultProps} playlist={[mockPlaylist[0]]} />);
    expect(screen.queryByRole('combobox', { name: /sort playlist/i })).not.toBeInTheDocument();
  });

  it('shows duration badge when item has a duration', () => {
    const playlistWithDuration: PlaylistItem[] = [
      { id: 'id-1', name: 'Video.mp4', url: 'blob:url1', type: 'video', duration: 125 },
    ];
    render(<PlaylistPanel {...defaultProps} playlist={playlistWithDuration} />);
    // 125 seconds = 2:05
    expect(screen.getByText('2:05')).toBeInTheDocument();
  });

  // ── Magnet link UI ────────────────────────────────────────────────────────

  it('shows Add Magnet Link button when showMagnet is true', () => {
    render(<PlaylistPanel {...defaultProps} showMagnet={true} />);
    expect(screen.getByRole('button', { name: /add magnet link/i })).toBeInTheDocument();
  });

  it('hides Add Magnet Link button when showMagnet is false', () => {
    render(<PlaylistPanel {...defaultProps} showMagnet={false} />);
    expect(screen.queryByRole('button', { name: /add magnet link/i })).not.toBeInTheDocument();
  });

  it('reveals the magnet input form when the magnet button is clicked', () => {
    render(<PlaylistPanel {...defaultProps} />);
    expect(screen.queryByPlaceholderText(/magnet:\?xt/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /add magnet link/i }));
    expect(screen.getByPlaceholderText(/magnet:\?xt/i)).toBeInTheDocument();
  });

  it('calls onAddMagnet with the typed URI when the magnet form is submitted', async () => {
    const onAddMagnet = jest.fn().mockResolvedValue(true);
    render(<PlaylistPanel {...defaultProps} onAddMagnet={onAddMagnet} />);
    fireEvent.click(screen.getByRole('button', { name: /add magnet link/i }));
    const input = screen.getByPlaceholderText(/magnet:\?xt/i);
    fireEvent.change(input, { target: { value: 'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10' } });
    await act(async () => {
      fireEvent.submit(input.closest('form')!);
    });
    expect(onAddMagnet).toHaveBeenCalledWith('magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10');
  });

  it('clears the input and closes the magnet form when onAddMagnet resolves true', async () => {
    const onAddMagnet = jest.fn().mockResolvedValue(true);
    render(<PlaylistPanel {...defaultProps} onAddMagnet={onAddMagnet} />);
    fireEvent.click(screen.getByRole('button', { name: /add magnet link/i }));
    const input = screen.getByPlaceholderText(/magnet:\?xt/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10' } });
    await act(async () => {
      fireEvent.submit(input.closest('form')!);
    });
    // Form should be hidden and input cleared
    await waitFor(() => {
      expect(screen.queryByPlaceholderText(/magnet:\?xt/i)).not.toBeInTheDocument();
    });
  });

  it('keeps the input visible when onAddMagnet resolves false (disclaimer flow)', async () => {
    const onAddMagnet = jest.fn().mockResolvedValue(false);
    render(<PlaylistPanel {...defaultProps} onAddMagnet={onAddMagnet} />);
    fireEvent.click(screen.getByRole('button', { name: /add magnet link/i }));
    const input = screen.getByPlaceholderText(/magnet:\?xt/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10' } });
    await act(async () => {
      fireEvent.submit(input.closest('form')!);
    });
    // Input should still be present (disclaimer was triggered, not items added)
    expect(screen.getByPlaceholderText(/magnet:\?xt/i)).toBeInTheDocument();
  });

  it('shows an error message when onAddMagnet rejects', async () => {
    const onAddMagnet = jest.fn().mockRejectedValue(new Error('Not a valid magnet link'));
    render(<PlaylistPanel {...defaultProps} onAddMagnet={onAddMagnet} />);
    fireEvent.click(screen.getByRole('button', { name: /add magnet link/i }));
    const input = screen.getByPlaceholderText(/magnet:\?xt/i);
    fireEvent.change(input, { target: { value: 'not-a-magnet' } });
    await act(async () => {
      fireEvent.submit(input.closest('form')!);
    });
    await waitFor(() => {
      expect(screen.getByText('Not a valid magnet link')).toBeInTheDocument();
    });
  });

  it('shows "Fetching torrent info…" when torrentStatus is loading-metadata', () => {
    render(<PlaylistPanel {...defaultProps} torrentStatus={{ ...idleTorrentStatus, status: 'loading-metadata' }} />);
    fireEvent.click(screen.getByRole('button', { name: /add magnet link/i }));
    expect(screen.getByText(/fetching torrent info/i)).toBeInTheDocument();
  });

  it('disables the load button while loading metadata', () => {
    render(<PlaylistPanel {...defaultProps} torrentStatus={{ ...idleTorrentStatus, status: 'loading-metadata' }} />);
    fireEvent.click(screen.getByRole('button', { name: /add magnet link/i }));
    expect(screen.getByRole('button', { name: /load magnet link/i })).toBeDisabled();
  });

  it('shows download progress bar when torrentStatus is ready with progress < 1', () => {
    render(<PlaylistPanel {...defaultProps} torrentStatus={{ ...idleTorrentStatus, status: 'ready', progress: 0.45, numPeers: 7, downloadSpeed: 512 * 1024, uploadSpeed: 0, torrentName: 'Test', error: null }} />);
    expect(screen.getByText(/45%/)).toBeInTheDocument();
    expect(screen.getByText(/7 peers/)).toBeInTheDocument();
  });

  it('shows peer count with singular label when there is exactly 1 peer', () => {
    render(<PlaylistPanel {...defaultProps} torrentStatus={{ ...idleTorrentStatus, status: 'ready', progress: 0.1, numPeers: 1, downloadSpeed: 0, uploadSpeed: 0, torrentName: 'Test', error: null }} />);
    const el = screen.getByText(/· 1 peer/);
    expect(el).toBeInTheDocument();
    expect(el.textContent).not.toMatch(/peers/);
  });

  it('does not show progress bar when progress is 1 (complete)', () => {
    render(<PlaylistPanel {...defaultProps} torrentStatus={{ ...idleTorrentStatus, status: 'ready', progress: 1, numPeers: 3, downloadSpeed: 0, uploadSpeed: 0, torrentName: 'Test', error: null }} />);
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });
});


describe('mobile playlist', () => {
  it('opens as a labelled dialog and focuses the URL field on request', async () => {
    render(<PlaylistPanel {...defaultProps} compact focusUrl />);
    expect(screen.getByRole('dialog', { name: 'Playlist' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Video URL' })).toHaveFocus());
    expect(screen.queryByRole('button', { name: /Pin Playlist/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Video URL' }), { target: { value: 'https://example.com/movie.webm' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add video URL' }));
    expect(defaultProps.onAddStream).toHaveBeenCalledWith('https://example.com/movie.webm');
  });
  it('dismisses using the accessible close button', () => {
    render(<PlaylistPanel {...defaultProps} compact />);
    fireEvent.click(screen.getByRole('button', { name: 'Close', exact: true }));
    expect(defaultProps.onToggle).toHaveBeenCalled();
  });
  it('does not leave a closed sheet in the tab order', () => {
    render(<PlaylistPanel {...defaultProps} compact isOpen={false} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});

describe('hideWhenEmpty', () => {
  const sidebar = () => document.querySelector('.lb-playlist')!;

  it('takes a closed, empty sidebar out of the layout, the tab order, and the accessibility tree', () => {
    render(<PlaylistPanel {...defaultProps} isOpen={false} hideWhenEmpty />);
    expect(sidebar()).toHaveClass('w-0', 'border-l-0');
    expect(sidebar()).not.toHaveClass('w-11');
    expect(sidebar()).toHaveAttribute('inert');
    expect(sidebar()).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('button', { name: /expand playlist/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Video URL' })).not.toBeInTheDocument();
  });

  it('shows the sidebar when it is opened while still empty', () => {
    render(<PlaylistPanel {...defaultProps} isOpen hideWhenEmpty />);
    expect(sidebar()).toHaveClass('w-80');
    expect(sidebar()).not.toHaveAttribute('inert');
    expect(sidebar()).not.toHaveAttribute('aria-hidden');
    expect(screen.getByRole('textbox', { name: 'Video URL' })).toBeInTheDocument();
  });

  it('collapses to the strip, not out of sight, once the playlist has items', () => {
    render(<PlaylistPanel {...defaultProps} isOpen={false} hideWhenEmpty playlist={mockPlaylist} />);
    expect(sidebar()).toHaveClass('w-11');
    expect(sidebar()).not.toHaveAttribute('inert');
    expect(sidebar()).not.toHaveAttribute('aria-hidden');
    expect(screen.getByRole('button', { name: /expand playlist/i })).toBeInTheDocument();
  });

  it('keeps the collapsed strip for an empty sidebar when the prop is not set', () => {
    render(<PlaylistPanel {...defaultProps} isOpen={false} />);
    expect(sidebar()).toHaveClass('w-11');
    expect(sidebar()).not.toHaveAttribute('inert');
    expect(sidebar()).not.toHaveAttribute('aria-hidden');
  });

  it('has no effect on the compact dialog', () => {
    render(<PlaylistPanel {...defaultProps} compact hideWhenEmpty />);
    expect(screen.getByRole('dialog', { name: 'Playlist' })).toBeInTheDocument();
    expect(sidebar()).not.toHaveAttribute('inert');
    expect(sidebar()).not.toHaveAttribute('aria-hidden');
  });
});

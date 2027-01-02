import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { hasAcceptedDisclaimer } from '@lightbird/core';
import LightBirdPlayer from '../src/lightbird-player';

let mockPanel: any;
let mockControls: any;
const mockCreatePlayer = jest.fn();
const mockSaveFile = jest.fn();
const mockToast = jest.fn();
const mockAddMagnet = jest.fn();
const mockDestroyMagnet = jest.fn();
const IDLE = { status: 'idle', torrentName: '', numPeers: 0, downloadSpeed: 0, uploadSpeed: 0, progress: 0, error: null };
let mockStatus = IDLE as Omit<typeof IDLE, 'error'> & { error: string | null };

jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => false }));
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  hasAcceptedDisclaimer: jest.fn(),
}));
jest.mock('@lightbird/core/react', () => ({
  ...jest.requireActual('@lightbird/core/react'),
  usePlaylist: () => jest.requireActual('../test-utils/playlist').usePlaylistWithInstantFiles(),
  useMagnet: () => ({
    addMagnet: mockAddMagnet,
    destroyMagnet: mockDestroyMagnet,
    createPlayer: mockCreatePlayer,
    getSource: () => undefined,
    saveFile: mockSaveFile,
    torrentStatus: mockStatus,
  }),
}));
jest.mock('../src/playlist-panel', () => ({
  __esModule: true,
  default: (props: any) => { mockPanel = props; return null; },
}));
jest.mock('../src/player-controls', () => ({
  __esModule: true,
  default: (props: any) => { mockControls = props; return null; },
}));
jest.mock('../src/hooks/use-toast', () => ({ useToast: () => ({ toast: mockToast }) }));

const MAGNET = `magnet:?xt=urn:btih:${'a'.repeat(40)}`;
const OTHER_MAGNET = `magnet:?xt=urn:btih:${'b'.repeat(40)}`;
const torrentFile = (name: string) => ({ id: name, name, url: `blob:${name}`, type: 'stream', source: 'torrent' });

const video = () => document.querySelector('video')!;
const names = () => mockPanel.playlist.map((item: { name: string }) => item.name);
const announcer = () => screen.getByTestId('lb-announcer');
const closeVideo = () => fireEvent.click(screen.getByRole('button', { name: 'Close video' }));

async function addMagnet(uri: string, files: string[]) {
  mockStatus = { ...IDLE, status: 'ready', numPeers: 2 };
  // The file starts at once. What shows until then has its own tests.
  Object.defineProperty(video(), 'readyState', { configurable: true, value: 4 });
  mockAddMagnet.mockResolvedValueOnce(files.map(torrentFile));
  await act(async () => { await mockPanel.onAddMagnet(uri); });
}

function addStream(name: string) {
  act(() => mockPanel.onAddStream(`https://example.com/${name}.webm`, name));
}

/** Stands in for the TorrentPlayer of core. */
function torrentPlayer(url: string) {
  let ready!: () => void;
  const player = {
    url,
    ready: () => ready(),
    tracksReady: new Promise<void>((resolve) => { ready = resolve; }),
    initialize: jest.fn(async (el: HTMLVideoElement) => { el.src = url; }),
    getSubtitles: jest.fn(() => [{ id: '0', name: 'Track 1 - [English]', lang: 'eng', type: 'embedded' }]),
    getAudioTracks: jest.fn(() => [{ id: '0', name: 'Track 1', lang: 'eng' }]),
    getActiveAudioTrackId: jest.fn(() => '0'),
    getChapters: jest.fn(() => []),
    async *getSubtitleFiles() { yield new File(['1\n00:00:01,000 --> 00:00:02,000\nHi\n'], 'Film.fr.srt'); },
    onMetadataChange: jest.fn(),
    onPlaybackWarning: jest.fn(),
    switchSubtitle: jest.fn(async () => {}),
    switchAudioTrack: jest.fn(async () => {}),
    destroy: jest.fn(),
  };
  return player;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStatus = IDLE;
  mockCreatePlayer.mockImplementation((url: string) => (url.startsWith('blob:') ? torrentPlayer(url) : null));
  localStorage.clear();
  jest.mocked(hasAcceptedDisclaimer).mockReturnValue(true);
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
});
afterEach(() => jest.restoreAllMocks());

describe('LightBirdPlayer waiting for a torrent', () => {
  const loading = () => document.querySelector('.lb-torrent-loading');
  const setReadyState = (value: number, event: string) => {
    Object.defineProperty(video(), 'readyState', { configurable: true, value });
    fireEvent(video(), new Event(event));
  };

  /** Pastes a link whose torrent answers when the returned functions are called. */
  function pasteLink(rerender: () => void) {
    let resolve!: (items: unknown[]) => void;
    let reject!: (error: Error) => void;
    mockAddMagnet.mockImplementationOnce(() => new Promise((yes, no) => { resolve = yes; reject = no; }));
    const show = (status: Partial<typeof mockStatus>) => {
      mockStatus = { ...mockStatus, ...status };
      rerender();
    };
    let added!: Promise<unknown>;
    act(() => { added = mockPanel.onAddMagnet(MAGNET).catch(() => {}); });
    show({ ...IDLE, status: 'loading-metadata', torrentName: 'My Film' });
    return {
      show,
      ready: () => act(async () => { mockStatus = { ...mockStatus, status: 'ready' }; resolve([torrentFile('Film.mkv')]); await added; }),
      fail: (error: string) => act(async () => { mockStatus = { ...mockStatus, status: 'error', error }; reject(new Error(error)); await added; rerender(); }),
    };
  }
  function renderPlayer() {
    const { rerender } = render(<LightBirdPlayer />);
    return () => rerender(<LightBirdPlayer />);
  }

  it('shows each step from the pasted link to the first picture, and then starts the video', async () => {
    const link = pasteLink(renderPlayer());
    expect(loading()).toHaveTextContent(/My Film.*Finding people/);
    expect(screen.queryByRole('button', { name: 'Open video' })).toBeNull();
    link.show({ numPeers: 3 });
    expect(loading()).toHaveTextContent(/file list.*3 peers/);
    await link.ready();
    expect(loading()).toHaveTextContent(/Film.*Buffering/);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    expect(mockControls.isDisabled).toBe(true);
    setReadyState(4, 'canplay');
    expect(loading()).toBeNull();
    expect(mockControls.isDisabled).toBe(false);
  });

  it('says so when nobody can be reached, until someone turns up', () => {
    jest.useFakeTimers();
    try {
      const link = pasteLink(renderPlayer());
      act(() => { jest.advanceTimersByTime(12_000); });
      expect(loading()).toHaveTextContent('Nobody reachable yet');
      link.show({ numPeers: 1 });
      expect(loading()).not.toHaveTextContent('Nobody reachable yet');
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps a failure on screen until it is closed', async () => {
    const rerender = renderPlayer();
    const link = pasteLink(rerender);
    await link.fail('No video files found in this torrent');
    expect(loading()).toHaveTextContent('No video files found in this torrent');
    mockDestroyMagnet.mockImplementationOnce(() => { mockStatus = IDLE; });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(loading()).toBeNull();
    expect(screen.getByRole('button', { name: 'Open video' })).toHaveFocus();
  });

  it('can be cancelled', () => {
    pasteLink(renderPlayer());
    mockDestroyMagnet.mockImplementationOnce(() => { mockStatus = IDLE; });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mockDestroyMagnet).toHaveBeenCalled();
    expect(loading()).toBeNull();
    expect(announcer()).toHaveTextContent('Torrent stopped');
  });

  it('takes the artwork in passing, without a seek that would download another part first', async () => {
    const drawImage = jest.fn();
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never);
    render(<LightBirdPlayer />);
    await addMagnet(MAGNET, ['Film.mkv']);
    const seek = jest.fn();
    let time = 0;
    Object.defineProperty(video(), 'currentTime', { configurable: true, get: () => time, set: seek });
    Object.defineProperty(video(), 'duration', { configurable: true, value: 60 });
    fireEvent(video(), new Event('loadeddata'));
    fireEvent(video(), new Event('timeupdate'));
    expect(drawImage).not.toHaveBeenCalled();
    time = 5.2;
    await act(async () => { fireEvent(video(), new Event('timeupdate')); });
    await act(async () => { fireEvent(video(), new Event('timeupdate')); });
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(seek).not.toHaveBeenCalled();
  });

  it('leaves another video that is open alone', () => {
    const rerender = renderPlayer();
    addStream('Clip');
    pasteLink(rerender);
    expect(loading()).toBeNull();
    expect(mockControls.isDisabled).toBe(false);
  });

  it('says that it is buffering when playback runs dry, but not for a short gap', async () => {
    const buffering = () => document.querySelector('.lb-buffering');
    render(<LightBirdPlayer />);
    await addMagnet(MAGNET, ['Film.mkv']);
    Object.defineProperty(video(), 'paused', { configurable: true, value: false });
    setReadyState(4, 'canplay');
    jest.useFakeTimers();
    try {
      setReadyState(2, 'waiting');
      act(() => { jest.advanceTimersByTime(300); });
      setReadyState(4, 'playing');
      act(() => { jest.advanceTimersByTime(300); });
      expect(buffering()).toBeNull();
      setReadyState(2, 'waiting');
      act(() => { jest.advanceTimersByTime(500); });
      expect(buffering()).toHaveTextContent(/^Buffering/);
      setReadyState(4, 'playing');
      expect(buffering()).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('LightBirdPlayer saving a torrent file', () => {
  type Options = { signal: AbortSignal; onProgress: (progress: number) => void };
  const saveButton = (name: string | RegExp = 'Save video') => screen.queryByRole('button', { name });

  /** A save that goes on until the returned function is called. */
  function holdSave() {
    let finish!: (result: string) => void;
    mockSaveFile.mockImplementationOnce((_url: string, { signal }: Options) => new Promise((resolve, reject) => {
      finish = resolve;
      signal.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
    }));
    return { finish: (result: string) => finish(result), options: () => mockSaveFile.mock.calls[0][1] as Options };
  }

  it('saves the open video, shows how far it is, and says when it is done', async () => {
    const save = holdSave();
    render(<LightBirdPlayer />);
    await addMagnet(MAGNET, ['Film.mkv', 'Extras.mkv']);
    fireEvent.click(saveButton()!);
    expect(mockSaveFile).toHaveBeenCalledWith('blob:Film.mkv', expect.anything());

    act(() => save.options().onProgress(0.426));
    expect(saveButton('Stop saving, 42% saved')).toBeInTheDocument();
    expect(mockPanel.savingUrl).toBe('blob:Film.mkv');

    // One at a time.
    act(() => mockPanel.onSaveItem(mockPanel.playlist[1]));
    expect(mockSaveFile).toHaveBeenCalledTimes(1);
    expect(mockToast).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Another video is being saved' }));

    await act(async () => { save.finish('saved'); });
    expect(mockToast).toHaveBeenLastCalledWith({ title: 'Video saved', description: 'Film.mkv' });
    expect(saveButton()).toBeInTheDocument();
  });

  it('does not say that a video is saved when the browser still has to do it', async () => {
    render(<LightBirdPlayer />);
    await addMagnet(MAGNET, ['Film.mkv']);
    mockSaveFile.mockResolvedValueOnce('downloading');
    await act(async () => { fireEvent.click(saveButton()!); });
    expect(mockToast.mock.calls).toEqual([[{ title: 'Saving to your downloads', description: 'Film.mkv' }]]);
  });

  it('stops saving on a second click, and when the video is closed', async () => {
    render(<LightBirdPlayer />);
    await addMagnet(MAGNET, ['Film.mkv']);
    const first = holdSave();
    fireEvent.click(saveButton()!);
    act(() => first.options().onProgress(0.1));
    await act(async () => { fireEvent.click(saveButton(/Stop saving/)!); });
    expect(first.options().signal.aborted).toBe(true);
    expect(mockToast.mock.calls).toEqual([[{ title: 'Saving stopped' }]]);

    mockSaveFile.mockClear();
    const second = holdSave();
    fireEvent.click(saveButton()!);
    await act(async () => { closeVideo(); });
    expect(second.options().signal.aborted).toBe(true);
    expect(mockToast).toHaveBeenCalledTimes(2);
  });

  it('says so when saving fails, and nothing when the dialog is closed', async () => {
    render(<LightBirdPlayer />);
    await addMagnet(MAGNET, ['Film.mkv']);
    mockSaveFile.mockResolvedValueOnce('cancelled');
    await act(async () => { fireEvent.click(saveButton()!); });
    expect(mockToast).not.toHaveBeenCalled();
    mockSaveFile.mockRejectedValueOnce(new DOMException('', 'QuotaExceededError'));
    await act(async () => { fireEvent.click(saveButton()!); });
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive', description: 'There is not enough space there.' }));
  });

  it('is offered for torrent files only', () => {
    render(<LightBirdPlayer />);
    addStream('Clip');
    expect(saveButton()).toBeNull();
  });
});

describe('LightBirdPlayer tracks of a torrent file', () => {
  const player = () => mockCreatePlayer.mock.results[0].value as ReturnType<typeof torrentPlayer>;
  const subtitleNames = () => mockControls.subtitles.map(({ name }: { name: string }) => name);

  it('plays at once and lists the tracks and subtitle files when they arrive', async () => {
    render(<LightBirdPlayer />);
    await addMagnet(MAGNET, ['Film.mkv']);
    expect(video()).toHaveAttribute('src', 'blob:Film.mkv');
    expect(mockControls.tracksLoading).toBe(true);
    expect(subtitleNames()).toEqual([]);

    await act(async () => { player().ready(); });
    await waitFor(() => expect(subtitleNames()).toEqual(['Track 1 - [English]', 'Film.fr.srt - [French]']));
    expect(mockControls.tracksLoading).toBe(false);
    expect(mockControls.audioTracks).toHaveLength(1);
    // The viewer did not add this file.
    expect(mockToast).not.toHaveBeenCalled();

    await act(async () => { await mockControls.onSubtitleChange('0'); });
    expect(player().switchSubtitle).toHaveBeenCalledWith('0');
  });

  it('keeps subtitles that were added before the tracks were known', async () => {
    const { container } = render(<LightBirdPlayer />);
    await addMagnet(MAGNET, ['Film.mkv']);
    const input = container.querySelector('input[accept=".vtt,.srt,.ass,.ssa"]')!;
    fireEvent.change(input, { target: { files: [new File(['1\n00:00:01,000 --> 00:00:02,000\nHi\n'], 'mine.srt')] } });
    await waitFor(() => expect(subtitleNames()).toEqual(['mine.srt']));

    await act(async () => { player().ready(); });
    await waitFor(() => expect(subtitleNames()).toEqual(['Track 1 - [English]', 'mine.srt', 'Film.fr.srt - [French]']));
  });

  it('ignores the tracks of a file that is no longer open', async () => {
    render(<LightBirdPlayer />);
    await addMagnet(MAGNET, ['Film.mkv']);
    closeVideo();
    await act(async () => { player().ready(); });
    expect(player().destroy).toHaveBeenCalled();
    expect(subtitleNames()).toEqual([]);
  });

  it('does not reload a file that waits for its download', async () => {
    jest.useFakeTimers();
    try {
      render(<LightBirdPlayer />);
      await addMagnet(MAGNET, ['Film.mkv']);
      Object.defineProperty(video(), 'paused', { configurable: true, value: false });
      const load = jest.mocked(HTMLMediaElement.prototype.load);
      load.mockClear();
      act(() => { jest.advanceTimersByTime(20_000); });
      expect(load).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('LightBirdPlayer Close video on a torrent file', () => {
  it('stops the torrent and takes its files out of the playlist', async () => {
    render(<LightBirdPlayer />);
    await addMagnet(MAGNET, ['Film.mkv', 'Extras.mkv']);
    addStream('Clip');
    expect(names()).toEqual(['Film.mkv', 'Extras.mkv', 'Clip']);

    closeVideo();

    expect(mockDestroyMagnet).toHaveBeenCalledTimes(1);
    expect(names()).toEqual(['Clip']);
    expect(mockPanel.currentVideoIndex).toBeNull();
    expect(video()).not.toHaveAttribute('src');
    expect(announcer()).toHaveTextContent('Video closed. Torrent stopped.');
  });

  it('hides the playlist it emptied and moves focus to Open video', async () => {
    render(<LightBirdPlayer hideEmptyPlaylist />);
    await addMagnet(MAGNET, ['Film.mkv']);
    expect(mockPanel.isOpen).toBe(true);

    closeVideo();

    expect(mockPanel.playlist).toEqual([]);
    expect(mockPanel.hideWhenEmpty).toBe(true);
    expect(mockPanel.isOpen).toBe(false);
    expect(screen.getByRole('button', { name: 'Open video' })).toHaveFocus();
  });

  it('leaves the torrent running when the closed video is not one of its files', async () => {
    render(<LightBirdPlayer />);
    addStream('Clip');
    await addMagnet(MAGNET, ['Film.mkv']);
    expect(mockPanel.currentVideoIndex).toBe(0);

    closeVideo();

    expect(mockDestroyMagnet).not.toHaveBeenCalled();
    expect(names()).toEqual(['Clip', 'Film.mkv']);
    expect(announcer()).toHaveTextContent('Video closed');
    expect(announcer()).not.toHaveTextContent('Torrent');
  });
});

describe('LightBirdPlayer removing torrent files from the playlist', () => {
  it('stops the torrent when its last file is removed', async () => {
    render(<LightBirdPlayer />);
    addStream('Clip');
    await addMagnet(MAGNET, ['Film.mkv', 'Extras.mkv']);

    act(() => mockPanel.onRemoveItem(2));
    expect(mockDestroyMagnet).not.toHaveBeenCalled();

    act(() => mockPanel.onRemoveItem(1));
    expect(mockDestroyMagnet).toHaveBeenCalledTimes(1);
    expect(names()).toEqual(['Clip']);
    // The stream that is open is not touched.
    expect(mockPanel.currentVideoIndex).toBe(0);
    expect(announcer()).toHaveTextContent('Torrent stopped');
  });

  it('stops the torrent when its only file is removed while it is open', async () => {
    render(<LightBirdPlayer />);
    await addMagnet(MAGNET, ['Film.mkv']);

    act(() => mockPanel.onRemoveItem(0));

    expect(mockDestroyMagnet).toHaveBeenCalledTimes(1);
    expect(mockPanel.playlist).toEqual([]);
    expect(announcer()).toHaveTextContent('Video closed. Torrent stopped.');
  });

  it('leaves the torrent running when another item is removed', async () => {
    render(<LightBirdPlayer />);
    addStream('Clip');
    addStream('Other clip');
    await addMagnet(MAGNET, ['Film.mkv']);

    act(() => mockPanel.onRemoveItem(1));
    act(() => mockPanel.onRemoveItem(0));

    expect(mockDestroyMagnet).not.toHaveBeenCalled();
    expect(names()).toEqual(['Film.mkv']);
  });
});

describe('LightBirdPlayer second magnet link', () => {
  it('replaces the files of the first torrent and starts its own first file', async () => {
    render(<LightBirdPlayer />);
    await addMagnet(MAGNET, ['Film.mkv', 'Extras.mkv']);
    expect(video()).toHaveAttribute('src', 'blob:Film.mkv');

    await addMagnet(OTHER_MAGNET, ['Second film.mkv']);

    expect(names()).toEqual(['Second film.mkv']);
    expect(mockPanel.currentVideoIndex).toBe(0);
    expect(video()).toHaveAttribute('src', 'blob:Second film.mkv');
    expect(screen.getByText('Second film')).toBeInTheDocument();
  });

  it('unloads the open file before its torrent stops, so that no error shows', async () => {
    render(<LightBirdPlayer />);
    await addMagnet(MAGNET, ['Film.mkv']);
    let sourceAtStop: string | null = '';
    mockAddMagnet.mockImplementationOnce(async () => {
      sourceAtStop = video().getAttribute('src');
      return [];
    });
    await act(async () => { await mockPanel.onAddMagnet(OTHER_MAGNET); });
    expect(sourceAtStop).toBeNull();
  });

  it('clears the error and the pending retry of the torrent it replaced', async () => {
    jest.useFakeTimers();
    try {
      render(<LightBirdPlayer />);
      await addMagnet(MAGNET, ['Film.mkv']);
      Object.defineProperty(video(), 'error', { configurable: true, value: { code: 2, message: '' } });
      fireEvent.error(video());
      expect(screen.queryByText('Film')).not.toBeInTheDocument();

      await addMagnet(OTHER_MAGNET, ['Second film.mkv']);
      // The title is hidden for as long as an error is shown.
      expect(screen.getByText('Second film')).toBeInTheDocument();

      const load = jest.mocked(HTMLMediaElement.prototype.load);
      load.mockClear();
      act(() => { jest.advanceTimersByTime(1500); });
      expect(load).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the video that is open when it is not a torrent file', async () => {
    render(<LightBirdPlayer />);
    await addMagnet(MAGNET, ['Film.mkv']);
    addStream('Clip');
    act(() => mockPanel.onSelectVideo(1));

    await addMagnet(OTHER_MAGNET, ['Second film.mkv']);

    expect(names()).toEqual(['Clip', 'Second film.mkv']);
    expect(mockPanel.currentVideoIndex).toBe(0);
    expect(video()).toHaveAttribute('src', 'https://example.com/Clip.webm');
    expect(screen.getByText('Clip')).toBeInTheDocument();
  });

  it('takes the files of the first torrent out when the second one fails', async () => {
    render(<LightBirdPlayer />);
    addStream('Clip');
    await addMagnet(MAGNET, ['Film.mkv']);
    act(() => mockPanel.onSelectVideo(1));

    mockAddMagnet.mockRejectedValueOnce(new Error('Could not connect to peers.'));
    await act(async () => {
      await expect(mockPanel.onAddMagnet(OTHER_MAGNET)).rejects.toThrow('Could not connect to peers.');
    });

    expect(names()).toEqual(['Clip']);
    expect(mockPanel.currentVideoIndex).toBeNull();
    expect(video()).not.toHaveAttribute('src');
  });

  it('keeps the playlist as it is when the link is not a magnet link', async () => {
    render(<LightBirdPlayer />);
    await addMagnet(MAGNET, ['Film.mkv']);

    mockAddMagnet.mockRejectedValueOnce(new Error('Not a valid magnet link'));
    await act(async () => {
      await expect(mockPanel.onAddMagnet('https://example.com/file.torrent')).rejects.toThrow();
    });

    expect(names()).toEqual(['Film.mkv']);
    expect(mockPanel.currentVideoIndex).toBe(0);
  });
});

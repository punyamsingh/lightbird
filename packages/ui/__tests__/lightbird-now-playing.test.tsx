import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import LightBirdPlayer from '../src/lightbird-player';
import { loadingText, showPicture } from '../test-utils/load-state';

let mockCompact = true;
let mockPanel: any;
let mockControls: any;
const mockPlayer = {
  initialize: jest.fn(),
  getSubtitles: jest.fn(() => []),
  getAudioTracks: jest.fn(() => [{ id: '0', name: 'English', lang: 'en' }]),
  switchSubtitle: jest.fn(),
  switchAudioTrack: jest.fn(),
  destroy: jest.fn(),
  cancel: jest.fn(),
};

jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => mockCompact }));
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  createVideoPlayer: jest.fn((...args: unknown[]) => jest.requireActual('../test-utils/plain-url-player').plainUrlPlayer(...args) ?? mockPlayer),
}));
jest.mock('@lightbird/core/react', () => ({
  ...jest.requireActual('@lightbird/core/react'),
  usePlaylist: () => jest.requireActual('../test-utils/playlist').usePlaylistWithInstantFiles(),
}));
jest.mock('../src/playlist-panel', () => ({
  __esModule: true,
  default: (props: any) => { mockPanel = props; return null; },
}));
jest.mock('../src/player-controls', () => ({
  __esModule: true,
  default: (props: any) => { mockControls = props; return null; },
}));

const video = () => document.querySelector('video')!;
const topbar = () => document.querySelector('.lb-topbar');
const announcer = () => screen.getByTestId('lb-announcer');
const closeButton = () => screen.getByRole('button', { name: 'Close video' });

function addStream(name: string) {
  act(() => mockPanel.onAddStream(`https://example.com/${encodeURIComponent(name)}.webm`, name));
}

async function openFile(name: string) {
  const input = document.querySelector('input[aria-label="Open video files"]')!;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['video'], name, { type: 'video/mp4' })] } });
  });
}

function setPaused(paused: boolean) {
  Object.defineProperty(video(), 'paused', { configurable: true, get: () => paused });
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  mockCompact = true;
  mockPlayer.initialize.mockResolvedValue({});
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('LightBirdPlayer top bar', () => {
  it('shows no title and no Close video button while nothing is loaded', () => {
    render(<LightBirdPlayer />);
    expect(screen.queryByText('Now playing')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close video' })).not.toBeInTheDocument();
    expect(video()).toHaveAttribute('aria-label', 'Video player');
  });

  it('names the current item, and keeps the name on the video element', () => {
    render(<LightBirdPlayer />);
    addStream('Live Stream');
    expect(screen.getByText('Now playing')).toBeInTheDocument();
    expect(screen.getByText('Live Stream')).toBeInTheDocument();
    expect(document.querySelector('.lb-now-playing-extension')).not.toBeInTheDocument();
    expect(video()).toHaveAttribute('aria-label', 'Live Stream');
  });

  it('sets the file extension apart as a tag', async () => {
    render(<LightBirdPlayer />);
    await openFile('VN20261104_211240.mp4');
    expect(await screen.findByText('VN20261104_211240')).toBeInTheDocument();
    expect(document.querySelector('.lb-now-playing-extension')).toHaveTextContent('mp4');
    expect(video()).toHaveAttribute('aria-label', 'VN20261104_211240.mp4');
  });

  it('shows a stream name whole, also when it ends like a file name', () => {
    render(<LightBirdPlayer />);
    addStream('ESPN.com');
    expect(screen.getByText('ESPN.com')).toBeInTheDocument();
    expect(document.querySelector('.lb-now-playing-extension')).not.toBeInTheDocument();
  });

  it('lays the bar out as title, Close video, then the playlist button', () => {
    render(<LightBirdPlayer />);
    addStream('Live Stream');
    const bar = topbar()!;
    expect(document.querySelector('.lb-video-surface')).toContainElement(bar as HTMLElement);
    const order = Array.from(bar.children)
      .filter((child) => !child.hasAttribute('aria-hidden'))
      .map((child) => Array.from(child.classList).find((name) => name.startsWith('lb-')));
    expect(order).toEqual(['lb-now-playing', 'lb-close-video', 'lb-playlist-trigger']);
    bar.querySelectorAll('[data-icon]').forEach((icon) => expect(icon).toHaveAttribute('aria-hidden', 'true'));
    expect(closeButton()).toContainElement(bar.querySelector('[data-icon="X"]'));
  });

  it('gives the playlist button the round glass look of Close video', () => {
    render(<LightBirdPlayer />);
    addStream('Live Stream');
    const trigger = screen.getByRole('button', { name: 'Playlist (1)' });
    const glass = ['rounded-full', 'bg-white/10', 'text-white', 'backdrop-blur-md', 'hover:bg-white/20'];
    expect(closeButton()).toHaveClass(...glass);
    expect(trigger).toHaveClass(...glass, 'border', 'border-white/15');
    // The look of the secondary button it is built on does not show through.
    expect(trigger).not.toHaveClass('bg-secondary');
    expect(trigger).not.toHaveClass('rounded-md');
  });

  it('keeps the playlist button a labelled dialog opener', () => {
    render(<LightBirdPlayer />);
    addStream('Live Stream');
    const trigger = screen.getByRole('button', { name: 'Playlist (1)' });
    expect(trigger).toHaveClass('lb-playlist-trigger');
    expect(trigger).toHaveTextContent('Playlist (1)');
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    trigger.focus();
    fireEvent.click(trigger);
    expect(mockPanel.isOpen).toBe(true);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(mockPanel.triggerRef.current).toBe(trigger);
  });

  it('fades with the control bar and hides the pointer while playback is idle', () => {
    render(<LightBirdPlayer />);
    addStream('Live Stream');
    const surface = document.querySelector('.lb-video-surface')!;
    expect(topbar()).toHaveAttribute('data-visible', 'true');
    expect(surface).toHaveAttribute('data-idle', 'false');

    // Paused: the control bar reports hidden only during playback, so no idle state yet.
    act(() => mockControls.onVisibilityChange(false));
    expect(topbar()).toHaveAttribute('data-visible', 'false');
    expect(surface).toHaveAttribute('data-idle', 'false');

    fireEvent.play(video());
    expect(surface).toHaveAttribute('data-idle', 'true');

    act(() => mockControls.onVisibilityChange(true));
    expect(topbar()).toHaveAttribute('data-visible', 'true');
    expect(surface).toHaveAttribute('data-idle', 'false');
  });

  it('leaves the title to the loading screen while a file loads, and keeps Close video', async () => {
    let finishLoading!: (value: unknown) => void;
    mockPlayer.initialize.mockReturnValue(new Promise((resolve) => { finishLoading = resolve; }));
    render(<LightBirdPlayer loadingDelay={0} />);
    await openFile('Holiday.mp4');
    expect(loadingText()).toBeInTheDocument();
    expect(screen.queryByText('Now playing')).not.toBeInTheDocument();
    expect(closeButton()).toBeInTheDocument();

    await act(async () => { finishLoading({}); });
    showPicture();
    expect(await screen.findByText('Now playing')).toBeInTheDocument();
    expect(screen.getByText('Holiday')).toBeInTheDocument();
  });

  it('leaves the title to the error screen, and keeps Close video', () => {
    render(<LightBirdPlayer />);
    addStream('Live Stream');
    fireEvent.error(video());
    expect(screen.getByRole('alert')).toHaveTextContent('Playback Error');
    expect(screen.queryByText('Now playing')).not.toBeInTheDocument();
    expect(closeButton()).toBeInTheDocument();
  });
});

describe('LightBirdPlayer Close video', () => {
  it('returns to the empty state and keeps the playlist', () => {
    render(<LightBirdPlayer />);
    addStream('Live Stream');
    expect(screen.queryByText('No video loaded')).not.toBeInTheDocument();

    fireEvent.click(closeButton());

    expect(screen.getByText('No video loaded')).toBeInTheDocument();
    expect(screen.queryByText('Now playing')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close video' })).not.toBeInTheDocument();
    expect(mockPanel.playlist).toHaveLength(1);
    expect(mockPanel.currentVideoIndex).toBeNull();
    expect(screen.getByRole('button', { name: 'Playlist (1)' })).toBeInTheDocument();
    expect(mockControls.isDisabled).toBe(true);
    expect(video()).toHaveAttribute('aria-label', 'Video player');
  });

  it('moves focus to Open video and announces the change', () => {
    render(<LightBirdPlayer />);
    addStream('Live Stream');
    closeButton().focus();
    fireEvent.click(closeButton());
    expect(screen.getByRole('button', { name: 'Open video' })).toHaveFocus();
    expect(announcer()).toHaveTextContent('Video closed');
  });

  it('unloads the media element', () => {
    render(<LightBirdPlayer />);
    addStream('Live Stream');
    expect(video()).toHaveAttribute('src', 'https://example.com/Live%20Stream.webm');
    fireEvent.click(closeButton());
    expect(video()).not.toHaveAttribute('src');
    expect(HTMLMediaElement.prototype.load).toHaveBeenCalledTimes(1);
  });

  describe('with the video in picture-in-picture', () => {
    const exitPictureInPicture = jest.fn();
    let pictureInPictureElement: Element | null = null;
    beforeEach(() => {
      exitPictureInPicture.mockResolvedValue(undefined);
      // jsdom has neither of these.
      Object.defineProperty(document, 'pictureInPictureElement', { configurable: true, get: () => pictureInPictureElement });
      Object.defineProperty(document, 'exitPictureInPicture', { configurable: true, value: exitPictureInPicture });
    });
    afterEach(() => {
      pictureInPictureElement = null;
      delete (document as any).pictureInPictureElement;
      delete (document as any).exitPictureInPicture;
    });

    it('leaves picture-in-picture when the video is closed', () => {
      render(<LightBirdPlayer />);
      addStream('Live Stream');
      pictureInPictureElement = video();

      fireEvent.click(closeButton());

      expect(exitPictureInPicture).toHaveBeenCalledTimes(1);
    });

    it('keeps the window when another item is picked', () => {
      render(<LightBirdPlayer />);
      addStream('First');
      addStream('Second');
      pictureInPictureElement = video();

      act(() => mockPanel.onSelectVideo(1));

      expect(exitPictureInPicture).not.toHaveBeenCalled();
    });

    it('leaves the picture-in-picture window of another video alone', () => {
      render(<LightBirdPlayer />);
      addStream('Live Stream');
      pictureInPictureElement = document.createElement('video');

      fireEvent.click(closeButton());

      expect(exitPictureInPicture).not.toHaveBeenCalled();
    });
  });

  it('saves the playback position before it unloads the video', () => {
    jest.useFakeTimers();
    render(<LightBirdPlayer />);
    addStream('Live Stream');
    let position = 42;
    Object.defineProperty(video(), 'currentTime', { configurable: true, get: () => position, set: (value: number) => { position = value; } });
    // A browser resets the position as soon as the source is unloaded.
    jest.mocked(HTMLMediaElement.prototype.load).mockImplementation(() => { position = 0; });
    fireEvent.timeUpdate(video());

    fireEvent.click(closeButton());

    expect(position).toBe(0);
    expect(localStorage.getItem('lightbirdplayer-Live Stream')).toBe('42');
  });

  it('reports playback as paused, because unloading fires no pause event', () => {
    render(<LightBirdPlayer />);
    addStream('Live Stream');
    fireEvent.play(video());
    setPaused(false);
    expect(mockControls.isPlaying).toBe(true);

    fireEvent.click(closeButton());

    expect(mockControls.isPlaying).toBe(false);
  });

  it('reports playback as paused when a reload had already paused the element', () => {
    render(<LightBirdPlayer />);
    addStream('Live Stream');
    fireEvent.play(video());
    // The retry after a network error calls load(), which pauses the element
    // and fires no pause event either.
    setPaused(true);
    expect(mockControls.isPlaying).toBe(true);

    fireEvent.click(closeButton());

    expect(mockControls.isPlaying).toBe(false);
  });

  it('destroys the player of the closed file and resets its tracks', async () => {
    render(<LightBirdPlayer />);
    await openFile('Holiday.mp4');
    await waitFor(() => expect(mockControls.audioTracks).toHaveLength(1));

    fireEvent.click(closeButton());

    expect(mockPlayer.cancel).toHaveBeenCalledTimes(1);
    expect(mockPlayer.destroy).toHaveBeenCalledTimes(1);
    expect(mockPlayer.cancel.mock.invocationCallOrder[0]).toBeLessThan(mockPlayer.destroy.mock.invocationCallOrder[0]);
    expect(mockControls.audioTracks).toEqual([]);
    expect(mockControls.subtitles).toEqual([]);
    expect(mockControls.activeSubtitle).toBe('-1');
  });

  it('closes a file that is still loading, and ignores it when it finishes later', async () => {
    let finishLoading!: (value: unknown) => void;
    mockPlayer.initialize.mockReturnValue(new Promise((resolve) => { finishLoading = resolve; }));
    render(<LightBirdPlayer loadingDelay={0} />);
    await openFile('Holiday.mp4');
    expect(loadingText()).toBeInTheDocument();

    fireEvent.click(closeButton());

    expect(mockPlayer.cancel).toHaveBeenCalledTimes(1);
    expect(loadingText()).not.toBeInTheDocument();
    expect(screen.getByText('No video loaded')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open video' })).toHaveFocus();

    await act(async () => { finishLoading({}); });
    expect(mockControls.audioTracks).toEqual([]);
    expect(screen.getByText('No video loaded')).toBeInTheDocument();
  });

  it('clears a playback error, its retry, and stream stall detection', () => {
    jest.useFakeTimers();
    render(<LightBirdPlayer />);
    addStream('Live Stream');
    // A playing stream whose position never advances is what stall detection reloads.
    setPaused(false);
    fireEvent.error(video());
    expect(screen.getByRole('alert')).toHaveTextContent('Playback Error');

    fireEvent.click(closeButton());

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(HTMLMediaElement.prototype.load).toHaveBeenCalledTimes(1);
    act(() => { jest.advanceTimersByTime(60_000); });
    expect(HTMLMediaElement.prototype.load).toHaveBeenCalledTimes(1);
  });

  describe('after a stalled stream was reloaded', () => {
    /** Two checks, five seconds apart, find a playing stream at the same position and reload it. */
    function stall() {
      setPaused(false);
      act(() => { jest.advanceTimersByTime(10_000); });
      expect(HTMLMediaElement.prototype.load).toHaveBeenCalledTimes(1);
    }

    it('resumes the stream once it can play again', () => {
      jest.useFakeTimers();
      render(<LightBirdPlayer />);
      addStream('Live Stream');
      stall();

      fireEvent.canPlay(video());

      expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
    });

    it('does not start the next video opened after Close video', () => {
      jest.useFakeTimers();
      render(<LightBirdPlayer />);
      addStream('Live Stream');
      stall();

      fireEvent.click(closeButton());
      addStream('Another');
      fireEvent.canPlay(video());

      expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    });

    it('does not start another item that is picked from the playlist', () => {
      jest.useFakeTimers();
      render(<LightBirdPlayer />);
      addStream('Live Stream');
      addStream('Another');
      stall();

      act(() => mockPanel.onSelectVideo(1));
      fireEvent.canPlay(video());

      expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    });
  });

  it('lets the closed item be played again from the playlist', () => {
    render(<LightBirdPlayer />);
    addStream('Live Stream');
    fireEvent.click(closeButton());

    act(() => mockPanel.onSelectVideo(0));

    expect(screen.getByText('Now playing')).toBeInTheDocument();
    expect(video()).toHaveAttribute('src', 'https://example.com/Live%20Stream.webm');
    expect(mockPanel.currentVideoIndex).toBe(0);
  });
});

describe('LightBirdPlayer playlist imported while nothing is open', () => {
  const channel = { name: 'Channel One', type: 'stream' as const, url: 'https://example.com/one.webm' };

  it('makes the imported stream the current item, not one that was there before', async () => {
    const onCurrentItemChange = jest.fn();
    render(<LightBirdPlayer onCurrentItemChange={onCurrentItemChange} />);
    await openFile('Holiday.mp4');
    expect(await screen.findByText('Holiday')).toBeInTheDocument();
    fireEvent.click(closeButton());

    act(() => mockPanel.onImportM3U([channel]));

    expect(screen.getByText('Now playing')).toBeInTheDocument();
    expect(screen.getByText('Channel One')).toBeInTheDocument();
    expect(screen.queryByText('Holiday')).not.toBeInTheDocument();
    expect(video()).toHaveAttribute('aria-label', 'Channel One');
    expect(video()).toHaveAttribute('src', channel.url);
    expect(mockPanel.currentVideoIndex).toBe(1);
    expect(onCurrentItemChange).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Channel One' }));
  });

  it('skips an entry for a local file and starts the first stream', () => {
    render(<LightBirdPlayer />);

    act(() => mockPanel.onImportM3U([{ name: 'holiday.mp4', type: 'video', url: 'holiday.mp4' }, channel]));

    expect(mockPanel.currentVideoIndex).toBe(1);
    expect(video()).toHaveAttribute('aria-label', 'Channel One');
    expect(video()).toHaveAttribute('src', channel.url);
  });

  it('watches the imported stream for stalls', () => {
    jest.useFakeTimers();
    render(<LightBirdPlayer />);
    act(() => mockPanel.onImportM3U([channel]));
    setPaused(false);

    act(() => { jest.advanceTimersByTime(10_000); });

    expect(HTMLMediaElement.prototype.load).toHaveBeenCalledTimes(1);
  });
});

describe('LightBirdPlayer removing playlist items', () => {
  const names = () => mockPanel.playlist.map((item: { name: string }) => item.name);

  it('closes the video when the current item is removed, and keeps the other items', () => {
    const onCurrentItemChange = jest.fn();
    render(<LightBirdPlayer onCurrentItemChange={onCurrentItemChange} />);
    addStream('First');
    addStream('Second');
    onCurrentItemChange.mockClear();

    act(() => mockPanel.onRemoveItem(0));

    expect(names()).toEqual(['Second']);
    expect(mockPanel.currentVideoIndex).toBeNull();
    expect(screen.getByText('No video loaded')).toBeInTheDocument();
    expect(screen.queryByText('Now playing')).not.toBeInTheDocument();
    expect(video()).not.toHaveAttribute('src');
    expect(video()).toHaveAttribute('aria-label', 'Video player');
    // The item that moved into its place is not reported: it was never opened.
    expect(onCurrentItemChange).toHaveBeenCalledTimes(1);
    expect(onCurrentItemChange).toHaveBeenCalledWith(null);
    expect(announcer()).toHaveTextContent('Video closed');
  });

  it('leaves focus where it is, because the playlist is still in use', () => {
    render(<LightBirdPlayer />);
    addStream('First');
    addStream('Second');
    const trigger = screen.getByRole('button', { name: 'Playlist (2)' });
    trigger.focus();

    act(() => mockPanel.onRemoveItem(0));

    expect(screen.getByRole('button', { name: 'Open video' })).not.toHaveFocus();
    expect(screen.getByRole('button', { name: 'Playlist (1)' })).toHaveFocus();
  });

  it('keeps the current video when an item before or after it is removed', () => {
    const onCurrentItemChange = jest.fn();
    render(<LightBirdPlayer onCurrentItemChange={onCurrentItemChange} />);
    addStream('First');
    addStream('Second');
    addStream('Third');
    act(() => mockPanel.onSelectVideo(1));
    onCurrentItemChange.mockClear();

    act(() => mockPanel.onRemoveItem(0));
    act(() => mockPanel.onRemoveItem(1));

    expect(names()).toEqual(['Second']);
    expect(mockPanel.currentVideoIndex).toBe(0);
    expect(screen.getByText('Second')).toBeInTheDocument();
    expect(video()).toHaveAttribute('src', 'https://example.com/Second.webm');
    expect(onCurrentItemChange).not.toHaveBeenCalled();
    expect(announcer()).toHaveTextContent('');
  });
});

describe('LightBirdPlayer onCurrentItemChange', () => {
  it('is not called on mount, also when saved streams are restored', () => {
    localStorage.setItem('lightbird-playlist', JSON.stringify([
      { id: 'saved', name: 'Saved stream', url: 'https://example.com/saved.webm', type: 'stream' },
    ]));
    const onCurrentItemChange = jest.fn();
    render(<LightBirdPlayer onCurrentItemChange={onCurrentItemChange} />);
    expect(mockPanel.playlist).toHaveLength(1);
    expect(onCurrentItemChange).not.toHaveBeenCalled();
  });

  it('reports an item that starts, a switch to another item, and a close', () => {
    const onCurrentItemChange = jest.fn();
    render(<LightBirdPlayer onCurrentItemChange={onCurrentItemChange} />);

    addStream('First');
    expect(onCurrentItemChange).toHaveBeenCalledTimes(1);
    expect(onCurrentItemChange).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'First', type: 'stream' }));

    // A second item joins the playlist without becoming current.
    addStream('Second');
    expect(onCurrentItemChange).toHaveBeenCalledTimes(1);

    act(() => mockPanel.onSelectVideo(1));
    expect(onCurrentItemChange).toHaveBeenCalledTimes(2);
    expect(onCurrentItemChange).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Second' }));

    fireEvent.click(closeButton());
    expect(onCurrentItemChange).toHaveBeenCalledTimes(3);
    expect(onCurrentItemChange).toHaveBeenLastCalledWith(null);
  });

  it('reports a file as soon as it starts loading', async () => {
    mockPlayer.initialize.mockReturnValue(new Promise(() => {}));
    const onCurrentItemChange = jest.fn();
    render(<LightBirdPlayer loadingDelay={0} onCurrentItemChange={onCurrentItemChange} />);
    await openFile('Holiday.mp4');
    expect(loadingText()).toBeInTheDocument();
    expect(onCurrentItemChange).toHaveBeenCalledTimes(1);
    expect(onCurrentItemChange).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Holiday.mp4', type: 'video' }));
  });

  it('does not fire again for unrelated renders or a new callback', () => {
    const first = jest.fn();
    const second = jest.fn();
    const { rerender } = render(<LightBirdPlayer onCurrentItemChange={first} />);
    addStream('First');
    expect(first).toHaveBeenCalledTimes(1);

    act(() => mockControls.onVisibilityChange(false));
    rerender(<LightBirdPlayer onCurrentItemChange={second} />);
    rerender(<LightBirdPlayer onCurrentItemChange={second} emptyStateTitle="Nothing here" />);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();

    // The callback passed last is the one that hears about the next change.
    fireEvent.click(closeButton());
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledWith(null);
  });
});

it('takes the artwork of a file once, because that moves the video', async () => {
  render(<LightBirdPlayer />);
  await openFile('Film.mkv');
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: jest.fn() } as never);
  let time = 2;
  const seek = jest.fn((seconds: number) => { time = seconds; });
  Object.defineProperty(video(), 'currentTime', { configurable: true, get: () => time, set: seek });
  Object.defineProperty(video(), 'duration', { configurable: true, value: 4 });
  await act(async () => { fireEvent(video(), new Event('loadeddata')); });
  await act(async () => { fireEvent(video(), new Event('seeked')); });
  expect(seek.mock.calls).toEqual([[4], [2]]);
  // The same file again, as when another audio track needs a new source.
  await act(async () => { fireEvent(video(), new Event('loadeddata')); });
  expect(seek).toHaveBeenCalledTimes(2);
});

describe('LightBirdPlayer artwork', () => {
  it.each([
    ['seeks for it in a file that the browser plays', { engine: 'native' }, 5, 1],
    ['takes it in passing from a file that plays piece by piece, because a seek there takes long', { engine: 'incremental' }, 5.2, 0],
    ['takes it in passing while the player does not know yet how the file plays', null, 5.2, 0],
  ])('%s', async (_what, path, takenAt, seeks) => {
    const drawImage = jest.fn();
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never);
    Object.assign(mockPlayer, { getPlaybackPath: () => path });
    try {
      render(<LightBirdPlayer />);
      await openFile('Film.avi');
      let time = 0;
      const seek = jest.fn();
      Object.defineProperty(video(), 'currentTime', { configurable: true, get: () => time, set: seek });
      Object.defineProperty(video(), 'duration', { configurable: true, value: 60 });
      await act(async () => { fireEvent(video(), new Event('loadeddata')); });
      expect(seek.mock.calls).toEqual(seeks ? [[5]] : []);
      expect(drawImage).not.toHaveBeenCalled();
      time = takenAt;
      for (const event of ['timeupdate', 'seeked', 'timeupdate']) {
        await act(async () => { fireEvent(video(), new Event(event)); });
      }
      expect(drawImage).toHaveBeenCalledTimes(1);
    } finally {
      Object.assign(mockPlayer, { getPlaybackPath: undefined });
    }
  });
});

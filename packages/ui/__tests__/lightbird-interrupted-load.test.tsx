import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { CancellationError } from '@lightbird/core';
import LightBirdPlayer, { type LightBirdPlayerProps } from '../src/lightbird-player';
import { loadingText, showPicture } from '../test-utils/load-state';

let mockPanel: any;
let mockControls: any;
const mockToast = jest.fn();
/** The players of the files that are loaded next. */
let mockFilePlayers: unknown[] = [];

jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => false }));
jest.mock('../src/hooks/use-toast', () => ({ useToast: () => ({ toast: mockToast }) }));
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  createVideoPlayer: jest.fn((...args: unknown[]) =>
    jest.requireActual('../test-utils/plain-url-player').plainUrlPlayer(...args) ?? mockFilePlayers.shift()),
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

/**
 * A player whose load and audio track switch stay in flight until the test
 * ends them. cancel() rejects whatever is in flight, the way MKVPlayer does.
 */
function fakePlayer(audioTrackNames: string[] = []) {
  const inFlight = new Set<(reason: unknown) => void>();
  let finishLoading = () => {};
  let finishSwitch = () => {};
  let failSwitch: (reason: unknown) => void = () => {};
  return {
    initialize: jest.fn(() => new Promise<void>((resolve, reject) => {
      finishLoading = resolve;
      inFlight.add(reject);
    })),
    switchAudioTrack: jest.fn(() => new Promise<void>((resolve, reject) => {
      finishSwitch = resolve;
      failSwitch = reject;
      inFlight.add(reject);
    })),
    cancel: jest.fn(() => {
      inFlight.forEach((reject) => reject(new CancellationError()));
      inFlight.clear();
    }),
    destroy: jest.fn(),
    switchSubtitle: jest.fn(),
    getSubtitles: () => [],
    getAudioTracks: () => audioTrackNames.map((name, index) => ({ id: String(index), name, lang: 'en' })),
    finishLoading: () => finishLoading(),
    finishSwitch: () => finishSwitch(),
    failSwitch: (reason: unknown) => failSwitch(reason),
  };
}

/** Makes createVideoPlayer hand out these players, one for each file that is loaded. */
function loadWith(...players: Array<ReturnType<typeof fakePlayer>>) {
  mockFilePlayers = players;
}

const video = () => document.querySelector('video')!;
const loadingMessage = () => loadingText();
const switchMessage = () => loadingText('Switching audio track...');
/** Shows the loading screen at once. The delay before it has tests of its own. */
const renderPlayer = (props: LightBirdPlayerProps = {}) => render(<LightBirdPlayer loadingDelay={0} {...props} />);
/** Ends a load, and lets the video show its first picture. */
async function finishLoading(player: ReturnType<typeof fakePlayer>) {
  await act(async () => { player.finishLoading(); });
  showPicture();
}
const closeButton = () => screen.getByRole('button', { name: 'Close video' });

/** Adds a file to the playlist. It starts loading only if nothing is current. */
async function addFile(name: string) {
  const input = document.querySelector('input[aria-label="Open video files"]')!;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['video'], name, { type: 'video/x-matroska' })] } });
  });
}

function addStream(name: string) {
  act(() => mockPanel.onAddStream(`https://example.com/${name}.webm`, name));
}

async function select(index: number) {
  await act(async () => { mockPanel.onSelectVideo(index); });
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('LightBirdPlayer file that is replaced while it loads', () => {
  it('drops the loading screen when a stream takes its place', async () => {
    const film = fakePlayer(['English']);
    loadWith(film);
    renderPlayer();
    addStream('Live');
    await addFile('Film.mkv');
    await select(1);
    expect(loadingMessage()).toBeInTheDocument();

    await select(0);
    // From here on the loading screen is the stream's.
    showPicture();

    expect(loadingMessage()).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(screen.getByText('Now playing')).toBeInTheDocument();
    expect(video()).toHaveAttribute('src', 'https://example.com/Live.webm');
    expect(mockControls.audioTracks).toEqual([]);
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('cancels the load before it destroys the player, so the file cannot fall back to plain playback', async () => {
    const film = fakePlayer();
    loadWith(film);
    renderPlayer();
    addStream('Live');
    await addFile('Film.mkv');
    await select(1);

    await select(0);

    expect(film.cancel).toHaveBeenCalledTimes(1);
    expect(film.destroy).toHaveBeenCalledTimes(1);
    expect(film.cancel.mock.invocationCallOrder[0]).toBeLessThan(film.destroy.mock.invocationCallOrder[0]);
  });

  it('ignores the file if its load still completes afterwards', async () => {
    const film = fakePlayer(['English']);
    // A player that cannot be cancelled finishes loading after it was replaced.
    film.cancel.mockImplementation(() => {});
    loadWith(film);
    renderPlayer();
    addStream('Live');
    await addFile('Film.mkv');
    await select(1);
    await select(0);
    showPicture();

    await act(async () => { film.finishLoading(); });

    expect(loadingMessage()).not.toBeInTheDocument();
    expect(screen.getByText('Now playing')).toBeInTheDocument();
    expect(mockControls.audioTracks).toEqual([]);
  });

  it('leaves the loading screen to another file that takes its place', async () => {
    const first = fakePlayer(['First audio']);
    const second = fakePlayer(['Second audio']);
    loadWith(first, second);
    renderPlayer();
    await addFile('First.mkv');
    await addFile('Second.mkv');
    expect(loadingMessage()).toBeInTheDocument();

    await select(1);

    expect(first.cancel).toHaveBeenCalledTimes(1);
    expect(first.destroy).toHaveBeenCalledTimes(1);
    // The first load has ended by now. The screen and its Cancel button belong to the second.
    expect(loadingMessage()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(mockToast).not.toHaveBeenCalled();

    await finishLoading(second);

    expect(loadingMessage()).not.toBeInTheDocument();
    expect(mockControls.audioTracks).toEqual([{ id: '0', name: 'Second audio', lang: 'en' }]);
  });

  it('pauses the video that was playing, so it is not heard under the loading screen', async () => {
    const first = fakePlayer();
    const second = fakePlayer();
    loadWith(first, second);
    const pause = jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    renderPlayer();
    await addFile('First.mkv');
    await finishLoading(first);
    await addFile('Second.mkv');
    // Nothing was playing when the first file loaded.
    expect(pause).not.toHaveBeenCalled();
    Object.defineProperty(video(), 'paused', { configurable: true, get: () => false });

    await select(1);

    expect(loadingMessage()).toBeInTheDocument();
    expect(pause).toHaveBeenCalledTimes(1);
    expect(pause.mock.invocationCallOrder[0]).toBeLessThan(first.destroy.mock.invocationCallOrder[0]);
  });
});

describe('LightBirdPlayer load that is cancelled or fails', () => {
  it('stops when Cancel is pressed, without reporting a failure', async () => {
    const film = fakePlayer();
    loadWith(film);
    renderPlayer();
    await addFile('Film.mkv');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); });

    expect(film.cancel).toHaveBeenCalledTimes(1);
    expect(film.destroy).toHaveBeenCalledTimes(1);
    expect(loadingMessage()).not.toBeInTheDocument();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('returns to the empty state when the first file is cancelled, with focus on Open video', async () => {
    const film = fakePlayer();
    loadWith(film);
    const onCurrentItemChange = jest.fn();
    renderPlayer({ onCurrentItemChange });
    await addFile('Film.mkv');
    expect(onCurrentItemChange).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Film.mkv' }));
    screen.getByRole('button', { name: 'Cancel' }).focus();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); });

    expect(screen.getByText('No video loaded')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close video' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open video' })).toHaveFocus();
    expect(onCurrentItemChange).toHaveBeenCalledTimes(2);
    expect(onCurrentItemChange).toHaveBeenLastCalledWith(null);
    expect(mockControls.isDisabled).toBe(true);
    // The file stays in the playlist, so it can be picked again.
    expect(mockPanel.playlist).toHaveLength(1);
    expect(mockPanel.currentVideoIndex).toBeNull();
  });

  it('does not bring back the video that the cancelled file replaced', async () => {
    const film = fakePlayer();
    loadWith(film);
    renderPlayer();
    addStream('Live');
    expect(video()).toHaveAttribute('src', 'https://example.com/Live.webm');
    await addFile('Film.mkv');
    await select(1);
    expect(loadingMessage()).toBeInTheDocument();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); });

    expect(video()).not.toHaveAttribute('src');
    expect(screen.queryByText('Now playing')).not.toBeInTheDocument();
    expect(screen.getByText('No video loaded')).toBeInTheDocument();
    expect(mockPanel.playlist).toHaveLength(2);
    expect(mockPanel.currentVideoIndex).toBeNull();
  });

  it('ignores the cancelled file if its load still completes afterwards', async () => {
    const film = fakePlayer(['English']);
    // A player that cannot be cancelled finishes loading after Cancel.
    film.cancel.mockImplementation(() => {});
    loadWith(film);
    renderPlayer();
    await addFile('Film.mkv');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); });

    await act(async () => { film.finishLoading(); });

    expect(screen.getByText('No video loaded')).toBeInTheDocument();
    expect(mockControls.audioTracks).toEqual([]);
  });

  it('reports a file that cannot be loaded', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const film = fakePlayer();
    film.initialize.mockRejectedValue(new Error('unsupported'));
    loadWith(film);
    renderPlayer();

    await addFile('Film.mkv');

    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Failed to process video', variant: 'destructive' }));
    expect(loadingMessage()).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });
});

describe('LightBirdPlayer audio track switch', () => {
  async function switchTrackOf(film: ReturnType<typeof fakePlayer>) {
    await finishLoading(film);
    expect(mockControls.audioTracks).toHaveLength(2);
    act(() => { void mockControls.onAudioTrackChange('1'); });
    expect(switchMessage()).toBeInTheDocument();
  }

  it('makes the track active once the switch is done', async () => {
    const film = fakePlayer(['English', 'Commentary']);
    loadWith(film);
    renderPlayer();
    await addFile('Film.mkv');
    await switchTrackOf(film);

    await act(async () => { film.finishSwitch(); });

    expect(film.switchAudioTrack).toHaveBeenCalledWith('1');
    expect(switchMessage()).not.toBeInTheDocument();
    expect(mockControls.activeAudioTrack).toBe('1');
  });

  it('ignores an audio switch completing after a newer selection', async () => {
    const film = fakePlayer(['English', 'Commentary']);
    let finishEarlier: () => void = () => {};
    film.switchAudioTrack.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finishEarlier = resolve;
    }));
    loadWith(film);
    renderPlayer();
    await addFile('Film.mkv');
    await switchTrackOf(film);

    act(() => { void mockControls.onAudioTrackChange('0'); });
    await act(async () => { film.finishSwitch(); });
    await act(async () => { finishEarlier(); });

    expect(mockControls.activeAudioTrack).toBe('0');
    expect(switchMessage()).not.toBeInTheDocument();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('reports a switch that fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const film = fakePlayer(['English', 'Commentary']);
    loadWith(film);
    renderPlayer();
    await addFile('Film.mkv');
    await switchTrackOf(film);

    await act(async () => { film.failSwitch(new Error('remux failed')); });

    expect(mockToast).toHaveBeenCalledWith({ title: 'Failed to switch audio track', variant: 'destructive' });
    expect(switchMessage()).not.toBeInTheDocument();
    expect(mockControls.activeAudioTrack).toBe('0');
  });

  it('does not report a failure when Close video ends the switch', async () => {
    const film = fakePlayer(['English', 'Commentary']);
    loadWith(film);
    renderPlayer();
    await addFile('Film.mkv');
    await switchTrackOf(film);

    await act(async () => { fireEvent.click(closeButton()); });

    expect(film.cancel).toHaveBeenCalledTimes(1);
    expect(mockToast).not.toHaveBeenCalled();
    expect(switchMessage()).not.toBeInTheDocument();
    expect(screen.getByText('No video loaded')).toBeInTheDocument();
  });

  it('leaves the loading screen to a file that is opened during the switch', async () => {
    const film = fakePlayer(['English', 'Commentary']);
    const sequel = fakePlayer();
    loadWith(film, sequel);
    renderPlayer();
    await addFile('Film.mkv');
    await addFile('Sequel.mkv');
    await switchTrackOf(film);

    await select(1);

    expect(mockToast).not.toHaveBeenCalled();
    expect(loadingMessage()).toBeInTheDocument();
  });
});

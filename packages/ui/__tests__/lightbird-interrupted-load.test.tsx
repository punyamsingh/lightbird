import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { CancellationError, createVideoPlayer } from '@lightbird/core';
import LightBirdPlayer from '../src/lightbird-player';

let mockPanel: any;
let mockControls: any;
const mockToast = jest.fn();

jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => false }));
jest.mock('../src/hooks/use-toast', () => ({ useToast: () => ({ toast: mockToast }) }));
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  createVideoPlayer: jest.fn(),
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
  players.forEach((player) => jest.mocked(createVideoPlayer).mockReturnValueOnce(player as any));
}

const video = () => document.querySelector('video')!;
const loadingMessage = () => screen.queryByText('Loading video...');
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
    render(<LightBirdPlayer />);
    addStream('Live');
    await addFile('Film.mkv');
    await select(1);
    expect(loadingMessage()).toBeInTheDocument();

    await select(0);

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
    render(<LightBirdPlayer />);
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
    render(<LightBirdPlayer />);
    addStream('Live');
    await addFile('Film.mkv');
    await select(1);
    await select(0);

    await act(async () => { film.finishLoading(); });

    expect(loadingMessage()).not.toBeInTheDocument();
    expect(screen.getByText('Now playing')).toBeInTheDocument();
    expect(mockControls.audioTracks).toEqual([]);
  });

  it('leaves the loading screen to another file that takes its place', async () => {
    const first = fakePlayer(['First audio']);
    const second = fakePlayer(['Second audio']);
    loadWith(first, second);
    render(<LightBirdPlayer />);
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

    await act(async () => { second.finishLoading(); });

    expect(loadingMessage()).not.toBeInTheDocument();
    expect(mockControls.audioTracks).toEqual([{ id: '0', name: 'Second audio', lang: 'en' }]);
  });
});

describe('LightBirdPlayer load that is cancelled or fails', () => {
  it('stops when Cancel is pressed, without reporting a failure', async () => {
    const film = fakePlayer();
    loadWith(film);
    render(<LightBirdPlayer />);
    await addFile('Film.mkv');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); });

    expect(film.cancel).toHaveBeenCalledTimes(1);
    expect(film.destroy).toHaveBeenCalledTimes(1);
    expect(loadingMessage()).not.toBeInTheDocument();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('reports a file that cannot be loaded', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const film = fakePlayer();
    film.initialize.mockRejectedValue(new Error('unsupported'));
    loadWith(film);
    render(<LightBirdPlayer />);

    await addFile('Film.mkv');

    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Failed to process video', variant: 'destructive' }));
    expect(loadingMessage()).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });
});

describe('LightBirdPlayer audio track switch', () => {
  async function switchTrackOf(film: ReturnType<typeof fakePlayer>) {
    await act(async () => { film.finishLoading(); });
    expect(mockControls.audioTracks).toHaveLength(2);
    act(() => { void mockControls.onAudioTrackChange('1'); });
    expect(screen.getByText('Switching audio track...')).toBeInTheDocument();
  }

  it('makes the track active once the switch is done', async () => {
    const film = fakePlayer(['English', 'Commentary']);
    loadWith(film);
    render(<LightBirdPlayer />);
    await addFile('Film.mkv');
    await switchTrackOf(film);

    await act(async () => { film.finishSwitch(); });

    expect(film.switchAudioTrack).toHaveBeenCalledWith('1');
    expect(screen.queryByText('Switching audio track...')).not.toBeInTheDocument();
    expect(mockControls.activeAudioTrack).toBe('1');
  });

  it('reports a switch that fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const film = fakePlayer(['English', 'Commentary']);
    loadWith(film);
    render(<LightBirdPlayer />);
    await addFile('Film.mkv');
    await switchTrackOf(film);

    await act(async () => { film.failSwitch(new Error('remux failed')); });

    expect(mockToast).toHaveBeenCalledWith({ title: 'Failed to switch audio track', variant: 'destructive' });
    expect(screen.queryByText('Switching audio track...')).not.toBeInTheDocument();
    expect(mockControls.activeAudioTrack).toBe('0');
  });

  it('does not report a failure when Close video ends the switch', async () => {
    const film = fakePlayer(['English', 'Commentary']);
    loadWith(film);
    render(<LightBirdPlayer />);
    await addFile('Film.mkv');
    await switchTrackOf(film);

    await act(async () => { fireEvent.click(closeButton()); });

    expect(film.cancel).toHaveBeenCalledTimes(1);
    expect(mockToast).not.toHaveBeenCalled();
    expect(screen.queryByText('Switching audio track...')).not.toBeInTheDocument();
    expect(screen.getByText('No video loaded')).toBeInTheDocument();
  });

  it('leaves the loading screen to a file that is opened during the switch', async () => {
    const film = fakePlayer(['English', 'Commentary']);
    const sequel = fakePlayer();
    loadWith(film, sequel);
    render(<LightBirdPlayer />);
    await addFile('Film.mkv');
    await addFile('Sequel.mkv');
    await switchTrackOf(film);

    await select(1);

    expect(mockToast).not.toHaveBeenCalled();
    expect(loadingMessage()).toBeInTheDocument();
  });
});

import React from 'react';
import { PlaybackError } from '@lightbird/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import LightBirdPlayer from '../src/lightbird-player';

let mockPanel: any;
let mockControls: any;
const mockToast = jest.fn();
const mockInitialize = jest.fn();

jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => false }));
jest.mock('../src/hooks/use-toast', () => ({ useToast: () => ({ toast: mockToast }) }));
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  createVideoPlayer: (...args: unknown[]) => jest.requireActual('../test-utils/plain-url-player').plainUrlPlayer(...args) ?? {
    initialize: mockInitialize,
    getAudioTracks: () => [],
    getSubtitles: () => [],
    destroy: () => {},
  },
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
const url = (name: string) => `https://example.com/${name}.webm`;
const toastTitles = () => mockToast.mock.calls.map(([options]) => options.title);
const STOPPED = 'No item in the playlist could be played';

function addStreams(...names: string[]) {
  names.forEach((name) => act(() => mockPanel.onAddStream(url(name), name)));
}

/** The source cannot be played: the element reports a format error. */
function failToPlay() {
  Object.defineProperty(video(), 'error', { configurable: true, get: () => ({ code: 4, message: '' }) });
  fireEvent.error(video());
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('LightBirdPlayer skipping items that cannot be played', () => {
  it.each<[string, Error]>([
    ['a codec error', new PlaybackError('video_codec', 'decode', 'mkv')],
    ['an unexpected error', new Error('The MKV did not present a frame.')],
  ])('advances after an MKV fails with %s before attaching', async (_label, error) => {
    let rejectInit!: (error: Error) => void;
    mockInitialize.mockImplementationOnce(() => new Promise((_, reject) => { rejectInit = reject; }));
    mockInitialize.mockImplementationOnce(async (element: HTMLVideoElement) => { element.src = 'blob:next'; });
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    render(<LightBirdPlayer />);
    const files = ['bad.mkv', 'next.mp4'].map(name => new File(['video'], name));
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Open video files'), { target: { files } });
    });
    expect(mockPanel.currentVideoIndex).toBe(0);
    await act(async () => {
      rejectInit(error);
    });
    expect(mockPanel.currentVideoIndex).toBe(1);
    expect(video()).toHaveAttribute('src', 'blob:next');
    expect(toastTitles()).toEqual(['Skipping unplayable file']);
    consoleError.mockRestore();
  });

  it('skips a stream that fails and plays the next one', () => {
    render(<LightBirdPlayer />);
    addStreams('One', 'Two', 'Three');

    failToPlay();

    expect(video()).toHaveAttribute('src', url('Two'));
    expect(mockPanel.currentVideoIndex).toBe(1);
    expect(toastTitles()).toEqual(['Skipping unplayable file']);
  });

  it('stops after one pass when every stream fails', () => {
    render(<LightBirdPlayer />);
    addStreams('One', 'Two', 'Three');

    failToPlay();
    failToPlay();
    expect(video()).toHaveAttribute('src', url('Three'));
    failToPlay();

    // The third failure does not go back to the first stream.
    expect(video()).toHaveAttribute('src', url('Three'));
    expect(mockPanel.currentVideoIndex).toBe(2);
    expect(screen.getByRole('alert')).toHaveTextContent('Playback Error');
    expect(toastTitles()).toEqual(['Skipping unplayable file', 'Skipping unplayable file', STOPPED]);

    // A further error on the same stream starts nothing and says nothing more.
    failToPlay();
    expect(video()).toHaveAttribute('src', url('Three'));
    expect(toastTitles().filter((title) => title === STOPPED)).toHaveLength(1);
  });

  it('keeps skipping a single bad stream however often it comes round', () => {
    render(<LightBirdPlayer />);
    addStreams('Bad', 'Good');

    for (let round = 0; round < 3; round += 1) {
      failToPlay();
      expect(video()).toHaveAttribute('src', url('Good'));
      fireEvent.loadedData(video());
      act(() => mockControls.onNext());
      expect(video()).toHaveAttribute('src', url('Bad'));
    }
    expect(toastTitles()).not.toContain(STOPPED);
  });

  it('counts afresh once a stream has loaded', () => {
    render(<LightBirdPlayer />);
    addStreams('One', 'Two', 'Three');

    failToPlay();
    failToPlay();
    fireEvent.loadedData(video());
    // Three played for a while and then broke: the pass starts again.
    failToPlay();

    expect(video()).toHaveAttribute('src', url('One'));
    expect(toastTitles()).not.toContain(STOPPED);
  });

  it('tries again when the user asks for the next item after it stopped', () => {
    render(<LightBirdPlayer />);
    addStreams('One', 'Two', 'Three');
    failToPlay();
    failToPlay();
    failToPlay();
    expect(video()).toHaveAttribute('src', url('Three'));

    act(() => mockControls.onNext());
    expect(video()).toHaveAttribute('src', url('One'));

    failToPlay();
    expect(video()).toHaveAttribute('src', url('Two'));
  });

  it('tries again when the user picks an item after it stopped', () => {
    render(<LightBirdPlayer />);
    addStreams('One', 'Two');
    failToPlay();
    failToPlay();
    expect(video()).toHaveAttribute('src', url('Two'));

    act(() => mockPanel.onSelectVideo(0));
    expect(video()).toHaveAttribute('src', url('One'));
    failToPlay();

    expect(video()).toHaveAttribute('src', url('Two'));
  });

  it('shows the error of the only item without skipping', () => {
    render(<LightBirdPlayer />);
    addStreams('One');

    failToPlay();

    expect(video()).toHaveAttribute('src', url('One'));
    expect(screen.getByRole('alert')).toHaveTextContent('Playback Error');
    expect(mockToast).not.toHaveBeenCalled();
  });
});

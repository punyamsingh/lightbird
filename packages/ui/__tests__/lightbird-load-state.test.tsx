import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createVideoPlayer, describePlaybackError } from '@lightbird/core';
import LightBirdPlayer, { type LightBirdPlayerProps } from '../src/lightbird-player';
import { loadingText, setVideo, showPicture } from '../test-utils/load-state';

let mockPanel: any;
jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => false }));
jest.mock('../src/hooks/use-toast', () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  createVideoPlayer: jest.fn((...args: unknown[]) => jest.requireActual('../test-utils/plain-url-player').plainUrlPlayer(...args)),
}));
jest.mock('@lightbird/core/react', () => ({
  ...jest.requireActual('@lightbird/core/react'),
  usePlaylist: () => jest.requireActual('../test-utils/playlist').usePlaylistWithInstantFiles(),
}));
jest.mock('../src/playlist-panel', () => ({ __esModule: true, default: (props: any) => { mockPanel = props; return null; } }));
jest.mock('../src/player-controls', () => ({
  __esModule: true,
  default: () => <div className="lb-controls"><button aria-label="Play" /></div>,
}));

const CLIP = 'https://example.com/clip.webm';
const LIVE = 'https://example.com/live.m3u8';
const announcer = () => screen.getByTestId('lb-announcer');
const buffering = () => document.querySelector('.lb-buffering');
const button = (name: string) => screen.queryByRole('button', { name });
const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
const addStream = (url: string) => act(async () => { mockPanel.onAddStream(url, 'Clip'); });

/** The engine of the next source. Its load ends when the test says so, and can report its progress. */
function nextEngine() {
  let finish!: () => void;
  let fail!: (error: unknown) => void;
  let report!: (error: unknown) => void;
  const engine = {
    initialize: jest.fn(() => new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; })),
    onPlaybackError: (callback: typeof report) => { report = callback; },
    getAudioTracks: () => [], getSubtitles: () => [], switchSubtitle: jest.fn(), cancel: jest.fn(), destroy: jest.fn(),
  };
  jest.mocked(createVideoPlayer).mockReturnValueOnce(engine as any);
  return {
    engine,
    finish: () => act(async () => finish()),
    fail: (error: unknown) => act(async () => fail(error)),
    report: (error: unknown) => act(async () => report(error)),
    progress: (value: number) => act(async () => jest.mocked(createVideoPlayer).mock.calls.at(-1)![2]!(value)),
  };
}
async function addFile(name: string) {
  await act(async () => {
    fireEvent.change(document.querySelector('input[aria-label="Open video files"]')!, { target: { files: [new File(['video'], name)] } });
  });
}
const renderPlayer = (props?: LightBirdPlayerProps) => render(<LightBirdPlayer {...props} />);

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  jest.useFakeTimers();
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('LightBirdPlayer opening a video', () => {
  it('passes a fast load without a word', async () => {
    const film = nextEngine();
    renderPlayer();
    await addFile('Film.mp4');
    await wait(499);
    expect(loadingText()).toBeNull();
    await film.finish();
    showPicture();
    await wait(5000);
    expect(loadingText()).toBeNull();
    expect(announcer()).toBeEmptyDOMElement();
  });

  it('shows a slow file without a value until the conversion reports one, and keeps Cancel focused', async () => {
    const film = nextEngine();
    renderPlayer();
    await addFile('Film.mkv');
    await wait(500);
    expect(loadingText()).toBeInTheDocument();
    expect(announcer()).toHaveTextContent('Loading video...');
    expect(screen.queryByRole('progressbar')).toBeNull();
    await user.tab();
    while (document.activeElement !== button('Cancel')) await user.tab();

    await film.progress(0.25);
    expect(loadingText('Processing video...')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
    await film.progress(0.5);
    expect(announcer()).toHaveTextContent(/^Processing video\.\.\.$/);
    await film.progress(1);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(button('Cancel')).toHaveFocus();

    await film.finish();
    showPicture();
    expect(loadingText('Processing video...')).toBeNull();
    expect(announcer()).toHaveTextContent('Video ready');
    expect(button('Play')).toHaveFocus();
  });

  it('offers Cancel for a slow stream too, which closes it', async () => {
    renderPlayer({ loadingDelay: 2000 });
    await addStream(CLIP);
    await wait(1999);
    expect(loadingText()).toBeNull();
    await wait(1);
    expect(loadingText()).toBeInTheDocument();
    await user.click(button('Cancel')!);
    expect(loadingText()).toBeNull();
    expect(document.querySelector('video')).not.toHaveAttribute('src');
    expect(button('Open video')).toHaveFocus();
  });

  it('shows nothing of the videos that are skipped in a hurry', async () => {
    const engines = [nextEngine(), nextEngine(), nextEngine()];
    renderPlayer();
    for (const name of ['A.mp4', 'B.mp4', 'C.mp4']) await addFile(name);
    await wait(400);
    for (const index of [1, 2]) {
      await act(async () => mockPanel.onSelectVideo(index));
      await wait(400);
    }
    expect(loadingText()).toBeNull();
    // The ones that were left behind finish late.
    await engines[0].finish();
    await engines[1].finish();
    await wait(99);
    expect(loadingText()).toBeNull();
    await wait(1);
    expect(loadingText()).toBeInTheDocument();
    await engines[2].finish();
    showPicture();
    expect(loadingText()).toBeNull();
  });
});

describe('LightBirdPlayer during playback', () => {
  async function play(props?: LightBirdPlayerProps) {
    renderPlayer(props);
    await addStream(CLIP);
    setVideo({ readyState: 4, paused: false }, 'loadeddata', 'canplay', 'playing');
  }

  it('does not take a short seek for a stall', async () => {
    await play();
    setVideo({ readyState: 1, seeking: true }, 'seeking', 'waiting');
    await wait(400);
    setVideo({ readyState: 4, seeking: false }, 'seeked', 'playing');
    await wait(1000);
    expect(buffering()).toBeNull();
    expect(announcer()).toBeEmptyDOMElement();
  });

  it('shows a stall over the picture, with the title and the video in place', async () => {
    await play();
    setVideo({ readyState: 2 }, 'waiting');
    await wait(500);
    expect(buffering()).toHaveTextContent(/^Buffering\.\.\.$/);
    expect(announcer()).toHaveTextContent('Buffering...');
    expect(screen.getByText('Now playing')).toBeInTheDocument();
    expect(document.querySelector('video')).not.toHaveClass('invisible');
    expect(button('Cancel')).toBeNull();
    setVideo({ readyState: 4 }, 'playing');
    expect(buffering()).toBeNull();
    expect(announcer()).toBeEmptyDOMElement();
  });

  it('leaves a newer announcement alone when the wait ends', async () => {
    await play();
    setVideo({ readyState: 2 }, 'waiting');
    await wait(500);
    act(() => { fireEvent.keyDown(document.querySelector('.lb-player')!, { key: 'm' }); });
    expect(announcer()).toHaveTextContent('Muted');
    setVideo({ readyState: 4 }, 'playing');
    expect(announcer()).toHaveTextContent('Muted');
  });
});

describe('LightBirdPlayer failure', () => {
  it('shows a file that cannot be decoded at once, whatever the delay is', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const film = nextEngine();
    renderPlayer({ loadingDelay: Infinity });
    await addFile('Film.mkv');
    await wait(60_000);
    expect(loadingText()).toBeNull();
    await film.fail(Object.assign(new Error(), { name: 'PlaybackError', detail: { ...describePlaybackError(null, 'decode', 'mkv'), code: 'video_codec', message: 'No picture', recoverable: false, retryable: false } }));
    expect(screen.getByRole('alert')).toHaveTextContent('No picture');
    setVideo({}, 'timeupdate', 'waiting', 'suspend');
    await wait(60_000);
    expect(screen.getByRole('alert')).toHaveTextContent('No picture');
  });

  it('puts a manifest error in the place of the loading screen, and focus on its Retry', async () => {
    const live = nextEngine();
    renderPlayer();
    await addStream(LIVE);
    await live.finish();
    await wait(500);
    while (document.activeElement !== button('Cancel')) await user.tab();
    await live.report(describePlaybackError(null, 'manifest', 'hls'));
    expect(loadingText()).toBeNull();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(button('Retry')).toHaveFocus();

    const again = nextEngine();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(button('Play')).toHaveFocus();
    await again.finish();
    await wait(500);
    expect(loadingText()).toBeInTheDocument();
    showPicture();
    expect(loadingText()).toBeNull();
  });

  it('ends when the video loads after all, and Dismiss does not bring the loading screen', async () => {
    renderPlayer();
    await addStream(CLIP);
    fireEvent.error(document.querySelector('video')!);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    showPicture();
    expect(screen.queryByRole('alert')).toBeNull();

    fireEvent.error(document.querySelector('video')!);
    setVideo({ readyState: 0 });
    await user.click(button('Dismiss')!);
    await wait(5000);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(loadingText()).toBeNull();
  });
});

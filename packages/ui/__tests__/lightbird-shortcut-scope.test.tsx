import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createVideoPlayer } from '@lightbird/core';
import LightBirdPlayer from '../src/lightbird-player';

const mockPlayer = {
  initialize: jest.fn(),
  getSubtitles: jest.fn(() => []),
  getAudioTracks: jest.fn(() => []),
  switchSubtitle: jest.fn(),
  switchAudioTrack: jest.fn(),
  destroy: jest.fn(),
  cancel: jest.fn(),
};

jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  createVideoPlayer: jest.fn(() => mockPlayer),
}));
jest.mock('@lightbird/core/react', () => ({
  ...jest.requireActual('@lightbird/core/react'),
  usePlaylist: () => jest.requireActual('../test-utils/playlist').usePlaylistWithInstantFiles(),
}));
jest.mock('../src/playlist-panel', () => ({ __esModule: true, default: () => null }));
jest.mock('../src/player-controls', () => ({ __esModule: true, default: () => null }));

const video = () => document.querySelector('video')!;

function press(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  act(() => { (document.activeElement ?? document.body).dispatchEvent(event); });
  return event;
}

/** A key press whose handler starts work that settles later, such as a file that loads. */
async function pressAndSettle(key: string) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  await act(async () => { (document.activeElement ?? document.body).dispatchEvent(event); });
  return event;
}

/** Adds a file to the playlist. It starts loading only if nothing is current. */
async function openFile(name = 'clip.mp4') {
  const input = document.querySelector('input[aria-label="Open video files"]')!;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['video'], name, { type: 'video/mp4' })] } });
  });
}

function HostPage() {
  return (
    <>
      <LightBirdPlayer />
      <button type="button">Copy</button>
      <pre tabIndex={0}>a long line of sample code</pre>
    </>
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  mockPlayer.initialize.mockResolvedValue({});
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('LightBirdPlayer shortcuts with no video open', () => {
  it('leaves Space and the arrow keys to the page', () => {
    render(<LightBirdPlayer />);
    for (const key of [' ', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']) {
      expect(press(key).defaultPrevented).toBe(false);
    }
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    expect(screen.getByTestId('lb-announcer')).toHaveTextContent('');
  });

  it('leaves N and P to the page while the playlist is empty', () => {
    render(<LightBirdPlayer />);
    expect(press('n').defaultPrevented).toBe(false);
    expect(press('p').defaultPrevented).toBe(false);
  });

  it('leaves N and P to the page after Close video, and starts nothing', async () => {
    render(<LightBirdPlayer />);
    await openFile('first.mp4');
    await openFile('second.mp4');
    fireEvent.click(screen.getByRole('button', { name: 'Close video' }));
    expect(screen.getByText('No video loaded')).toBeInTheDocument();
    jest.mocked(createVideoPlayer).mockClear();

    expect(press('n').defaultPrevented).toBe(false);
    expect(press('p').defaultPrevented).toBe(false);

    expect(createVideoPlayer).not.toHaveBeenCalled();
    expect(screen.getByText('No video loaded')).toBeInTheDocument();
  });

  it('still opens the shortcut list with ?, typed with Shift', () => {
    render(<LightBirdPlayer />);
    const event = press('?', { shiftKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByRole('dialog', { name: 'Keyboard Shortcuts' })).toBeInTheDocument();
  });
});

describe('LightBirdPlayer shortcuts with a video open', () => {
  it('plays on Space and takes the key', async () => {
    render(<HostPage />);
    await openFile();
    Object.defineProperty(video(), 'paused', { configurable: true, get: () => true });
    jest.mocked(HTMLMediaElement.prototype.play).mockClear();
    const event = press(' ');
    expect(event.defaultPrevented).toBe(true);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
  });

  it('moves to a file added while the video was open on N, and back on P', async () => {
    render(<HostPage />);
    await openFile('first.mp4');
    await openFile('second.mp4');
    expect(video()).toHaveAttribute('aria-label', 'first.mp4');

    const next = await pressAndSettle('n');

    expect(next.defaultPrevented).toBe(true);
    await waitFor(() => expect(video()).toHaveAttribute('aria-label', 'second.mp4'));
    expect(createVideoPlayer).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'second.mp4' }), [], expect.any(Function));

    await pressAndSettle('p');

    await waitFor(() => expect(video()).toHaveAttribute('aria-label', 'first.mp4'));
  });

  it('leaves the arrow keys to a focused region elsewhere on the page', async () => {
    render(<HostPage />);
    await openFile();
    const sample = screen.getByText('a long line of sample code');
    sample.focus();
    const event = press('ArrowRight');
    expect(event.defaultPrevented).toBe(false);
    expect(screen.getByTestId('lb-announcer')).toHaveTextContent('');
  });

  it('leaves Space to a button elsewhere on the page, even after a mouse click', async () => {
    render(<HostPage />);
    await openFile();
    Object.defineProperty(video(), 'paused', { configurable: true, get: () => true });
    jest.mocked(HTMLMediaElement.prototype.play).mockClear();
    const copy = screen.getByRole('button', { name: 'Copy' });
    fireEvent.mouseDown(copy);
    copy.focus();
    const event = press(' ');
    expect(event.defaultPrevented).toBe(false);
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  });

  it('keeps Space as play and pause after a mouse click on a button inside the player', async () => {
    render(<HostPage />);
    await openFile();
    Object.defineProperty(video(), 'paused', { configurable: true, get: () => true });
    jest.mocked(HTMLMediaElement.prototype.play).mockClear();
    const close = screen.getByRole('button', { name: 'Close video' });
    fireEvent.mouseDown(close);
    close.focus();
    press(' ');
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
  });
});

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createVideoPlayer, type PlaybackWarning } from '@lightbird/core';
import { PlaybackDiagnostics } from '@lightbird/core/diagnostics';
import LightBirdPlayer from '../src/lightbird-player';
import { Toaster } from '../src/primitives/toaster';

let mockPanel: any;

jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => false }));
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  createVideoPlayer: jest.fn((...args: unknown[]) => jest.requireActual('../test-utils/plain-url-player').plainUrlPlayer(...args)),
}));
jest.mock('@lightbird/core/react', () => ({
  ...jest.requireActual('@lightbird/core/react'),
  usePlaylist: () => jest.requireActual('../test-utils/playlist').usePlaylistWithInstantFiles(),
}));
jest.mock('../src/playlist-panel', () => ({
  __esModule: true,
  default: (props: any) => { mockPanel = props; return null; },
}));
jest.mock('../src/player-controls', () => ({ __esModule: true, default: () => null }));

const NO_SOUND: PlaybackWarning = {
  code: 'audio_unsupported', codec: 'ac3', message: 'This browser cannot play the Dolby Digital (AC-3) audio.',
};

/** Reports its warnings the way the core players do, including the last `null` when destroyed. */
function fakePlayer() {
  const listeners = new Set<(warning: PlaybackWarning | null) => void>();
  const report = (warning: PlaybackWarning | null) => listeners.forEach((listener) => listener(warning));
  return {
    onPlaybackWarning: (callback: typeof report) => { listeners.add(callback); return () => listeners.delete(callback); },
    initialize: jest.fn().mockResolvedValue(undefined),
    destroy: jest.fn(() => report(null)),
    getSubtitles: () => [],
    getAudioTracks: () => [],
    switchSubtitle: jest.fn(),
    warn: (warning: PlaybackWarning | null) => act(() => report(warning)),
  };
}

async function open(name: string, player: ReturnType<typeof fakePlayer>) {
  jest.mocked(createVideoPlayer).mockReturnValueOnce(player as any);
  const input = document.querySelector('input[aria-label="Open video files"]')!;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['video'], name)] } });
  });
}

/** The toast itself. Radix repeats its text in a live region for a moment. */
const toastText = () => document.querySelector('li[data-state="open"]')?.textContent ?? null;

beforeEach(() => {
  localStorage.clear();
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); });

describe('LightBirdPlayer playback warnings', () => {
  it('tells the viewer about missing sound and leaves the video open', async () => {
    const film = fakePlayer();
    render(<><LightBirdPlayer /><Toaster /></>);
    await open('Film.mkv', film);
    expect(toastText()).toBeNull();

    film.warn(NO_SOUND);

    expect(toastText()).toContain('No sound');
    expect(toastText()).toContain(NO_SOUND.message);
    expect(film.destroy).not.toHaveBeenCalled();
    expect(screen.queryByText('Playback Error')).not.toBeInTheDocument();
  });

  it('removes the message once the problem is gone', async () => {
    const film = fakePlayer();
    render(<><LightBirdPlayer /><Toaster /></>);
    await open('Film.mkv', film);
    film.warn(NO_SOUND);
    film.warn(null);
    expect(toastText()).toBeNull();
  });

  it('removes the message when another video takes its place', async () => {
    const film = fakePlayer();
    render(<><LightBirdPlayer /><Toaster /></>);
    await open('Film.mkv', film);
    film.warn({ code: 'decoder_slow', message: 'This device cannot decode the video fast enough.' });
    expect(toastText()).toContain('Playback is slow');
    act(() => mockPanel.onAddStream('https://example.com/Live.webm', 'Live'));
    await act(async () => { mockPanel.onSelectVideo(1); });
    expect(film.destroy).toHaveBeenCalled();
    expect(toastText()).toBeNull();
  });

  it('shows and records the problems of an address that the browser plays', async () => {
    const diagnostics = new PlaybackDiagnostics();
    const film = fakePlayer();
    jest.mocked(createVideoPlayer).mockReturnValueOnce(film as any);
    render(<><LightBirdPlayer diagnostics={diagnostics} /><Toaster /></>);
    await act(async () => { mockPanel.onAddStream('https://example.com/film.mp4', 'Film'); });
    expect(createVideoPlayer).toHaveBeenLastCalledWith('https://example.com/film.mp4', [], undefined, { type: 'native' });

    film.warn({ code: 'network_slow', message: 'The connection is too slow for this video.' });

    expect(toastText()).toContain('Playback is slow');
    expect(diagnostics.export().sessions.at(-1)).toMatchObject({
      network: true, events: expect.arrayContaining([expect.objectContaining({ type: 'warning', code: 'network_slow' })]),
    });
  });
});

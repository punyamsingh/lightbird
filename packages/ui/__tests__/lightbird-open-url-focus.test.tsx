import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import LightBirdPlayer from '../src/lightbird-player';

const mockPlayer = {
  initialize: jest.fn().mockResolvedValue({}),
  getSubtitles: () => [],
  getAudioTracks: () => [],
  switchSubtitle: jest.fn(),
  switchAudioTrack: jest.fn(),
  destroy: jest.fn(),
  cancel: jest.fn(),
};

let mockCompact = false;

// The real playlist is rendered, because it is what moves focus.
jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => mockCompact }));
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  createVideoPlayer: jest.fn(() => mockPlayer),
}));
jest.mock('@lightbird/core/react', () => ({
  ...jest.requireActual('@lightbird/core/react'),
  usePlaylist: () => jest.requireActual('../test-utils/playlist').usePlaylistWithInstantFiles(),
}));
jest.mock('../src/player-controls', () => ({ __esModule: true, default: () => null }));

const video = () => document.querySelector('video')!;
const sidebar = () => document.querySelector('.lb-playlist')!;
const urlField = () => screen.getByRole('textbox', { name: 'Video URL' });
const button = (name: string) => screen.getByRole('button', { name });

async function openUrl() {
  fireEvent.click(button('Open URL'));
  await waitFor(() => expect(urlField()).toHaveFocus());
}

function addStreamFromUrlField() {
  fireEvent.change(urlField(), { target: { value: 'https://example.com/live.webm' } });
  fireEvent.submit(urlField().closest('form')!);
  expect(button('Close video')).toBeInTheDocument();
}

/** Playback hides the sidebar down to its strip, which takes the URL field away. */
function play() {
  Object.defineProperty(video(), 'paused', { configurable: true, get: () => false });
  fireEvent.play(video());
  expect(sidebar()).toHaveClass('w-11');
}

beforeEach(() => {
  localStorage.clear();
  mockCompact = false;
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('LightBirdPlayer URL field focus', () => {
  it('leaves focus on Open video when Close video brings the sidebar back', async () => {
    render(<LightBirdPlayer />);
    await openUrl();
    addStreamFromUrlField();
    play();

    button('Close video').focus();
    fireEvent.click(button('Close video'));

    await waitFor(() => expect(sidebar()).toHaveClass('w-80'));
    expect(button('Open video')).toHaveFocus();
  });

  it('leaves focus alone when a pause brings the sidebar back', async () => {
    render(<LightBirdPlayer />);
    await openUrl();
    addStreamFromUrlField();
    play();
    button('Close video').focus();

    fireEvent.pause(video());

    await waitFor(() => expect(sidebar()).toHaveClass('w-80'));
    expect(button('Close video')).toHaveFocus();
  });

  it('leaves focus alone when the sidebar is expanded by hand', async () => {
    render(<LightBirdPlayer />);
    await openUrl();
    fireEvent.click(button('Collapse Playlist'));

    // Focus opens the button's tooltip, which is a state update.
    act(() => button('Expand Playlist').focus());
    fireEvent.click(button('Expand Playlist'));

    expect(urlField()).not.toHaveFocus();
  });

  it('focuses the URL field again when Open URL is pressed a second time', async () => {
    render(<LightBirdPlayer />);
    await openUrl();
    button('Open video').focus();
    expect(urlField()).not.toHaveFocus();

    await openUrl();
  });

  it('focuses the URL field of the sheet in a narrow player, each time it is opened', async () => {
    mockCompact = true;
    render(<LightBirdPlayer />);
    await openUrl();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Playlist' })).not.toBeInTheDocument());

    await openUrl();
  });

  it('focuses the URL field again when Open URL is used after Close video', async () => {
    render(<LightBirdPlayer />);
    await openUrl();
    addStreamFromUrlField();
    fireEvent.click(button('Close video'));
    expect(button('Open video')).toHaveFocus();

    await openUrl();
  });

  it('focuses the URL field again when Open URL is used after the video was removed', async () => {
    render(<LightBirdPlayer />);
    await openUrl();
    addStreamFromUrlField();
    fireEvent.click(button('Remove from playlist'));
    button('Open video').focus();

    await openUrl();
  });

  it('does not pull focus into the sidebar that the first item opens', async () => {
    render(<LightBirdPlayer hideEmptyPlaylist />);
    await openUrl();
    fireEvent.click(button('Collapse Playlist'));
    expect(button('Open URL')).toHaveFocus();

    const input = document.querySelector('input[aria-label="Open video files"]')!;
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(['video'], 'Holiday.mp4', { type: 'video/mp4' })] } });
    });

    await waitFor(() => expect(sidebar()).toHaveClass('w-80'));
    expect(button('Play Holiday.mp4')).toBeInTheDocument();
    expect(urlField()).not.toHaveFocus();
  });

  it('does not pull focus into the sidebar when a narrow player whose sheet was dismissed grows wide', async () => {
    mockCompact = true;
    const { rerender } = render(<LightBirdPlayer />);
    await openUrl();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Playlist' })).not.toBeInTheDocument());

    // A tablet turned to landscape, for example.
    mockCompact = false;
    rerender(<LightBirdPlayer />);

    expect(sidebar()).toHaveClass('w-80');
    expect(urlField()).not.toHaveFocus();
  });
});

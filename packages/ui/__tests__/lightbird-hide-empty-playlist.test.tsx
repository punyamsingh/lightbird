import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import LightBirdPlayer from '../src/lightbird-player';

let mockCompact = false;
const mockPlayer = {
  initialize: jest.fn().mockResolvedValue({}),
  getSubtitles: () => [],
  getAudioTracks: () => [],
  switchSubtitle: jest.fn(),
  switchAudioTrack: jest.fn(),
  destroy: jest.fn(),
  cancel: jest.fn(),
};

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

const sidebar = () => document.querySelector('.lb-playlist')!;
const openUrl = () => screen.getByRole('button', { name: 'Open URL' });
const savedStream = { id: 'saved', name: 'Saved stream', url: 'https://example.com/saved.webm', type: 'stream' };

function expectHidden() {
  expect(sidebar()).toHaveAttribute('inert');
  expect(sidebar()).toHaveAttribute('aria-hidden', 'true');
  expect(sidebar()).toHaveClass('w-0');
  expect(screen.queryByRole('button', { name: 'Expand Playlist' })).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Video URL' })).not.toBeInTheDocument();
}

/** Folded to its strip: out of the way, with a button to open it. */
function expectFolded() {
  expect(sidebar()).not.toHaveAttribute('inert');
  expect(sidebar()).not.toHaveAttribute('aria-hidden');
  expect(sidebar()).toHaveClass('w-11');
  expect(sidebar()).toHaveAttribute('data-state', 'collapsed');
  expect(screen.getByRole('button', { name: 'Expand Playlist' })).toBeInTheDocument();
}

function expectOpen() {
  expect(sidebar()).not.toHaveAttribute('inert');
  expect(sidebar()).not.toHaveAttribute('aria-hidden');
  expect(sidebar()).toHaveClass('w-80');
  expect(screen.getByRole('textbox', { name: 'Video URL' })).toBeInTheDocument();
}

async function openFile(name: string) {
  const input = document.querySelector('input[aria-label="Open video files"]')!;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['video'], name, { type: 'video/mp4' })] } });
  });
}

beforeEach(() => {
  localStorage.clear();
  mockCompact = false;
});

describe('LightBirdPlayer without hideEmptyPlaylist', () => {
  it('opens the sidebar and shows the playlist button from the start', () => {
    render(<LightBirdPlayer />);
    expectOpen();
    expect(screen.getByRole('button', { name: 'Playlist (0)' })).toBeInTheDocument();
  });
});

describe('LightBirdPlayer hideEmptyPlaylist in a wide player', () => {
  it('hides the empty sidebar completely', () => {
    render(<LightBirdPlayer hideEmptyPlaylist />);
    expectHidden();
    expect(screen.queryByRole('button', { name: 'Playlist (0)' })).not.toBeInTheDocument();
    expect(document.querySelector('.lb-topbar')).not.toBeInTheDocument();
  });

  it('opens the sidebar from Open URL with the URL field focused', async () => {
    render(<LightBirdPlayer hideEmptyPlaylist />);
    fireEvent.click(openUrl());
    expectOpen();
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Video URL' })).toHaveFocus());
  });

  it('hides it again when it is collapsed while still empty, and returns focus to Open URL', () => {
    render(<LightBirdPlayer hideEmptyPlaylist />);
    fireEvent.click(openUrl());
    const collapse = screen.getByRole('button', { name: 'Collapse Playlist' });
    // Focus opens the button's tooltip, which is a state update.
    act(() => collapse.focus());
    fireEvent.click(collapse);
    expectHidden();
    expect(openUrl()).toHaveFocus();
  });

  it('opens the sidebar when the first item is added', async () => {
    render(<LightBirdPlayer hideEmptyPlaylist />);
    expectHidden();
    await openFile('Holiday.mp4');
    await waitFor(expectOpen);
    expect(screen.getByRole('button', { name: 'Play Holiday.mp4' })).toBeInTheDocument();
  });

  it('shows saved streams restored on mount as a folded sidebar', () => {
    localStorage.setItem('lightbird-playlist', JSON.stringify([savedStream]));
    render(<LightBirdPlayer hideEmptyPlaylist />);
    expectFolded();
  });

  it('opens and folds by hand while no video is open', () => {
    localStorage.setItem('lightbird-playlist', JSON.stringify([savedStream]));
    render(<LightBirdPlayer hideEmptyPlaylist />);
    fireEvent.click(screen.getByRole('button', { name: 'Expand Playlist' }));
    expectOpen();
    expect(screen.getByRole('button', { name: 'Play Saved stream' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Playlist' }));
    expectFolded();
  });

  it('folds the sidebar when the video is closed, and keeps the playlist', async () => {
    render(<LightBirdPlayer hideEmptyPlaylist />);
    await openFile('Holiday.mp4');
    await waitFor(expectOpen);

    fireEvent.click(screen.getByRole('button', { name: 'Close video' }));

    await waitFor(expectFolded);
    expect(screen.getByRole('button', { name: 'Open video' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Expand Playlist' }));
    expect(screen.getByRole('button', { name: 'Play Holiday.mp4' })).toBeInTheDocument();
  });

  it('keeps the sidebar folded when the video is closed while it plays', async () => {
    render(<LightBirdPlayer hideEmptyPlaylist />);
    await openFile('Holiday.mp4');
    await waitFor(expectOpen);
    // Playback folds the sidebar, and a pause would bring it back.
    const video = document.querySelector('video')!;
    Object.defineProperty(video, 'paused', { configurable: true, get: () => false });
    fireEvent.play(video);
    expectFolded();

    fireEvent.click(screen.getByRole('button', { name: 'Close video' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Open video' })).toHaveFocus());
    expectFolded();
  });

  it('opens the sidebar again when another video is opened', async () => {
    render(<LightBirdPlayer hideEmptyPlaylist />);
    await openFile('Holiday.mp4');
    fireEvent.click(await screen.findByRole('button', { name: 'Close video' }));
    await waitFor(expectFolded);

    await openFile('Second.mp4');

    await waitFor(expectOpen);
  });

  it('hides the folded sidebar when its last item is removed, with focus on Open video', async () => {
    localStorage.setItem('lightbird-playlist', JSON.stringify([savedStream]));
    render(<LightBirdPlayer hideEmptyPlaylist />);
    fireEvent.click(screen.getByRole('button', { name: 'Expand Playlist' }));

    fireEvent.click(screen.getByRole('button', { name: 'Remove from playlist' }));

    expectHidden();
    expect(sidebar()).toHaveAttribute('data-state', 'hidden');
    expect(screen.getByRole('button', { name: 'Open video' })).toHaveFocus();
  });

  it('hides the sidebar when the open video is removed as the last item', async () => {
    render(<LightBirdPlayer hideEmptyPlaylist />);
    await openFile('Holiday.mp4');
    await waitFor(expectOpen);

    fireEvent.click(screen.getByRole('button', { name: 'Remove from playlist' }));

    await waitFor(expectHidden);
    expect(screen.getByRole('button', { name: 'Open video' })).toHaveFocus();
  });
});

describe('LightBirdPlayer without hideEmptyPlaylist, after Close video', () => {
  it('keeps the sidebar open and keeps it when the last item is removed', async () => {
    render(<LightBirdPlayer />);
    await openFile('Holiday.mp4');
    fireEvent.click(await screen.findByRole('button', { name: 'Close video' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open video' })).toHaveFocus());
    expectOpen();

    fireEvent.click(screen.getByRole('button', { name: 'Remove from playlist' }));

    expectOpen();
  });
});

describe('LightBirdPlayer hideEmptyPlaylist in a compact player', () => {
  beforeEach(() => { mockCompact = true; });

  it('shows no playlist button while the playlist is empty', () => {
    render(<LightBirdPlayer hideEmptyPlaylist />);
    expect(screen.queryByRole('button', { name: 'Playlist (0)' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Playlist' })).not.toBeInTheDocument();
  });

  it('opens the playlist sheet from Open URL with the URL field focused', async () => {
    render(<LightBirdPlayer hideEmptyPlaylist />);
    fireEvent.click(openUrl());
    expect(screen.getByRole('dialog', { name: 'Playlist' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Video URL' })).toHaveFocus());
  });

  it('shows the playlist button once there is an item', async () => {
    render(<LightBirdPlayer hideEmptyPlaylist />);
    await openFile('Holiday.mp4');
    expect(await screen.findByRole('button', { name: 'Playlist (1)' })).toBeInTheDocument();
  });
});

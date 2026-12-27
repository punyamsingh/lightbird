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

  it('opens the sidebar when saved streams are restored on mount', () => {
    localStorage.setItem('lightbird-playlist', JSON.stringify([savedStream]));
    render(<LightBirdPlayer hideEmptyPlaylist />);
    expectOpen();
    expect(screen.getByRole('button', { name: 'Play Saved stream' })).toBeInTheDocument();
  });

  it('behaves like the default sidebar once it has an item', () => {
    localStorage.setItem('lightbird-playlist', JSON.stringify([savedStream]));
    render(<LightBirdPlayer hideEmptyPlaylist />);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Playlist' }));
    // Collapsed, not hidden: the strip with its Expand button is back.
    expect(sidebar()).not.toHaveAttribute('inert');
    expect(sidebar()).toHaveClass('w-11');
    fireEvent.click(screen.getByRole('button', { name: 'Expand Playlist' }));
    expectOpen();
  });

  it('keeps an open sidebar open when its last item is removed', () => {
    localStorage.setItem('lightbird-playlist', JSON.stringify([savedStream]));
    render(<LightBirdPlayer hideEmptyPlaylist />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove from playlist' }));
    expect(screen.queryByRole('button', { name: 'Play Saved stream' })).not.toBeInTheDocument();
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

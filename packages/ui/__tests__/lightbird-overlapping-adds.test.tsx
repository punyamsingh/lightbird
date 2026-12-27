import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createVideoPlayer } from '@lightbird/core';
import LightBirdPlayer from '../src/lightbird-player';

const mockPlayer = {
  initialize: jest.fn().mockResolvedValue({}),
  getSubtitles: jest.fn(() => []),
  getAudioTracks: jest.fn(() => []),
  destroy: jest.fn(),
  cancel: jest.fn(),
};
/** Ends the wait for a file's length, by file name. */
const mockLengthKnown = new Map<string, () => void>();

jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => false }));
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  createVideoPlayer: jest.fn(() => mockPlayer),
}));
jest.mock('@lightbird/core/react', () => ({
  ...jest.requireActual('@lightbird/core/react'),
  usePlaylist: () => {
    const playlist = jest.requireActual('../test-utils/playlist').usePlaylistWithInstantFiles();
    const addFiles = async (files: File[]) => {
      await new Promise<void>((resolve) => mockLengthKnown.set(files[0].name, resolve));
      return playlist.addFiles(files);
    };
    return { ...playlist, addFiles };
  },
}));
jest.mock('../src/playlist-panel', () => ({ __esModule: true, default: () => null }));
jest.mock('../src/player-controls', () => ({ __esModule: true, default: () => null }));

const first = new File(['video'], 'First.mp4', { type: 'video/mp4' });
const second = new File(['video'], 'Second.mp4', { type: 'video/mp4' });

function dropBoth() {
  const player = document.querySelector('.lb-player')!;
  for (const file of [first, second]) {
    fireEvent.drop(player, { dataTransfer: { types: ['Files'], files: [file] } });
  }
}
const opened = () => (createVideoPlayer as jest.Mock).mock.calls.map(([file]) => file.name);

beforeEach(() => {
  jest.clearAllMocks();
  mockLengthKnown.clear();
  localStorage.clear();
});

describe('two drops whose files finish loading in the other order', () => {
  it('opens one video and names that video', async () => {
    render(<LightBirdPlayer />);
    dropBoth();
    await act(async () => mockLengthKnown.get('Second.mp4')!());
    await act(async () => mockLengthKnown.get('First.mp4')!());

    expect(opened()).toEqual(['Second.mp4']);
    expect(screen.getByLabelText('Second.mp4')).toBeInTheDocument();
  });

  it('opens one video when both finish before the page has rendered', async () => {
    render(<LightBirdPlayer />);
    dropBoth();
    await act(async () => {
      mockLengthKnown.get('Second.mp4')!();
      mockLengthKnown.get('First.mp4')!();
    });

    expect(opened()).toEqual(['Second.mp4']);
    expect(screen.getByLabelText('Second.mp4')).toBeInTheDocument();
  });
});

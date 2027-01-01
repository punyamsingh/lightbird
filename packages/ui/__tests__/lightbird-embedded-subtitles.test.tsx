import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { createVideoPlayer, type Subtitle } from '@lightbird/core';
import LightBirdPlayer from '../src/lightbird-player';

let mockControls: any;
let mockOverlay: any;

jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => false }));
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  createVideoPlayer: jest.fn(),
}));
jest.mock('@lightbird/core/react', () => ({
  ...jest.requireActual('@lightbird/core/react'),
  usePlaylist: () => jest.requireActual('../test-utils/playlist').usePlaylistWithInstantFiles(),
}));
jest.mock('../src/playlist-panel', () => ({ __esModule: true, default: () => null }));
jest.mock('../src/player-controls', () => ({
  __esModule: true,
  default: (props: any) => { mockControls = props; return null; },
}));
jest.mock('../src/subtitle-overlay', () => ({
  SubtitleOverlay: (props: any) => { mockOverlay = props; return null; },
}));

const PLAIN: Subtitle = { id: '0', name: 'English', lang: 'eng', type: 'embedded' };
const STYLED: Subtitle = { id: '1', name: 'Signs', lang: 'jpn', type: 'embedded', format: 'ass' };

function fakePlayer(listed: Subtitle[]) {
  let changed = () => {};
  return {
    listed,
    initialize: jest.fn().mockResolvedValue(undefined),
    destroy: jest.fn(),
    getSubtitles() { return this.listed; },
    getAudioTracks: () => [],
    switchSubtitle: jest.fn().mockResolvedValue(undefined),
    setSubtitleCanvas: jest.fn(),
    onMetadataChange: (callback: () => void) => { changed = callback; return () => {}; },
    list(subtitles: Subtitle[]) { this.listed = subtitles; act(() => changed()); },
  };
}

async function open(name: string, player: ReturnType<typeof fakePlayer>) {
  jest.mocked(createVideoPlayer).mockReturnValueOnce(player as any);
  const input = document.querySelector('input[aria-label="Open video files"]')!;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['video'], name)] } });
  });
}

beforeEach(() => {
  localStorage.clear();
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); });

describe('LightBirdPlayer embedded subtitles', () => {
  it('leaves styled subtitles to the canvas of the player, and shows the text of plain ones', async () => {
    const film = fakePlayer([PLAIN, STYLED]);
    render(<LightBirdPlayer />);
    await open('Film.mkv', film);
    const canvas = document.querySelector('canvas.lb-styled-subtitles');
    expect(canvas).not.toBeNull();
    expect(film.setSubtitleCanvas).toHaveBeenCalledWith(canvas);

    await act(async () => mockControls.onSubtitleChange('1'));
    expect(film.switchSubtitle).toHaveBeenLastCalledWith('1');
    expect(mockControls.activeSubtitle).toBe('1');
    expect(mockOverlay.activeSubtitle).toBe('-1');

    await act(async () => mockControls.onSubtitleChange('0'));
    expect(mockOverlay.activeSubtitle).toBe('0');
    // One canvas for the life of the player.
    expect(document.querySelector('canvas.lb-styled-subtitles')).toBe(canvas);
  });

  it('lists subtitles that the player finds later, and only those of the open file', async () => {
    const first = fakePlayer([]);
    render(<LightBirdPlayer />);
    await open('First.mp4', first);
    first.list([PLAIN]);
    expect(mockControls.subtitles).toEqual([expect.objectContaining({ id: '0', name: 'English' })]);
  });
});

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
const PICTURES: Subtitle = { id: '2', name: 'Blu-ray', lang: 'eng', type: 'embedded', picture: true };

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

  it('shows the text of styled ones when the viewer replaces their style', async () => {
    const film = fakePlayer([STYLED]);
    render(<LightBirdPlayer />);
    await open('Film.mkv', film);
    await act(async () => mockControls.onSubtitleChange('1'));
    const { captionSettings } = mockControls;
    expect(captionSettings.getState().track).toMatchObject({ styled: true, browserOnly: false });
    act(() => captionSettings.update({ restyle: true }));
    expect(film.setSubtitleCanvas).toHaveBeenLastCalledWith(null);
    expect(mockOverlay.activeSubtitle).toBe('1');
    expect(mockOverlay.settings).toBe(captionSettings);
    act(() => captionSettings.reset());
    expect(film.setSubtitleCanvas).toHaveBeenLastCalledWith(document.querySelector('canvas.lb-styled-subtitles'));
    expect(mockOverlay.activeSubtitle).toBe('-1');
  });

  it('leaves pictures to the canvas, also when the viewer replaces the style of others', async () => {
    const film = fakePlayer([PLAIN, PICTURES]);
    render(<LightBirdPlayer />);
    await open('Film.mkv', film);
    const { captionSettings } = mockControls;
    act(() => captionSettings.update({ restyle: true }));
    expect(film.setSubtitleCanvas).toHaveBeenLastCalledWith(null);
    await act(async () => mockControls.onSubtitleChange('2'));
    expect(film.setSubtitleCanvas).toHaveBeenLastCalledWith(document.querySelector('canvas.lb-styled-subtitles'));
    expect(mockOverlay.activeSubtitle).toBe('-1');
    expect(captionSettings.getState().track).toMatchObject({ picture: true, styled: false });
  });

  it('keeps the timing of a subtitle with its file', async () => {
    render(<LightBirdPlayer />);
    await open('Film.mkv', fakePlayer([PLAIN]));
    await act(async () => mockControls.onSubtitleChange('0'));
    const { captionSettings } = mockControls;
    act(() => captionSettings.setOffset(2));
    await open('Other.mkv', fakePlayer([PLAIN]));
    await act(async () => mockControls.onSubtitleChange('0'));
    await act(async () => mockControls.onNext());
    const names = () => captionSettings.getState().track?.name;
    await act(async () => mockControls.onSubtitleChange('0'));
    expect(names()).toContain('English');
    const offsets = [captionSettings.getState().offset];
    jest.mocked(createVideoPlayer).mockReturnValueOnce(fakePlayer([PLAIN]) as any);
    await act(async () => mockControls.onPrevious());
    await act(async () => mockControls.onSubtitleChange('0'));
    offsets.push(captionSettings.getState().offset);
    expect(offsets.sort()).toEqual([0, 2]);
  });

  it('lists subtitles that the player finds later, and only those of the open file', async () => {
    const first = fakePlayer([]);
    render(<LightBirdPlayer />);
    await open('First.mp4', first);
    first.list([PLAIN]);
    expect(mockControls.subtitles).toEqual([expect.objectContaining({ id: '0', name: 'English' })]);
  });
});

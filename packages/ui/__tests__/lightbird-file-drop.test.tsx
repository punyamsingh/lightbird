import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createVideoPlayer } from '@lightbird/core';
import LightBirdPlayer from '../src/lightbird-player';

let mockCompact = false;
let mockPanel: any;
const mockToast = jest.fn();
const mockPlayer = {
  initialize: jest.fn(),
  getSubtitles: jest.fn(() => []),
  getAudioTracks: jest.fn(() => []),
  switchSubtitle: jest.fn(),
  switchAudioTrack: jest.fn(),
  destroy: jest.fn(),
  cancel: jest.fn(),
};

jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => mockCompact }));
jest.mock('../src/hooks/use-toast', () => ({ useToast: () => ({ toast: mockToast }) }));
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  createVideoPlayer: jest.fn(() => mockPlayer),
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

const movie = new File(['video'], 'Movie.mp4', { type: 'video/mp4' });
const sequel = new File(['video'], 'Sequel.webm', { type: 'video/webm' });
const subtitles = new File(['1\n00:00:01,000 --> 00:00:02,000\nHello\n'], 'Movie.srt');
const notes = new File(['notes'], 'notes.txt', { type: 'text/plain' });

const player = () => document.querySelector('.lb-player')!;
const overlay = () => document.querySelector('.lb-drop-overlay');
const announcer = () => screen.getByTestId('lb-announcer');
const dragOf = (...files: File[]) => ({ dataTransfer: { types: ['Files'], files } });
const textDrag = { dataTransfer: { types: ['text/plain', 'text/html'], files: [] } };

async function drop(...files: File[]) {
  let accepted = false;
  await act(async () => {
    // fireEvent returns false when the handler called preventDefault().
    accepted = !fireEvent.drop(player(), dragOf(...files));
  });
  return accepted;
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  mockCompact = false;
  mockPlayer.initialize.mockResolvedValue({});
});

describe('LightBirdPlayer drop overlay', () => {
  it('shows a non-interactive overlay while files are dragged over the player', () => {
    render(<LightBirdPlayer />);
    expect(overlay()).not.toBeInTheDocument();

    fireEvent.dragEnter(player(), dragOf(movie));
    expect(overlay()).toHaveTextContent('Drop to play');
    expect(overlay()).toHaveAttribute('aria-hidden', 'true');
    expect(overlay()).toHaveClass('pointer-events-none');

    fireEvent.dragLeave(player(), dragOf(movie));
    expect(overlay()).not.toBeInTheDocument();
  });

  it('stays up while the drag crosses the elements inside the player', () => {
    render(<LightBirdPlayer />);
    const button = screen.getByRole('button', { name: 'Open video' });
    fireEvent.dragEnter(player(), dragOf(movie));
    fireEvent.dragEnter(button, dragOf(movie));
    fireEvent.dragLeave(player(), dragOf(movie));
    expect(overlay()).toBeInTheDocument();
    fireEvent.dragLeave(button, dragOf(movie));
    expect(overlay()).not.toBeInTheDocument();
  });

  it('says the files will be added when a video is already loaded', () => {
    render(<LightBirdPlayer />);
    act(() => mockPanel.onAddStream('https://example.com/live.webm', 'Live'));
    fireEvent.dragEnter(player(), dragOf(movie));
    expect(overlay()).toHaveTextContent('Drop to add');
  });

  it('goes away when the files are dropped', async () => {
    render(<LightBirdPlayer />);
    fireEvent.dragEnter(player(), dragOf(movie));
    expect(await drop(movie)).toBe(true);
    expect(overlay()).not.toBeInTheDocument();
  });

  it('ignores a drag that carries no files', async () => {
    render(<LightBirdPlayer />);
    expect(fireEvent.dragEnter(player(), textDrag)).toBe(true);
    expect(fireEvent.dragOver(player(), textDrag)).toBe(true);
    expect(overlay()).not.toBeInTheDocument();
    let cancelled = false;
    await act(async () => { cancelled = !fireEvent.drop(player(), textDrag); });
    expect(cancelled).toBe(false);
    expect(mockToast).not.toHaveBeenCalled();
    expect(mockPanel.playlist).toHaveLength(0);
  });
});

describe('LightBirdPlayer dropped files', () => {
  it('adds dropped videos to the playlist and starts the first one', async () => {
    render(<LightBirdPlayer />);
    await drop(movie, sequel);
    await waitFor(() => expect(mockPanel.currentVideoIndex).toBe(0));
    expect(mockPanel.playlist.map((item: { name: string }) => item.name)).toEqual(['Movie.mp4', 'Sequel.webm']);
    expect(createVideoPlayer).toHaveBeenCalledTimes(1);
    expect(createVideoPlayer).toHaveBeenCalledWith(movie, [], expect.any(Function));
    expect(announcer()).toHaveTextContent('Added 2 videos');
  });

  it('pairs subtitles dropped together with a video', async () => {
    render(<LightBirdPlayer />);
    await drop(movie, subtitles);
    await waitFor(() => expect(createVideoPlayer).toHaveBeenCalledWith(movie, [subtitles], expect.any(Function)));
    expect(mockPanel.playlist).toHaveLength(1);
    expect(announcer()).toHaveTextContent('Added 1 video');
  });

  it('appends to the playlist without interrupting the current video', async () => {
    render(<LightBirdPlayer />);
    await drop(movie);
    await waitFor(() => expect(mockPanel.currentVideoIndex).toBe(0));
    await drop(sequel);
    await waitFor(() => expect(mockPanel.playlist).toHaveLength(2));
    expect(mockPanel.currentVideoIndex).toBe(0);
    expect(createVideoPlayer).toHaveBeenCalledTimes(1);
  });

  it('skips an unsupported video and announces only what was added', async () => {
    render(<LightBirdPlayer />);
    await drop(new File(['video'], 'clip.xyz', { type: 'video/x-unknown' }), movie);
    await waitFor(() => expect(mockPanel.playlist).toHaveLength(1));
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Cannot load file', variant: 'destructive' }));
    expect(announcer()).toHaveTextContent('Added 1 video');
  });

  it('adds subtitles dropped on a loaded video file', async () => {
    render(<LightBirdPlayer />);
    await drop(movie);
    await waitFor(() => expect(mockPlayer.getAudioTracks).toHaveBeenCalled());
    await drop(subtitles);
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith({ title: 'Added 1 subtitle file(s).' }));
    expect(mockPanel.playlist).toHaveLength(1);
    expect(createVideoPlayer).toHaveBeenCalledTimes(1);
  });

  it('rejects subtitles dropped while no video is loaded', async () => {
    render(<LightBirdPlayer />);
    expect(await drop(subtitles)).toBe(true);
    expect(mockToast).toHaveBeenCalledTimes(1);
    expect(mockToast).toHaveBeenCalledWith({
      title: 'Cannot add subtitles',
      description: 'Open a video file first, then drop its subtitles.',
      variant: 'destructive',
    });
    expect(mockPanel.playlist).toHaveLength(0);
  });

  it('rejects subtitles dropped on a stream, which cannot take them', async () => {
    render(<LightBirdPlayer />);
    act(() => mockPanel.onAddStream('https://example.com/live.webm', 'Live'));
    await drop(subtitles);
    expect(mockToast).toHaveBeenCalledWith({
      title: 'Cannot add subtitles',
      description: 'Subtitles can be added to a video file once it has loaded.',
      variant: 'destructive',
    });
  });

  it('rejects files that are neither video nor subtitles', async () => {
    render(<LightBirdPlayer />);
    expect(await drop(notes)).toBe(true);
    expect(mockToast).toHaveBeenCalledWith({
      title: 'Cannot open these files',
      description: 'Drop video or subtitle files.',
      variant: 'destructive',
    });
    expect(announcer()).toHaveTextContent('');
    expect(mockPanel.playlist).toHaveLength(0);
  });

  it('closes the compact playlist sheet when a video is dropped', async () => {
    mockCompact = true;
    render(<LightBirdPlayer />);
    fireEvent.click(screen.getByRole('button', { name: 'Playlist (0)' }));
    expect(mockPanel.isOpen).toBe(true);
    await drop(movie);
    expect(mockPanel.isOpen).toBe(false);
  });

  it('does not announce files chosen in the file picker', async () => {
    render(<LightBirdPlayer />);
    const input = document.querySelector('input[aria-label="Open video files"]')!;
    await act(async () => { fireEvent.change(input, { target: { files: [movie] } }); });
    await waitFor(() => expect(mockPanel.currentVideoIndex).toBe(0));
    expect(announcer()).toHaveTextContent('');
  });
});

describe('LightBirdPlayer focus after a drop', () => {
  function HostPage() {
    return (
      <>
        <a href="/docs">Docs</a>
        <LightBirdPlayer />
      </>
    );
  }
  const link = () => screen.getByRole('link', { name: 'Docs' });
  /** Focus as a mouse click leaves it: on the link, with no keyboard involved. */
  function clickLink() {
    fireEvent.mouseDown(link());
    link().focus();
    expect(link()).toHaveFocus();
  }
  function pressSpace() {
    const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    act(() => { (document.activeElement ?? document.body).dispatchEvent(event); });
    return event;
  }

  beforeEach(() => {
    jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('lets go of focus held by a control outside the player, so Space plays the dropped video', async () => {
    render(<HostPage />);
    clickLink();

    await drop(movie);
    await waitFor(() => expect(mockPanel.currentVideoIndex).toBe(0));

    expect(document.body).toHaveFocus();
    expect(pressSpace().defaultPrevented).toBe(true);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
  });

  it('lets go of it when subtitles are dropped on a loaded video', async () => {
    render(<HostPage />);
    await drop(movie);
    await waitFor(() => expect(mockPlayer.getAudioTracks).toHaveBeenCalled());
    clickLink();

    await drop(subtitles);

    expect(document.body).toHaveFocus();
  });

  it('leaves focus inside the player where it is', async () => {
    render(<HostPage />);
    screen.getByRole('button', { name: 'Playlist (0)' }).focus();

    await drop(movie);
    await waitFor(() => expect(mockPanel.currentVideoIndex).toBe(0));

    expect(screen.getByRole('button', { name: 'Playlist (1)' })).toHaveFocus();
  });

  it('leaves focus on the outside control when the drop is refused', async () => {
    render(<HostPage />);
    clickLink();

    await drop(notes);
    expect(link()).toHaveFocus();

    await drop(subtitles);
    expect(link()).toHaveFocus();
    expect(pressSpace().defaultPrevented).toBe(false);
  });
});

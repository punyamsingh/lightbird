import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createVideoPlayer, downloadDataUrl, PlaybackError, prepareVideoPlayer, type PlaybackErrorDetail } from '@lightbird/core';
import { PlaybackDiagnostics } from '@lightbird/core/diagnostics';
import LightBirdPlayer from '../src/lightbird-player';
import { VideoInfoPanel } from '../src/video-info-panel';

let mockPanel: any;
let mockControls: any;

jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => false }));
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  createVideoPlayer: jest.fn((...args: unknown[]) => jest.requireActual('../test-utils/plain-url-player').plainUrlPlayer(...args)),
  prepareVideoPlayer: jest.fn(),
  downloadDataUrl: jest.fn(),
}));
jest.mock('@lightbird/core/react', () => ({
  ...jest.requireActual('@lightbird/core/react'),
  usePlaylist: () => jest.requireActual('../test-utils/playlist').usePlaylistWithInstantFiles(),
}));
jest.mock('../src/playlist-panel', () => ({
  __esModule: true,
  default: (props: any) => { mockPanel = props; return null; },
}));
jest.mock('../src/player-controls', () => ({
  __esModule: true,
  default: (props: any) => { mockControls = props; return null; },
}));

function fakePlayer(extra = {}) {
  return {
    initialize: jest.fn().mockResolvedValue(undefined),
    destroy: jest.fn(),
    getSubtitles: () => [],
    getAudioTracks: () => [],
    switchSubtitle: jest.fn(),
    ...extra,
  };
}

async function open(name: string, player = fakePlayer()) {
  jest.mocked(createVideoPlayer).mockReturnValueOnce(player as any);
  const input = document.querySelector('input[aria-label="Open video files"]')!;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['video'], name)] } });
  });
}

const openStream = (url: string) => act(async () => { mockPanel.onAddStream(url, 'Stream'); });

/** Each session as what it was and how it ended, or `open`. */
const summary = (diagnostics: PlaybackDiagnostics) => diagnostics.export().sessions.map(({ backend, network, events }) => {
  const last = events.at(-1)!;
  return [backend, network ? 'network' : 'file', last.type === 'session_end' ? last.reason : 'open'].join(' ');
});

let diagnostics: PlaybackDiagnostics;

beforeEach(() => {
  localStorage.clear();
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  diagnostics = new PlaybackDiagnostics();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.mocked(downloadDataUrl).mockClear();
});

describe('LightBirdPlayer diagnostics', () => {
  it('starts a session for each video before its player is initialized', async () => {
    const started = jest.fn(async () => { expect(summary(diagnostics).at(-1)).toBe('mkv file open'); });
    const { unmount } = render(<LightBirdPlayer diagnostics={diagnostics} />);
    await open('First.mkv', fakePlayer({ initialize: started }));
    expect(started).toHaveBeenCalled();
    await openStream('https://example.com/second.webm');
    await act(async () => { mockPanel.onSelectVideo(1); });
    expect(summary(diagnostics)).toEqual(['mkv file replaced', 'native network open']);
    unmount();
    expect(summary(diagnostics)).toEqual(['mkv file replaced', 'native network closed']);
  });

  it('ends the session as failed with the error of a file that cannot be opened', async () => {
    render(<LightBirdPlayer diagnostics={diagnostics} />);
    await open('Broken.mkv', fakePlayer({
      initialize: jest.fn().mockRejectedValue(new PlaybackError('video_codec', 'decode', 'mkv')),
    }));
    expect(summary(diagnostics)).toEqual(['mkv file failed']);
    expect(diagnostics.getSession()!.events.filter(({ type }) => type === 'error')).toMatchObject([
      { code: 'video_codec', stage: 'decode', backend: 'mkv' },
    ]);
  });

  it('records the failure of a stream once', async () => {
    let listeners: Array<(error: PlaybackErrorDetail) => void> = [];
    jest.mocked(createVideoPlayer).mockReturnValueOnce(fakePlayer({
      onPlaybackError: (callback: (typeof listeners)[number]) => { listeners.push(callback); return () => {}; },
      destroy: jest.fn(() => { listeners = []; }),
    }) as any);
    render(<LightBirdPlayer diagnostics={diagnostics} />);
    await openStream('https://example.com/live.m3u8?token=private');
    const { detail } = new PlaybackError('authorization', 'manifest', 'hls', 403);
    await act(async () => { listeners.forEach((listener) => listener(detail)); });
    expect(summary(diagnostics)).toEqual(['hls network failed']);
    expect(diagnostics.getSession()!.events.filter(({ type }) => type === 'error')).toHaveLength(1);
    expect(JSON.stringify(diagnostics.export())).not.toContain('private');
  });

  it('records an MKV link that cannot be downloaded', async () => {
    jest.mocked(prepareVideoPlayer).mockRejectedValueOnce(new PlaybackError('unavailable', 'source', 'mkv', 503));
    render(<LightBirdPlayer diagnostics={diagnostics} />);
    await openStream('https://example.com/movie.mkv');
    expect(summary(diagnostics)).toEqual(['mkv network failed']);
    expect(diagnostics.getSession()!.events.filter(({ type }) => type === 'error')).toMatchObject([
      { code: 'unavailable', stage: 'source', backend: 'mkv', httpStatus: 503 },
    ]);
  });

  it('shows the numbers under "Video information", also for a video that failed', async () => {
    render(<LightBirdPlayer diagnostics={diagnostics} />);
    await open('Broken.mkv', fakePlayer({
      initialize: jest.fn().mockRejectedValue(new PlaybackError('video_codec', 'decode', 'mkv')),
    }));
    act(() => mockControls.onShowInfo());
    expect(screen.getByRole('region', { name: 'Playback statistics' })).toBeInTheDocument();
  });

  it('works without diagnostics', async () => {
    render(<LightBirdPlayer />);
    await open('Film.mkv');
    act(() => mockControls.onShowInfo());
    expect(screen.queryByRole('region', { name: 'Playback statistics' })).not.toBeInTheDocument();
  });
});

describe('VideoInfoPanel statistics', () => {
  const row = (label: string) => screen.getByText(label).closest('tr')!.lastElementChild!.textContent;

  it('keeps the numbers up to date and explains those that are missing', () => {
    jest.useFakeTimers();
    const video = document.createElement('video');
    diagnostics.start(video);
    render(<VideoInfoPanel metadata={null} diagnostics={diagnostics} onClose={() => {}} />);
    expect(row('Stalls')).toBe('None');
    expect(row('First Frame')).toBe('Not supported by this browser');
    expect(row('Typical Seek')).toBe('Not measured yet');

    Object.defineProperty(video, 'paused', { value: false });
    for (const type of ['loadstart', 'playing', 'waiting']) video.dispatchEvent(new Event(type));
    act(() => { jest.advanceTimersByTime(250); });
    video.dispatchEvent(new Event('playing'));
    act(() => { jest.advanceTimersByTime(1000); });
    expect(row('Stalls')).toBe('1 · 250 ms');
    expect(row('Engine')).toBe('Browser');
  });

  it('saves the recording as a JSON file', async () => {
    let saved: Blob | undefined;
    const revoke = jest.fn();
    Object.assign(URL, { createObjectURL: (blob: Blob) => { saved = blob; return 'blob:report'; }, revokeObjectURL: revoke });
    diagnostics.start(document.createElement('video'));
    render(<VideoInfoPanel metadata={null} diagnostics={diagnostics} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save diagnostics' }));
    expect(downloadDataUrl).toHaveBeenCalledWith('blob:report', 'lightbird-diagnostics.json');
    const text = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(saved!);
    });
    expect(JSON.parse(text as string)).toMatchObject({
      schema: 'lightbird.playback-diagnostics', instanceId: diagnostics.instanceId, sessions: [{ backend: 'native' }],
    });
    await new Promise((resolve) => setTimeout(resolve));
    expect(revoke).toHaveBeenCalledWith('blob:report');
  });
});

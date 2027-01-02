import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createVideoPlayer, hasAcceptedDisclaimer, PlaybackError, playbackRequestError, prepareVideoPlayer, type PlaybackErrorDetail } from '@lightbird/core';
import LightBirdPlayer from '../src/lightbird-player';
import { loadingText, showPicture } from '../test-utils/load-state';
import { plainUrlPlayer } from '../test-utils/plain-url-player';

let mockPanel: any;
let mockControls: any;
const mockAddMagnet = jest.fn();

jest.mock('../src/hooks/use-compact-layout', () => ({ useCompactLayout: () => false }));
jest.mock('@openfeature/react-sdk', () => ({ useBooleanFlagValue: () => true }));
jest.mock('@lightbird/core', () => ({
  ...jest.requireActual('@lightbird/core'),
  createVideoPlayer: jest.fn(),
  prepareVideoPlayer: jest.fn(),
  hasAcceptedDisclaimer: jest.fn(),
}));
jest.mock('@lightbird/core/react', () => ({
  ...jest.requireActual('@lightbird/core/react'),
  usePlaylist: () => jest.requireActual('../test-utils/playlist').usePlaylistWithInstantFiles(),
  useMagnet: () => ({ addMagnet: mockAddMagnet, createPlayer: () => null, getSource: () => undefined, saveFile: jest.fn(), torrentStatus: { status: 'idle', progress: 0 } }),
}));
jest.mock('../src/playlist-panel', () => ({
  __esModule: true,
  default: (props: any) => { mockPanel = props; return null; },
}));
jest.mock('../src/player-controls', () => ({
  __esModule: true,
  default: (props: any) => { mockControls = props; return null; },
}));

const HLS = 'https://example.com/live/master.m3u8';
const EXTENSIONLESS = 'https://example.com/live/channel';
const originalFetch = global.fetch;
const WEBM = 'https://example.com/clip.webm';
const MKV = 'https://example.com/movie.mkv';

/** Stands in for the hls.js player: it attaches itself and never touches the element's src. */
function hlsPlayer() {
  return {
    initialize: jest.fn().mockResolvedValue(undefined),
    getAudioTracks: jest.fn(() => [{ id: 'en', name: 'English', lang: 'en' }]),
    getSubtitles: jest.fn(() => []),
    getMetadata: jest.fn(() => ({})),
    onMetadataChange: jest.fn(),
    switchSubtitle: jest.fn(),
    switchAudioTrack: jest.fn(),
    destroy: jest.fn(),
  };
}

const video = () => document.querySelector('video')!;
const closeVideo = () => fireEvent.click(screen.getByRole('button', { name: 'Close video' }));

let player: ReturnType<typeof hlsPlayer>;

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  player = hlsPlayer();
  jest.mocked(createVideoPlayer).mockImplementation((...args) => plainUrlPlayer(...args) ?? player as any);
  jest.mocked(hasAcceptedDisclaimer).mockReturnValue(true);
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});
afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

describe('LightBirdPlayer stream added while nothing is open', () => {
  it('plays an HLS URL through the HLS player, not through the src of the element', async () => {
    render(<LightBirdPlayer />);

    await act(async () => { mockPanel.onAddStream(HLS, 'Live'); });

    expect(createVideoPlayer).toHaveBeenCalledTimes(1);
    expect(createVideoPlayer).toHaveBeenCalledWith(HLS);
    expect(player.initialize).toHaveBeenCalledWith(video());
    expect(video()).not.toHaveAttribute('src');
    expect(mockPanel.currentVideoIndex).toBe(0);
    expect(screen.getByText('Live')).toBeInTheDocument();
    // The stream's own audio tracks reach the controls once it has attached.
    expect(mockControls.audioTracks).toEqual([{ id: 'en', name: 'English', lang: 'en' }]);
    expect(player.onMetadataChange).toHaveBeenCalledTimes(1);
  });

  it('plays a DASH URL through its player, and leaves the errors of the element to it', async () => {
    const url = 'https://example.com/film.mpd';
    const onPlaybackError = jest.fn<() => void, [(error: PlaybackErrorDetail) => void]>(() => () => {});
    Object.assign(player, { onPlaybackError });
    render(<LightBirdPlayer />);
    await act(async () => { mockPanel.onAddStream(url, 'Film'); });
    expect(createVideoPlayer).toHaveBeenCalledWith(url);
    expect(player.initialize).toHaveBeenCalledWith(video());
    expect(video()).not.toHaveAttribute('src');
    expect(mockControls.audioTracks).toEqual([{ id: 'en', name: 'English', lang: 'en' }]);

    Object.defineProperty(video(), 'error', { configurable: true, value: { code: 4 } });
    act(() => { fireEvent.error(video()); });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    act(() => onPlaybackError.mock.calls[0][0](playbackRequestError('manifest', 'dash', 404).detail));
    expect(screen.getByRole('alert')).toHaveTextContent('Media is unavailable');
  });

  it('routes an extensionless manifest through HLS discovery', async () => {
    const read = jest.fn()
      .mockResolvedValueOnce({ value: new TextEncoder().encode('#EXTM3U\n'), done: false })
      .mockResolvedValueOnce({ done: true });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, url: EXTENSIONLESS, headers: { get: () => 'text/plain' },
      body: { getReader: () => ({ read, cancel: jest.fn().mockResolvedValue(undefined), releaseLock: jest.fn() }) },
    });
    render(<LightBirdPlayer />);
    await act(async () => { mockPanel.onAddStream(EXTENSIONLESS, 'Live'); });
    expect(createVideoPlayer).toHaveBeenCalledWith(EXTENSIONLESS, [], undefined, { type: 'hls' });
    expect(player.initialize).toHaveBeenCalledWith(video());
  });

  it('explains that Smooth Streaming does not play, and where to go instead', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('CORS'));
    render(<LightBirdPlayer />);
    await act(async () => { mockPanel.onAddStream('https://example.com/film.ism/Manifest', 'Film'); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Smooth Streaming is not supported. Use the HLS or DASH address');
    expect(createVideoPlayer).not.toHaveBeenCalled();
    expect(video()).not.toHaveAttribute('src');
  });

  it('aborts discovery when the user closes the stream', async () => {
    let signal: AbortSignal | undefined;
    global.fetch = jest.fn().mockImplementation((_url, init: RequestInit) => {
      signal = init.signal as AbortSignal;
      return new Promise((_resolve, reject) => {
        signal!.addEventListener('abort', () => reject(signal!.reason), { once: true });
      });
    });
    render(<LightBirdPlayer />);
    act(() => mockPanel.onAddStream(EXTENSIONLESS, 'Live'));
    await act(async () => { closeVideo(); });
    expect(signal?.aborted).toBe(true);
    expect(createVideoPlayer).not.toHaveBeenCalled();
  });

  it('follows the audio track the engine selects when a manifest update replaces the list', async () => {
    const engine = player as typeof player & { getActiveAudioTrackId: jest.Mock };
    engine.getActiveAudioTrackId = jest.fn(() => '2');
    const track = (id: string) => ({ id, name: `Track ${id}`, lang: 'en' });
    player.getAudioTracks.mockReturnValue(['0', '1', '2'].map(track));
    render(<LightBirdPlayer />);
    await act(async () => { mockPanel.onAddStream(HLS, 'Live'); });
    expect(mockControls.activeAudioTrack).toBe('2');
    const update = player.onMetadataChange.mock.calls[0][0];

    // The old track is gone and the engine moved to the second one, not the first.
    player.getAudioTracks.mockReturnValue(['0', '1'].map(track));
    engine.getActiveAudioTrackId.mockReturnValue('1');
    act(() => update());
    expect(mockControls.activeAudioTrack).toBe('1');

    // The engine reports nothing while it changes groups: keep the selection.
    engine.getActiveAudioTrackId.mockReturnValue(null);
    act(() => update());
    expect(mockControls.activeAudioTrack).toBe('1');
  });

  it('shows an added subtitle file over the stream, without forced subtitles, until it is off or removed', async () => {
    const forced = { id: 'hls:signs', name: 'Signs', lang: 'en', type: 'embedded', forced: true };
    const engine = Object.assign(player, { getActiveSubtitleTrackId: jest.fn(() => '-1') });
    engine.getSubtitles.mockReturnValue([forced] as any);
    const textTrack = Object.assign(new EventTarget(), { mode: 'disabled' });
    jest.spyOn(HTMLTrackElement.prototype, 'track', 'get').mockReturnValue(textTrack as any);
    // hls.js turns off every caption track but its own.
    engine.switchSubtitle.mockImplementation(async () => { textTrack.mode = 'disabled'; });
    render(<LightBirdPlayer />);
    await act(async () => { mockPanel.onAddStream(HLS, 'Live'); });
    const input = document.querySelector<HTMLInputElement>('input[accept=".vtt,.srt,.ass,.ssa"]')!;
    const file = new File([], 'added.vtt');
    file.arrayBuffer = async () => new TextEncoder().encode('WEBVTT').buffer as ArrayBuffer;
    await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
    const added = mockControls.subtitles.find((track: any) => track.type === 'external');

    await act(async () => { await mockControls.onSubtitleChange(added.id); });
    expect(engine.switchSubtitle).toHaveBeenLastCalledWith('-1', { forced: false });
    expect(textTrack.mode).toBe('hidden');
    expect(mockControls.activeSubtitle).toBe(added.id);

    await act(async () => { await mockControls.onSubtitleChange(forced.id); });
    expect(engine.switchSubtitle).toHaveBeenLastCalledWith(forced.id, { forced: true });
    expect(textTrack.mode).toBe('disabled');

    await act(async () => { await mockControls.onSubtitleChange(added.id); });
    await act(async () => { mockControls.onSubtitleRemove(added.id); });
    expect(engine.switchSubtitle).toHaveBeenLastCalledWith('-1', { forced: true });
  });

  it('covers the download of an MKV with the loading screen, then starts its engine', async () => {
    let finish!: (engine: any) => void;
    jest.mocked(prepareVideoPlayer).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    render(<LightBirdPlayer loadingDelay={0} />);
    await act(async () => { mockPanel.onAddStream(MKV, 'Movie'); });
    expect(prepareVideoPlayer).toHaveBeenCalledWith(MKV, { type: 'mkv', signal: expect.any(AbortSignal) });
    expect(loadingText()).toBeInTheDocument();

    await act(async () => { finish(player); });
    expect(player.initialize).toHaveBeenCalledWith(video());
    showPicture();
    expect(loadingText()).not.toBeInTheDocument();
    expect(mockControls.audioTracks).toEqual([{ id: 'en', name: 'English', lang: 'en' }]);
  });

  it('gives an MKV that cannot be read across origins to the video element', async () => {
    jest.mocked(prepareVideoPlayer).mockRejectedValue(playbackRequestError('source', 'mkv'));
    render(<LightBirdPlayer />);
    await act(async () => { mockPanel.onAddStream(MKV, 'Movie'); });
    expect(video()).toHaveAttribute('src', MKV);
    expect(loadingText()).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('downloads an MKV again when the viewer retries after a server error', async () => {
    jest.mocked(prepareVideoPlayer).mockRejectedValue(playbackRequestError('source', 'mkv', 503));
    render(<LightBirdPlayer />);
    await act(async () => { mockPanel.onAddStream(MKV, 'Movie'); });
    expect(screen.getByRole('alert')).toHaveTextContent('HTTP 503');
    expect(video()).not.toHaveAttribute('src');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /try again|retry/i })); });
    expect(prepareVideoPlayer).toHaveBeenCalledTimes(2);
  });

  it('cancels the download of an MKV when the viewer closes it', async () => {
    jest.mocked(prepareVideoPlayer).mockReturnValue(new Promise(() => {}));
    render(<LightBirdPlayer />);
    await act(async () => { mockPanel.onAddStream(MKV, 'Movie'); });
    await act(async () => { closeVideo(); });
    expect(jest.mocked(prepareVideoPlayer).mock.calls[0][1]!.signal!.aborted).toBe(true);
    expect(loadingText()).not.toBeInTheDocument();
  });

  it('gives known progressive URLs straight to the video element', () => {
    global.fetch = jest.fn();
    render(<LightBirdPlayer />);
    act(() => mockPanel.onAddStream(WEBM, 'Clip'));
    expect(video()).toHaveAttribute('src', WEBM);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(createVideoPlayer).toHaveBeenCalledWith(WEBM, [], undefined, { type: 'native' });
    expect(mockPanel.currentVideoIndex).toBe(0);
  });

  it('detaches an HLS stream that is closed before its player has attached', async () => {
    let attach!: () => void;
    player.initialize.mockReturnValue(new Promise<void>((resolve) => { attach = resolve; }));
    render(<LightBirdPlayer />);
    act(() => mockPanel.onAddStream(HLS, 'Live'));

    closeVideo();
    await act(async () => { attach(); });

    expect(player.destroy).toHaveBeenCalled();
    expect(player.onMetadataChange).not.toHaveBeenCalled();
    expect(mockControls.audioTracks).toEqual([]);
    expect(screen.getByText('No video loaded')).toBeInTheDocument();
  });

  it('starts the first stream of an imported playlist through the HLS player', async () => {
    render(<LightBirdPlayer />);

    await act(async () => {
      mockPanel.onImportM3U([
        { name: 'Channel one', url: HLS, type: 'stream' },
        { name: 'Channel two', url: 'https://example.com/two.m3u8', type: 'stream' },
      ]);
    });

    expect(mockPanel.playlist).toHaveLength(2);
    expect(mockPanel.currentVideoIndex).toBe(0);
    expect(createVideoPlayer).toHaveBeenCalledTimes(1);
    expect(createVideoPlayer).toHaveBeenCalledWith(HLS);
    expect(video()).not.toHaveAttribute('src');
  });

  it('opens the imported stream, not an item that was in the playlist before', () => {
    render(<LightBirdPlayer />);
    act(() => mockPanel.onAddStream(WEBM, 'Earlier clip'));
    closeVideo();
    expect(mockPanel.currentVideoIndex).toBeNull();

    act(() => mockPanel.onImportM3U([{ name: 'Channel one', url: 'https://example.com/one.webm', type: 'stream' }]));

    expect(mockPanel.currentVideoIndex).toBe(1);
    expect(screen.getByText('Channel one')).toBeInTheDocument();
    expect(video()).toHaveAttribute('src', 'https://example.com/one.webm');
  });

  it('starts the first file of a magnet link in the video element', async () => {
    mockAddMagnet.mockResolvedValue([
      { id: 'torrent-1', name: 'Film', url: 'blob:torrent-1', type: 'stream', source: 'torrent' },
      { id: 'torrent-2', name: 'Extras', url: 'blob:torrent-2', type: 'stream', source: 'torrent' },
    ]);
    render(<LightBirdPlayer />);

    await act(async () => { expect(await mockPanel.onAddMagnet('magnet:?xt=urn:btih:example')).toBe(true); });

    expect(mockPanel.playlist).toHaveLength(2);
    expect(mockPanel.currentVideoIndex).toBe(0);
    expect(video()).toHaveAttribute('src', 'blob:torrent-1');
    expect(player.initialize).not.toHaveBeenCalled();
  });
});

describe('LightBirdPlayer with a request policy', () => {
  const requests = (token: string) => ({
    rules: [{ origins: ['https://example.com'], headers: { Authorization: token } }],
  });
  const passed = () => jest.mocked(createVideoPlayer).mock.calls[0][3]!.requests!;

  it('gives every kind of stream the policy, and the latest token to one that is playing', async () => {
    const { rerender } = render(<LightBirdPlayer requests={requests('first')} />);
    await act(async () => { mockPanel.onAddStream(HLS, 'Live'); });
    expect(createVideoPlayer).toHaveBeenCalledWith(HLS, [], undefined, { type: 'hls', requests: expect.anything() });
    expect(passed().rules[0].headers).toEqual({ Authorization: 'first' });

    rerender(<LightBirdPlayer requests={requests('second')} />);
    expect(passed().rules[0].headers).toEqual({ Authorization: 'second' });
    expect(createVideoPlayer).toHaveBeenCalledTimes(1);
    expect(player.destroy).not.toHaveBeenCalled();
  });

  it('downloads an MKV with the policy', async () => {
    jest.mocked(prepareVideoPlayer).mockResolvedValue(player as any);
    render(<LightBirdPlayer requests={requests('first')} />);
    await act(async () => { mockPanel.onAddStream(MKV, 'Movie'); });
    expect(jest.mocked(prepareVideoPlayer).mock.calls[0][1]!.requests!.rules[0].headers).toEqual({ Authorization: 'first' });
  });

  it('says why a progressive URL cannot be opened with headers', async () => {
    player.initialize.mockRejectedValue(new PlaybackError('headers_unsupported', 'source', 'native'));
    render(<LightBirdPlayer requests={requests('first')} />);
    await act(async () => { mockPanel.onAddStream(WEBM, 'Clip'); });
    expect(createVideoPlayer).toHaveBeenCalledWith(WEBM, [], undefined, { type: 'native', requests: expect.anything() });
    expect(screen.getByRole('alert')).toHaveTextContent('cannot send custom headers');
    expect(player.destroy).toHaveBeenCalled();
  });

  it('ends the video that was opened without a policy before it reads the policy', async () => {
    player.initialize.mockReturnValue(new Promise(() => {}));
    const { rerender } = render(<LightBirdPlayer />);
    act(() => mockPanel.onAddStream(WEBM, 'Clip'));
    act(() => mockPanel.onAddStream('https://example.com/next.webm', 'Next'));
    expect(video()).toHaveAttribute('src', WEBM);

    rerender(<LightBirdPlayer requests={requests('first')} />);
    await act(async () => { mockPanel.onSelectVideo(1); });
    expect(player.initialize).toHaveBeenCalledTimes(1);
    expect(video()).not.toHaveAttribute('src');
  });

  it('does not hide a blocked MKV behind native playback', async () => {
    jest.mocked(prepareVideoPlayer).mockRejectedValue(new PlaybackError('cors', 'source', 'mkv'));
    render(<LightBirdPlayer requests={requests('first')} />);
    await act(async () => { mockPanel.onAddStream(MKV, 'Movie'); });
    expect(screen.getByRole('alert')).toHaveTextContent('CORS settings');
    expect(video()).not.toHaveAttribute('src');
  });
});

describe('LightBirdPlayer with addresses that expire', () => {
  const expired = playbackRequestError('source', 'hls', 403).detail;
  const given = (call = 0) => jest.mocked(createVideoPlayer).mock.calls[call][3]!;

  it('asks the latest hook, with the ID that the host knows the item by', async () => {
    const onCurrentItemChange = jest.fn();
    const first = jest.fn();
    const { rerender } = render(<LightBirdPlayer renewSource={first} onCurrentItemChange={onCurrentItemChange} />);
    await act(async () => { mockPanel.onAddStream(HLS, 'Live'); });
    const { id } = onCurrentItemChange.mock.calls.at(-1)[0];
    expect(given()).toEqual({ type: 'hls', requests: undefined, mediaId: id, renewSource: expect.any(Function) });

    const second = jest.fn().mockReturnValue(WEBM);
    rerender(<LightBirdPlayer renewSource={second} onCurrentItemChange={onCurrentItemChange} />);
    const request = { mediaId: id, url: HLS, error: expired, signal: new AbortController().signal };
    expect(given().renewSource!(request)).toBe(WEBM);
    expect(second).toHaveBeenCalledWith(request);
    expect(first).not.toHaveBeenCalled();
    expect(createVideoPlayer).toHaveBeenCalledTimes(1);
  });

  it('gives each item of the playlist its own ID, also an imported one', async () => {
    render(<LightBirdPlayer renewSource={() => null} />);
    await act(async () => {
      mockPanel.onImportM3U([
        { name: 'One', url: HLS, type: 'stream' }, { name: 'Two', url: 'https://example.com/two.m3u8', type: 'stream' },
      ]);
    });
    await act(async () => { mockPanel.onSelectVideo(1); });
    expect([given(0).mediaId, given(1).mediaId]).toEqual(mockPanel.playlist.map(({ id }: { id: string }) => id));
  });

  it('shows the error of a progressive URL once the host has given up, and asks again on retry', async () => {
    const engine = Object.assign(player, { onPlaybackError: jest.fn() });
    render(<LightBirdPlayer renewSource={() => null} />);
    await act(async () => { mockPanel.onAddStream(WEBM, 'Clip'); });
    expect(given()).toMatchObject({ type: 'native' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    act(() => engine.onPlaybackError.mock.calls[0][0]({ ...expired, retryable: true, recoverable: true }));
    expect(screen.getByRole('alert')).toHaveTextContent('403');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /try again|retry/i })); });
    expect(createVideoPlayer).toHaveBeenCalledTimes(2);
    expect(given(1).mediaId).toBe(given(0).mediaId);
  });

  it('does not reload a stalled video while the host is asked', async () => {
    jest.useFakeTimers();
    try {
      render(<LightBirdPlayer renewSource={() => null} />);
      await act(async () => { mockPanel.onAddStream(WEBM, 'Clip'); });
      const state = { error: null as object | null };
      Object.defineProperties(video(), { paused: { get: () => false }, error: { get: () => state.error } });
      const loads = jest.mocked(HTMLMediaElement.prototype.load);
      loads.mockClear();
      state.error = { code: 4 };
      await act(async () => { jest.advanceTimersByTime(60_000); });
      expect(loads).not.toHaveBeenCalled();
      state.error = null;
      await act(async () => { jest.advanceTimersByTime(60_000); });
      expect(loads).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('LightBirdPlayer stream added while a video is open', () => {
  it('joins the playlist without starting', () => {
    render(<LightBirdPlayer />);
    act(() => mockPanel.onAddStream(WEBM, 'Clip'));

    act(() => mockPanel.onAddStream(HLS, 'Live'));
    act(() => mockPanel.onImportM3U([{ name: 'Channel one', url: 'https://example.com/one.m3u8', type: 'stream' }]));

    expect(mockPanel.playlist).toHaveLength(3);
    expect(mockPanel.currentVideoIndex).toBe(0);
    expect(video()).toHaveAttribute('src', WEBM);
    expect(createVideoPlayer).toHaveBeenCalledTimes(1);
  });

  it('plays through the HLS player once it is picked from the playlist', async () => {
    render(<LightBirdPlayer />);
    act(() => mockPanel.onAddStream(WEBM, 'Clip'));
    act(() => mockPanel.onAddStream(HLS, 'Live'));

    await act(async () => { mockPanel.onSelectVideo(1); });

    expect(createVideoPlayer).toHaveBeenCalledWith(HLS);
    expect(player.initialize).toHaveBeenCalledWith(video());
    expect(mockPanel.currentVideoIndex).toBe(1);
  });
});

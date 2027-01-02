import { PlaybackHealth, watchHealth, type HealthOptions, type HealthSample } from '../../src/support/playback-health';

/** One second of smooth playback in which picture and sound are decoded. */
const smooth: HealthSample = {
  elapsed: 1, advanced: 1, playbackRate: 1, waited: false, bufferedAhead: 20, audible: true,
  audioBytes: 5000, videoBytes: 90_000, frames: 24, droppedFrames: 0,
};
const silent = { ...smooth, audioBytes: 0 };
const starved = { ...smooth, advanced: 0.1, waited: true, bufferedAhead: 0.2, frames: 3 };
/** Waiting for the first picture, or for the first one after a seek. */
const starting = { ...starved, advanced: 0, frames: 0 };
const decoderStall = { ...smooth, advanced: 0.3, waited: true, bufferedAhead: 15, frames: 8 };
const dropping = { ...smooth, frames: 24, droppedFrames: 12 };

function play(options: HealthOptions, ...groups: Array<[number, HealthSample]>) {
  const health = new PlaybackHealth(options);
  groups.forEach(([count, sample]) => { for (let i = 0; i < count; i++) health.add(sample); });
  return health.current;
}

describe('PlaybackHealth audio', () => {
  it('confirms audio that the browser said it cannot decode', () => {
    expect(play({ audio: 'unsupported' }, [1, silent])).toBeNull();
    expect(play({ audio: 'unsupported' }, [2, silent])).toBe('audio_unsupported');
  });

  it.each(['supported', 'unknown'] as const)('needs a longer silence when the answer was %s', (audio) => {
    expect(play({ audio }, [9, silent])).toBeNull();
    expect(play({ audio }, [10, silent])).toBe('audio_unsupported');
  });

  it('believes decoded bytes over the answer of the browser', () => {
    expect(play({ audio: 'unsupported' }, [30, smooth])).toBeNull();
    expect(play({ audio: 'unknown' }, [10, silent], [1, smooth])).toBeNull();
  });

  it('relies on a definite answer alone where bytes are not counted', () => {
    const uncounted = { ...smooth, audioBytes: undefined, videoBytes: undefined };
    expect(play({ audio: 'unsupported' }, [2, uncounted])).toBe('audio_unsupported');
    expect(play({ audio: 'unknown' }, [30, uncounted])).toBeNull();
    expect(play({ audio: 'supported' }, [30, uncounted])).toBeNull();
  });

  it('stays quiet for a file without audio, a muted player, and playback that does not move', () => {
    expect(play({}, [30, silent])).toBeNull();
    expect(play({ audio: 'unsupported' }, [30, { ...silent, audible: false }])).toBeNull();
    expect(play({ audio: 'unsupported' }, [30, { ...silent, advanced: 0 }])).toBeNull();
    expect(play({ audio: 'unsupported' }, [30, { ...silent, videoBytes: 0 }])).toBeNull();
  });
});

describe('PlaybackHealth speed', () => {
  it('tells a slow network from a slow decoder', () => {
    expect(play({ network: true }, [3, smooth], [5, starved])).toBe('network_slow');
    expect(play({ network: true }, [3, smooth], [5, decoderStall])).toBe('decoder_slow');
    expect(play({ network: true }, [5, dropping])).toBe('decoder_slow');
  });

  it('recognizes a paced network that keeps stopping', () => {
    const health = new PlaybackHealth({ network: true });
    for (let i = 0; i < 5; i++) {
      health.add(smooth);
      health.add(starved);
    }
    expect(health.current).toBe('network_slow');
  });

  it('never blames the network for a local file', () => {
    expect(play({}, [3, smooth], [20, starved])).toBeNull();
  });

  it('blames LightBird\'s own decoder when a local file runs dry, but not before the network', () => {
    expect(play({ software: true }, [3, smooth], [5, starved])).toBe('decoder_slow');
    expect(play({ software: true }, [3, smooth], [4, starved], [10, smooth])).toBeNull();
    expect(play({ software: true, network: true }, [3, smooth], [5, starved])).toBe('network_slow');
  });

  it('ignores a short stall while playing, and the wait at startup and after a seek', () => {
    expect(play({ network: true }, [3, smooth], [4, starved], [10, smooth])).toBeNull();
    expect(play({ network: true }, [9, starting], [10, smooth])).toBeNull();
    const health = new PlaybackHealth({ network: true });
    for (let i = 0; i < 5; i++) {
      health.add(smooth);
      health.settle();
      health.add(starting);
      health.add(starting);
    }
    expect(health.current).toBeNull();
  });

  it('reports a start that does not get anywhere', () => {
    expect(play({ network: true }, [15, starting])).toBe('network_slow');
  });

  it('does not count frames the display skips while enough of them are shown', () => {
    expect(play({}, [20, { ...smooth, playbackRate: 2, advanced: 2, frames: 120, droppedFrames: 60 }])).toBeNull();
  });

  it('takes a warning back once playback is smooth again', () => {
    expect(play({}, [5, dropping], [4, smooth])).toBe('decoder_slow');
    expect(play({}, [5, dropping], [5, smooth])).toBeNull();
  });

  it('puts missing sound before slow playback', () => {
    expect(play({ audio: 'unsupported' }, [5, { ...dropping, audioBytes: 0 }])).toBe('audio_unsupported');
  });
});

describe('watchHealth', () => {
  let video: HTMLVideoElement;
  let state: Record<string, unknown>;
  let stop: AbortController;
  const onChange = jest.fn();

  /** Plays on for a number of seconds. */
  const advance = (seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      if (!state.paused) state.currentTime = (state.currentTime as number) + 1;
      state.webkitVideoDecodedByteCount = (state.webkitVideoDecodedByteCount as number) + 1000;
      jest.advanceTimersByTime(1000);
    }
  };
  const watch = (options: HealthOptions) => watchHealth(video, options, stop.signal, onChange);

  beforeEach(() => {
    jest.useFakeTimers();
    onChange.mockClear();
    stop = new AbortController();
    video = document.createElement('video');
    state = {
      currentTime: 0, duration: 600, paused: false, ended: false, seeking: false, readyState: 4, muted: false,
      webkitAudioDecodedByteCount: 0, webkitVideoDecodedByteCount: 0,
      buffered: { length: 1, start: () => 0, end: () => 600 },
    };
    for (const name of Object.keys(state)) {
      Object.defineProperty(video, name, { configurable: true, get: () => state[name] });
    }
  });
  afterEach(() => {
    stop.abort();
    jest.useRealTimers();
  });

  it('reports missing sound once, and nothing after it is stopped', () => {
    watch({ audio: 'unsupported' });
    advance(10);
    expect(onChange.mock.calls).toEqual([['audio_unsupported']]);

    stop.abort();
    state.webkitAudioDecodedByteCount = 10;
    advance(5);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('waits while the player is paused or muted, and reports once it can be heard', () => {
    state.paused = true;
    watch({ audio: 'unsupported' });
    advance(20);
    state.paused = false;
    state.muted = true;
    advance(20);
    expect(onChange).not.toHaveBeenCalled();
    state.muted = false;
    advance(3);
    expect(onChange).toHaveBeenCalledWith('audio_unsupported');
  });

  it('starts over when the element loads another source', () => {
    watch({ audio: 'unsupported' });
    advance(4);
    video.dispatchEvent(new Event('emptied'));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('drops a speed warning when the viewer changes the playback rate', () => {
    let frames = 0;
    video.getVideoPlaybackQuality = () => {
      frames += 24;
      return { totalVideoFrames: frames, droppedVideoFrames: frames / 2, corruptedVideoFrames: 0, creationTime: 0 };
    };
    watch({});
    advance(6);
    expect(onChange).toHaveBeenLastCalledWith('decoder_slow');
    video.dispatchEvent(new Event('ratechange'));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('blames what was missing when the wait began, not what has loaded since', () => {
    watch({ network: true });
    advance(3);
    state.buffered = { length: 1, start: () => 0, end: () => (state.currentTime as number) + 0.05 };
    video.dispatchEvent(new Event('waiting'));
    state.readyState = 2;
    jest.advanceTimersByTime(1000);
    state.buffered = { length: 1, start: () => 0, end: () => (state.currentTime as number) + 2 };
    jest.advanceTimersByTime(5000);
    expect(onChange.mock.calls).toEqual([['network_slow']]);
  });

  const nothingLoaded = () => { state.buffered = { length: 0 }; };
  /** Moves to a place that is not loaded, and waits there. */
  const seek = (seconds: number) => {
    state.currentTime = (state.currentTime as number) + 30;
    state.seeking = true;
    video.dispatchEvent(new Event('seeking'));
    nothingLoaded();
    state.readyState = 1;
    video.dispatchEvent(new Event('waiting'));
    jest.advanceTimersByTime(seconds * 1000);
  };

  it('keeps count of a live stream that jumps ahead each time it falls behind', () => {
    watch({ network: true });
    advance(3);
    nothingLoaded();
    video.dispatchEvent(new Event('waiting'));
    state.readyState = 2;
    jest.advanceTimersByTime(2000);
    seek(3);
    seek(3);
    expect(onChange.mock.calls).toEqual([['network_slow']]);
  });

  it('gives a seek its time once the video plays again after a wait', () => {
    watch({ network: true });
    advance(3);
    nothingLoaded();
    video.dispatchEvent(new Event('waiting'));
    state.readyState = 2;
    jest.advanceTimersByTime(4000);
    state.readyState = 4;
    video.dispatchEvent(new Event('playing'));
    // Before the next sample.
    seek(9);
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([[true, 6], [false, 16]])('counts a wait that goes on when it starts, for a video that has played: %s', (started, seconds) => {
    nothingLoaded();
    Object.assign(state, { currentTime: 20, readyState: 2 });
    watch({ network: true, started });
    jest.advanceTimersByTime((seconds - 1) * 1000);
    expect(onChange).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);
    expect(onChange.mock.calls).toEqual([['network_slow']]);
  });

  it('gives the next source of such a video time to start', () => {
    watch({ network: true, started: true });
    advance(3);
    nothingLoaded();
    Object.assign(state, { currentTime: 0, readyState: 1 });
    video.dispatchEvent(new Event('emptied'));
    video.dispatchEvent(new Event('waiting'));
    jest.advanceTimersByTime(10_000);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('gives the wait of a seek time, but not for ever', () => {
    watch({ network: true });
    advance(3);
    seek(9);
    Object.assign(state, { seeking: false, readyState: 4, buffered: { length: 1, start: () => 0, end: () => 600 } });
    advance(3);
    expect(onChange).not.toHaveBeenCalled();
    seek(20);
    expect(onChange.mock.calls).toEqual([['network_slow']]);
  });

  it('blames the decoder for waiting with media buffered', () => {
    watch({ network: true });
    advance(3);
    for (let i = 0; i < 5; i++) {
      video.dispatchEvent(new Event('waiting'));
      jest.advanceTimersByTime(1000);
    }
    expect(onChange.mock.calls).toEqual([['decoder_slow']]);
  });

  it('counts stalls from waiting events against what is buffered', () => {
    watch({ network: true });
    advance(3);
    state.buffered = { length: 1, start: () => 0, end: () => (state.currentTime as number) + 0.2 };
    for (let i = 0; i < 5; i++) {
      video.dispatchEvent(new Event('waiting'));
      jest.advanceTimersByTime(1000);
    }
    expect(onChange.mock.calls).toEqual([['network_slow']]);
  });
});

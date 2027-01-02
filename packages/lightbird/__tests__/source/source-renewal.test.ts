import { runInThisContext } from 'node:vm';
import { createVideoPlayer } from '../../src/video-processor';
import { prepareRemoteSource } from '../../src/source/prepare-remote-source';
import { askForSource, mayHaveExpired, SourceRenewal } from '../../src/source/source-renewal';
import type { RenewMediaSource } from '../../src/source';
import { PlaybackError, playbackRequestError, type PlaybackErrorDetail } from '../../src/utils/playback-error';

const OLD = 'https://media.example.com/clip.mp4?signature=private-old';
const NEW = 'https://media.example.com/clip.mp4?signature=private-new';
const expired = playbackRequestError('source', 'native', 403).detail;
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe('mayHaveExpired', () => {
  it.each([
    ['401', playbackRequestError('source', 'hls', 401), true],
    ['403', playbackRequestError('manifest', 'hls', 403), true],
    ['410', playbackRequestError('source', 'hls', 410), true],
    ['404', playbackRequestError('source', 'hls', 404), false],
    ['503', playbackRequestError('source', 'hls', 503), false],
    ['no status', playbackRequestError('source', 'hls'), true],
    ['a decoder error', new PlaybackError('decode', 'decode', 'hls'), false],
    ['a refused header', new PlaybackError('headers_unsupported', 'source', 'native'), false],
  ])('%s', (_name, error, expected) => {
    expect(mayHaveExpired(error.detail)).toBe(expected);
  });
});

describe('askForSource', () => {
  afterEach(() => jest.useRealTimers());

  it('tells the host what it needs', async () => {
    const renewSource = jest.fn().mockResolvedValue(NEW);
    await expect(askForSource({ mediaId: 'film', renewSource }, OLD, expired)).resolves.toBe(NEW);
    expect(renewSource).toHaveBeenCalledWith({ mediaId: 'film', url: OLD, error: expired, signal: expect.any(AbortSignal) });
  });

  it.each<[string, RenewMediaSource, unknown]>([
    ['null is a refusal', () => null, null],
    ['a rejection', () => Promise.reject(new Error('offline')), undefined],
    ['an exception', () => { throw new Error('broken'); }, undefined],
    ['an empty address', () => '', undefined],
    ['anything else', () => 42 as unknown as string, undefined],
  ])('%s', async (_name, renewSource, expected) => {
    await expect(askForSource({ renewSource }, OLD, expired)).resolves.toBe(expected);
  });

  it('stops waiting after 15 seconds, and tells the host', async () => {
    jest.useFakeTimers();
    let signal!: AbortSignal;
    const answer = askForSource({ renewSource: request => { signal = request.signal; return new Promise(() => {}); } }, OLD, expired);
    await jest.advanceTimersByTimeAsync(14_999);
    expect(signal.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(signal.aborted).toBe(true);
    await expect(answer).resolves.toBeUndefined();
  });

  it('does not ask for a source that is closed already', async () => {
    const renewSource = jest.fn();
    await expect(askForSource({ renewSource }, OLD, expired, AbortSignal.abort())).resolves.toBeUndefined();
    expect(renewSource).not.toHaveBeenCalled();
  });
});

describe('SourceRenewal', () => {
  function setup(renewSource?: RenewMediaSource) {
    const video = document.createElement('video');
    let url = OLD;
    const open = jest.fn((next: string): void | Promise<void> => { url = next; });
    const report = jest.fn<void, [PlaybackErrorDetail]>();
    const renewal = new SourceRenewal(video, { renewSource }, { url: () => url, open, report });
    return { video, open, report, renewal };
  }

  it('asks once for errors that arrive together', async () => {
    const answer = deferred<string>();
    const renewSource = jest.fn(() => answer.promise);
    const { renewal, open, report } = setup(renewSource);
    renewal.handle(expired);
    renewal.handle(expired);
    await flush();
    renewal.handle(expired);
    answer.resolve(NEW);
    await flush();
    expect(renewSource).toHaveBeenCalledTimes(1);
    expect(open.mock.calls).toEqual([[NEW]]);
    expect(report).not.toHaveBeenCalled();
  });

  it('reports what a new address cannot help with, and everything without a hook', () => {
    const missing = playbackRequestError('source', 'native', 404).detail;
    const renewSource = jest.fn();
    const withHook = setup(renewSource);
    withHook.renewal.handle(missing);
    expect(withHook.report).toHaveBeenCalledWith(missing);
    expect(renewSource).not.toHaveBeenCalled();
    const without = setup();
    without.renewal.handle(expired);
    expect(without.report).toHaveBeenCalledWith(expired);
  });

  it('shows the error when the host has no address, and offers another try when it failed', async () => {
    const refused = setup(() => null);
    refused.renewal.handle(expired);
    await flush();
    expect(refused.report.mock.calls).toEqual([[expired]]);

    const failed = setup(() => Promise.reject(new Error('private-old')));
    failed.renewal.handle(expired);
    await flush();
    expect(failed.report.mock.calls).toEqual([[{ ...expired, retryable: true, recoverable: true }]]);
    expect(JSON.stringify(failed.report.mock.calls)).not.toMatch(/private|https?:/);
  });

  it('gives up after two addresses in a row, even when each loads a little', async () => {
    const renewSource = jest.fn().mockResolvedValue(NEW);
    const { renewal, report, video } = setup(renewSource);
    for (let i = 0; i < 3; i++) {
      renewal.handle(expired);
      await flush();
      video.dispatchEvent(new Event('loadeddata'));
    }
    expect(renewSource).toHaveBeenCalledTimes(2);
    expect(report.mock.calls).toEqual([[expect.objectContaining({ code: 'authorization', retryable: true })]]);
  });

  it('can go on for ever with addresses that work for a while', async () => {
    const now = jest.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const renewSource = jest.fn().mockResolvedValue(NEW);
      const { renewal, report, video } = setup(renewSource);
      for (let i = 1; i <= 5; i++) {
        video.dispatchEvent(new Event('loadeddata'));
        now.mockReturnValue(i * 60_000);
        renewal.handle(expired);
        await flush();
      }
      expect(renewSource).toHaveBeenCalledTimes(5);
      expect(report).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
    }
  });

  it('ignores an answer that comes after the source was closed', async () => {
    const answer = deferred<string>();
    let signal!: AbortSignal;
    const { renewal, open, report } = setup(request => { signal = request.signal; return answer.promise; });
    renewal.handle(expired);
    await flush();
    renewal.destroy();
    expect(signal.aborted).toBe(true);
    answer.resolve(NEW);
    await flush();
    await renewal.renew(NEW);
    renewal.handle(expired);
    await flush();
    expect(open).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it('prefers an address that the host sets itself, also from within the hook', async () => {
    const { renewal, open, report } = setup(({ signal }) => {
      void renewal.renew(NEW);
      expect(signal.aborted).toBe(true);
      return 'https://media.example.com/late.mp4';
    });
    renewal.handle(expired);
    await flush();
    expect(open.mock.calls).toEqual([[NEW]]);
    expect(report).not.toHaveBeenCalled();
  });

  it('does not load an address again that is in use, unless it failed', async () => {
    const { renewal, open } = setup();
    await renewal.renew(OLD);
    expect(open).not.toHaveBeenCalled();
    renewal.handle(expired);
    await renewal.renew(OLD);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('loads the failed address again after another one was refused', async () => {
    const { renewal, open } = setup();
    renewal.handle(expired);
    open.mockRejectedValueOnce(new PlaybackError('headers_unsupported', 'source', 'native'));
    await renewal.renew(NEW);
    await renewal.renew(OLD);
    expect(open.mock.calls).toEqual([[NEW], [OLD]]);
  });

  it('does not take a working address for a failed one after another one was refused', async () => {
    const { renewal, open } = setup();
    open.mockRejectedValueOnce(new PlaybackError('headers_unsupported', 'source', 'native'));
    await renewal.renew(NEW);
    await renewal.renew(OLD);
    expect(open.mock.calls).toEqual([[NEW]]);
  });

  it('gives back the subtitle file that a load turns off, but not over a newer choice', () => {
    const { renewal, video } = setup();
    const track = { mode: 'showing' };
    const file = document.createElement('track');
    Object.defineProperty(file, 'track', { value: track });
    video.append(file);
    renewal.reopen(() => { track.mode = 'disabled'; }, 0);
    expect(track.mode).toBe('showing');
    track.mode = 'disabled';
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(track.mode).toBe('disabled');
  });

  describe('while a load takes a moment to empty the element', () => {
    /** As the browser does, with a speed of its own and without an event for the pause. */
    function playing(speed: number) {
      const { renewal, video } = setup();
      let paused = false;
      Object.defineProperty(video, 'paused', { get: () => paused });
      video.play = jest.fn(async () => { paused = false; });
      video.pause = jest.fn(() => { paused = true; });
      video.playbackRate = speed;
      const load = () => {
        const closing = deferred<void>();
        const empty = () => {
          paused = true;
          video.playbackRate = video.defaultPlaybackRate;
        };
        return { empty, close: closing.resolve, start: () => renewal.reopen(() => closing.promise, 0) };
      };
      return { renewal, video, load, pick: (rate: number) => {
        video.playbackRate = rate;
        video.dispatchEvent(new Event('ratechange'));
      } };
    }

    it('keeps a speed that is picked meanwhile', async () => {
      const { video, load, pick } = playing(1.5);
      const { start, empty, close } = load();
      const reopened = start();
      empty();
      pick(2);
      empty();
      close();
      await reopened;
      expect([video.playbackRate, video.defaultPlaybackRate]).toEqual([2, 1]);
      expect(video.play).toHaveBeenCalledTimes(1);
    });

    it('plays on at its speed when a second address comes meanwhile', async () => {
      const { video, load } = playing(1.25);
      const [first, second] = [load(), load()];
      const one = first.start();
      first.empty();
      const two = second.start();
      first.close();
      await one;
      expect(video.play).not.toHaveBeenCalled();
      second.empty();
      second.close();
      await two;
      expect([video.playbackRate, video.defaultPlaybackRate, video.paused]).toEqual([1.25, 1, false]);
      expect(video.play).toHaveBeenCalledTimes(1);
    });

    it('stays paused when the viewer pauses between two addresses', async () => {
      const { video, load } = playing(1);
      const [first, second] = [load(), load()];
      void first.start();
      first.empty();
      video.dispatchEvent(new Event('pause'));
      const two = second.start();
      second.close();
      await two;
      expect(video.play).not.toHaveBeenCalled();
      expect(video.paused).toBe(true);
    });

    it('leaves the default speed as it was after a failure, and after it was closed', async () => {
      const { renewal, video, load } = playing(1.5);
      const failed = renewal.reopen(() => Promise.reject(new Error('closed')), 0);
      expect(video.defaultPlaybackRate).toBe(1.5);
      await expect(failed).rejects.toThrow('closed');
      expect(video.defaultPlaybackRate).toBe(1);
      expect(() => renewal.reopen(() => { throw new Error('refused'); }, 0)).toThrow('refused');
      expect(video.defaultPlaybackRate).toBe(1);
      void load().start();
      renewal.destroy();
      expect(video.defaultPlaybackRate).toBe(1);
    });
  });

  it('reports why an address could not be opened', async () => {
    const { renewal, open, report } = setup(() => NEW);
    const refused = new PlaybackError('headers_unsupported', 'source', 'native');
    open.mockRejectedValue(refused);
    renewal.handle(expired);
    await flush();
    expect(report.mock.calls).toEqual([[refused.detail]]);
  });
});

describe('native playback', () => {
  /** jsdom loads nothing, so the element is told what happened. */
  function element() {
    const video = document.createElement('video');
    const state = { paused: true, played: 0, error: null as { code: number } | null };
    Object.defineProperties(video, {
      paused: { get: () => state.paused },
      played: { get: () => ({ length: state.played }) },
      error: { get: () => state.error },
    });
    video.load = jest.fn();
    video.pause = jest.fn(() => { state.paused = true; });
    video.play = jest.fn(async () => { state.paused = false; });
    const fail = (code = 4) => {
      state.error = { code };
      video.dispatchEvent(new Event('error'));
      state.error = null;
    };
    return { video, state, fail };
  }

  async function start(renewSource?: RenewMediaSource, mediaId?: string) {
    const stage = element();
    const player = createVideoPlayer(OLD, [], undefined, { type: 'native', renewSource, mediaId });
    const report = jest.fn();
    player.onPlaybackError!(report);
    await player.initialize(stage.video);
    const pageError = jest.fn();
    stage.video.addEventListener('error', pageError);
    return { ...stage, player, report, pageError };
  }

  it('goes on at the new address, at the same place and speed', async () => {
    const renewSource = jest.fn().mockResolvedValue(NEW);
    const { video, state, fail, report, pageError } = await start(renewSource, 'film');
    video.currentTime = 42;
    video.playbackRate = 1.5;
    state.paused = false;
    fail();
    await flush();
    expect(renewSource).toHaveBeenCalledWith(expect.objectContaining({ mediaId: 'film', url: OLD }));
    expect(video.src).toBe(NEW);
    expect([video.currentTime, video.playbackRate]).toEqual([42, 1.5]);
    expect(video.play).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();
    expect(pageError).not.toHaveBeenCalled();
  });

  it('keeps a paused video paused, also with an autoplay attribute', async () => {
    const { video, state, fail } = await start(() => NEW);
    state.played = 1;
    fail(2);
    await flush();
    expect(video.src).toBe(NEW);
    expect(video.pause).toHaveBeenCalledTimes(1);
    // The next address fails before it has played anything.
    state.played = 0;
    fail(2);
    await flush();
    expect(video.pause).toHaveBeenCalledTimes(2);
    expect(video.play).not.toHaveBeenCalled();
  });

  it.each([
    ['lets a video start by itself that has only just loaded', 100, 0],
    ['keeps a video paused that was paused before it ever played', 5000, 1],
  ])('%s', async (_name, loadedFor, pauses) => {
    const now = jest.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const { video, fail } = await start(() => NEW);
      video.dispatchEvent(new Event('loadeddata'));
      now.mockReturnValue(loadedFor);
      fail();
      await flush();
      expect(video.src).toBe(NEW);
      expect(video.pause).toHaveBeenCalledTimes(pauses);
    } finally {
      now.mockRestore();
    }
  });

  it('keeps a pause from before the first frame, and a later start', async () => {
    const { video, fail } = await start(() => NEW);
    video.dispatchEvent(new Event('play'));
    video.dispatchEvent(new Event('pause'));
    fail();
    await flush();
    expect(video.pause).toHaveBeenCalledTimes(1);
    video.dispatchEvent(new Event('play'));
    fail();
    await flush();
    expect(video.pause).toHaveBeenCalledTimes(1);
  });

  it('opens an address that it was given before it was initialized', async () => {
    for (const renewSource of [undefined, () => null]) {
      const { video } = element();
      const player = createVideoPlayer(OLD, [], undefined, { type: 'native', renewSource });
      void player.renew!(NEW);
      await expect(player.initialize(video)).resolves.toMatchObject({ url: NEW });
      expect(video.src).toBe(NEW);
      player.destroy();
      expect(video).not.toHaveAttribute('src');
    }
  });

  it('takes an address from within the hook before the answer of the hook', async () => {
    const stage = await start(() => {
      void stage.player.renew!(NEW);
      return null;
    });
    stage.fail();
    await flush();
    expect(stage.video.src).toBe(NEW);
    expect(stage.report).not.toHaveBeenCalled();
  });

  it('reports an error that the host cannot help with', async () => {
    const { fail, report, pageError } = await start(() => null);
    fail();
    await flush();
    expect(report.mock.calls).toEqual([[expect.objectContaining({ code: 'unsupported' })]]);
    fail(3);
    expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ code: 'decode' }));
    expect(pageError).not.toHaveBeenCalled();
  });

  it('leaves errors to the page without a hook, and still takes a new address', async () => {
    const { player, video, fail, pageError } = await start();
    fail();
    expect(pageError).toHaveBeenCalledTimes(1);
    video.currentTime = 7;
    await player.renew!(NEW);
    expect(video.src).toBe(NEW);
    expect(video.currentTime).toBe(7);
    fail();
    expect(pageError).toHaveBeenCalledTimes(2);
    player.destroy();
    expect(video).not.toHaveAttribute('src');
  });

  it('leaves the next video alone when it is destroyed while the host is asked', async () => {
    const answer = deferred<string>();
    const { player, video, fail } = await start(() => answer.promise);
    fail();
    await flush();
    player.destroy();
    video.src = 'https://media.example.com/next.mp4';
    answer.resolve(NEW);
    await flush();
    await player.renew!(NEW);
    expect(video.src).toBe('https://media.example.com/next.mp4');
  });

  it('applies the policy to the new address', async () => {
    const { video, fail } = element();
    const player = createVideoPlayer(OLD, [], undefined, {
      type: 'native',
      requests: { rules: [{ origins: ['https://cdn.example.net'], credentials: 'include' }] },
      renewSource: () => 'https://cdn.example.net/clip.mp4',
    });
    await player.initialize(video);
    expect(video).not.toHaveAttribute('crossorigin');
    fail();
    await flush();
    await flush();
    expect(video).toHaveAttribute('src', 'https://cdn.example.net/clip.mp4');
    expect(video).toHaveAttribute('crossorigin', 'use-credentials');
    player.destroy();
    expect(video).not.toHaveAttribute('crossorigin');
  });

  it('keeps two players apart', async () => {
    const other = 'https://media.example.com/other.mp4';
    const hook = jest.fn(async ({ mediaId }: { mediaId?: string }) => mediaId === 'one' ? NEW : other);
    const [one, two] = await Promise.all([start(hook, 'one'), start(hook, 'two')]);
    one.fail();
    two.fail();
    await flush();
    expect(hook).toHaveBeenCalledTimes(2);
    expect([one.video.src, two.video.src]).toEqual([NEW, other]);
  });
});

describe('prepareRemoteSource', () => {
  const MKV = 'https://media.example.com/film.mkv?signature=private-old';
  const originalFetch = global.fetch;
  beforeAll(() => { Object.assign(global, runInThisContext('({ Response })')); });
  afterEach(() => { global.fetch = originalFetch; });
  const answers = (...statuses: number[]) => {
    const mock = jest.fn(async (_url: string) => new Response('movie', { status: statuses.shift() ?? 200 }));
    global.fetch = mock as unknown as typeof fetch;
    return mock;
  };

  it('downloads from the new address', async () => {
    const fetchMock = answers(403, 200);
    const renewSource = jest.fn().mockResolvedValue('https://media.example.com/film.mkv?signature=private-new');
    const { source, type } = await prepareRemoteSource(MKV, { type: 'mkv', mediaId: 'film', renewSource });
    expect(type).toBe('mkv');
    expect(source).toBeInstanceOf(File);
    expect(fetchMock.mock.calls.map(([url]) => String(url).split('-').pop())).toEqual(['old', 'new']);
    expect(renewSource).toHaveBeenCalledWith(expect.objectContaining({ mediaId: 'film', url: MKV }));
  });

  it('gives up after two new addresses, with an error that names none', async () => {
    const fetchMock = answers(403, 403, 403, 403);
    const error = await prepareRemoteSource(MKV, { type: 'mkv', renewSource: () => MKV }).catch(reason => reason);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(error.detail).toMatchObject({ code: 'authorization', retryable: true });
    expect(JSON.stringify(error.detail) + error.message).not.toMatch(/private|https?:/);
  });

  it('does not ask for other errors, and keeps the error when the host declines', async () => {
    const renewSource = jest.fn().mockReturnValue(null);
    answers(404);
    await expect(prepareRemoteSource(MKV, { type: 'mkv', renewSource })).rejects.toBeDefined();
    expect(renewSource).not.toHaveBeenCalled();
    answers(403);
    await expect(prepareRemoteSource(MKV, { type: 'mkv', renewSource }))
      .rejects.toMatchObject({ detail: { code: 'authorization', httpStatus: 403 } });
    expect(renewSource).toHaveBeenCalledTimes(1);
  });

  it('ends when the viewer moves on while the host is asked', async () => {
    const fetchMock = answers(403);
    const load = new AbortController();
    const loading = prepareRemoteSource(MKV, { type: 'mkv', signal: load.signal, renewSource: () => new Promise(() => {}) });
    await flush();
    load.abort();
    await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

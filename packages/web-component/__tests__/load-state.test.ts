import { register, type LightBirdPlayerElement } from '../src/index';
import { createdPlayers, MockVideoPlayer, __resetCoreMock, __setNextAudioTracks } from '../__mocks__/lightbird-core';

const MP4 = 'https://example.com/clip.mp4';
const MKV = 'https://example.com/film.mkv';
const HLS = 'https://example.com/live.m3u8';
const FAILURE = { type: 'decode', code: 'decode', stage: 'playback', backend: 'hls', message: 'No picture', recoverable: false, retryable: true } as const;

let element: LightBirdPlayerElement;
const find = <T extends HTMLElement>(selector: string) => element.shadowRoot!.querySelector<T>(selector)!;
const cancel = () => find<HTMLButtonElement>('[part="cancel"]');
const retry = () => find<HTMLButtonElement>('[part="retry"]');
const error = () => find('[part="error"]');
const status = () => find('.lb-loading [role="status"]').textContent;
const spins = () => !find('slot[name="loading"]').hidden;
/** Lets promises and dynamic imports settle, which fake timers do not hold up. */
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(process.nextTick); };
const wait = async (ms: number) => { await settle(); jest.advanceTimersByTime(ms); await settle(); };

function mount(attributes: Record<string, string>) {
  element = document.createElement('lightbird-player');
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
}
function setVideo(state: Partial<Record<'readyState' | 'networkState' | 'paused' | 'seeking', unknown>>, ...events: string[]) {
  for (const [key, value] of Object.entries(state)) Object.defineProperty(element.mediaElement, key, { configurable: true, get: () => value });
  for (const type of events) element.mediaElement.dispatchEvent(new Event(type));
}
const showPicture = () => setVideo({ readyState: 4 }, 'loadeddata', 'canplay');

beforeAll(() => {
  register();
  HTMLMediaElement.prototype.play = jest.fn().mockResolvedValue(undefined);
  HTMLMediaElement.prototype.pause = jest.fn();
  HTMLMediaElement.prototype.load = jest.fn();
});
beforeEach(() => {
  __resetCoreMock();
  document.body.innerHTML = '';
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('opening', () => {
  it('passes a fast load without a word', async () => {
    mount({ src: MP4 });
    await wait(499);
    showPicture();
    await wait(5000);
    expect([spins(), status(), cancel().hidden]).toEqual([false, '', true]);
  });

  it('shows a slow load after the delay of the host, until its first picture', async () => {
    mount({ src: MP4, 'loading-delay': '1200' });
    await wait(1199);
    expect(spins()).toBe(false);
    await wait(1);
    expect([spins(), status(), cancel().hidden]).toEqual([true, 'Loading video...', false]);
    showPicture();
    expect([spins(), status(), cancel().hidden]).toEqual([false, '', true]);
  });

  it('reads the delay from the attribute, and the default from anything else', () => {
    mount({ src: MP4 });
    const read = (value: string) => { element.setAttribute('loading-delay', value); return element.loadingDelay; };
    expect(element.loadingDelay).toBe(500);
    expect(['0', '250', 'Infinity', '', 'soon', '-1'].map(read)).toEqual([0, 250, Infinity, 500, 500, 500]);
    element.loadingDelay = 800;
    expect(element.getAttribute('loading-delay')).toBe('800');
  });

  it('stops a slow load on Cancel, starts it again on Retry, and keeps focus in the player', async () => {
    const original = MockVideoPlayer.prototype.initialize;
    jest.spyOn(MockVideoPlayer.prototype, 'initialize').mockImplementationOnce(function (this: MockVideoPlayer, video) {
      return original.call(this, video).then(() => new Promise(() => {}));
    });
    mount({ src: HLS, controls: '' });
    await wait(500);
    expect(createdPlayers).toHaveLength(1);
    cancel().focus();
    cancel().click();
    expect(createdPlayers[0].player.destroyed).toBe(true);
    expect([spins(), status(), retry().hidden, error().hidden]).toEqual([false, 'Loading stopped.', false, true]);
    expect(element.shadowRoot!.activeElement).toBe(retry());
    await wait(5000);
    expect(spins()).toBe(false);

    retry().click();
    expect([status(), retry().hidden]).toEqual(['', true]);
    // The first button of the bar, Previous, is hidden without a playlist.
    expect(element.shadowRoot!.activeElement).toBe(find('.lb-play'));
    await wait(500);
    expect(createdPlayers).toHaveLength(2);
    expect(spins()).toBe(true);
  });

  it('keeps focus in a player without controls when the video is there', async () => {
    mount({ src: MP4, 'loading-delay': '0' });
    cancel().focus();
    showPicture();
    expect(element.shadowRoot!.activeElement).toBe(find('.lb-status'));
  });

  it('shows nothing of the sources that are replaced in a hurry', async () => {
    global.fetch = jest.fn(() => new Promise<Response>(() => {}));
    mount({ src: MKV });
    for (const src of [HLS, MP4]) {
      await wait(400);
      element.src = src;
    }
    await wait(499);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(spins()).toBe(false);
    showPicture();
    await wait(5000);
    expect([spins(), status()]).toEqual([false, '']);
  });

  it('leaves the wait to the controls of the browser once it has something to load', async () => {
    mount({ src: MP4, controls: '', nativecontrols: '', 'loading-delay': '0' });
    await settle();
    expect(spins()).toBe(false);
    element.removeAttribute('nativecontrols');
    element.src = 'https://example.com/other.mp4';
    expect(spins()).toBe(true);
  });
});

describe('playback', () => {
  const play = async (attributes: Record<string, string> = { src: MP4 }) => {
    mount(attributes);
    await settle();
    setVideo({ readyState: 4, paused: false }, 'loadeddata', 'canplay', 'playing');
  };

  it('tells a stall from a short seek', async () => {
    await play();
    setVideo({ readyState: 1, seeking: true }, 'seeking', 'waiting');
    await wait(400);
    setVideo({ readyState: 4, seeking: false }, 'seeked', 'playing');
    await wait(1000);
    expect(spins()).toBe(false);
    setVideo({ readyState: 2 }, 'waiting');
    await wait(500);
    // Nothing to cancel: the video is open.
    expect([spins(), status(), cancel().hidden]).toEqual([true, 'Buffering...', true]);
    setVideo({ readyState: 4 }, 'playing');
    expect([spins(), status()]).toEqual([false, '']);
  });

  it('shows a slow switch of the audio track', async () => {
    let finish!: () => void;
    jest.spyOn(MockVideoPlayer.prototype, 'switchAudioTrack').mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    __setNextAudioTracks([{ id: '0', name: 'English', lang: 'en' }, { id: '1', name: 'German', lang: 'de' }]);
    await play({ src: HLS, controls: '' });
    await settle();
    find('.lb-audio').click();
    [...element.shadowRoot!.querySelectorAll<HTMLElement>('.lb-audio-menu .lb-menu-item')][1].click();
    await wait(500);
    expect(status()).toBe('Switching audio track...');
    finish();
    await settle();
    expect(spins()).toBe(false);
  });
});

describe('failure', () => {
  it('shows an error at once and keeps it, whatever the delay is', async () => {
    mount({ src: HLS, 'loading-delay': 'Infinity' });
    await wait(10_000);
    expect(spins()).toBe(false);
    createdPlayers[0].player.reportError(FAILURE);
    expect([error().hidden, error().textContent, retry().hidden]).toEqual([false, 'No picture', false]);
    setVideo({}, 'waiting', 'timeupdate', 'suspend');
    await wait(60_000);
    expect([error().hidden, spins(), status()]).toEqual([false, false, '']);
  });

  it('moves focus from Cancel to Retry when a slow load fails', async () => {
    mount({ src: HLS, 'loading-delay': '0' });
    await settle();
    cancel().focus();
    createdPlayers[0].player.reportError(FAILURE);
    expect(spins()).toBe(false);
    expect(element.shadowRoot!.activeElement).toBe(retry());
  });
});

describe('poster', () => {
  const poster = () => element.mediaElement.getAttribute('poster');

  it('shows at once unless the host delays it', () => {
    mount({ src: MP4, poster: '/still.jpg' });
    expect(poster()).toBe('/still.jpg');
  });

  it('stays away from a video that is faster than its delay', async () => {
    mount({ src: MP4, poster: '/still.jpg', 'poster-delay': '300' });
    expect(poster()).toBeNull();
    await wait(299);
    showPicture();
    await wait(1000);
    element.muted = true;
    expect(poster()).toBeNull();
  });

  it('shows for a slower one, and counts again for the next source', async () => {
    mount({ src: MP4, poster: '/still.jpg', 'poster-delay': '300' });
    await wait(300);
    expect(poster()).toBe('/still.jpg');
    element.src = 'https://example.com/other.mp4';
    expect(poster()).toBeNull();
    element.remove();
    await wait(300);
    expect(poster()).toBeNull();
  });
});

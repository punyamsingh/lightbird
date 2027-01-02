import { register, type LightBirdEventDetail, type LightBirdPlayerElement } from '../src/index';
import { createdPlayers, __resetCoreMock } from '../__mocks__/lightbird-core';

const MP4 = 'https://example.com/clip.mp4';
const HLS = 'https://example.com/live.m3u8';
const FAILURE = { type: 'decode', code: 'decode', stage: 'playback', backend: 'hls', message: 'No picture', recoverable: false, retryable: true } as const;

let element: LightBirdPlayerElement;
const find = <T extends HTMLElement>(selector: string) => element.shadowRoot!.querySelector<T>(selector)!;
const part = <T extends HTMLElement = HTMLButtonElement>(name: string) => find<T>(`[part~="${name}"]`);
const slot = (name: string) => find<HTMLSlotElement>(`slot[name="${name}"]`);
const unseen = (words: HTMLElement) => words.classList.contains('lb-unseen');
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(process.nextTick); };
const wait = async (ms: number) => { await settle(); jest.advanceTimersByTime(ms); await settle(); };

function mount(attributes: Record<string, string>, content = '') {
  element = document.createElement('lightbird-player');
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.innerHTML = content;
  document.body.append(element);
}
function showPicture() {
  Object.defineProperty(element.mediaElement, 'readyState', { configurable: true, get: () => 4 });
  for (const type of ['loadeddata', 'canplay']) element.mediaElement.dispatchEvent(new Event(type));
}
/** Opens a stream that fails. */
async function fail(content = '') {
  mount({ src: HLS, controls: '' }, content);
  await settle();
  createdPlayers[0].player.reportError(FAILURE);
}
function browserShows(shown: Element | null) {
  Object.defineProperty(document, 'fullscreenElement', { value: shown, configurable: true });
  document.dispatchEvent(new Event('fullscreenchange'));
}

beforeAll(() => {
  register();
  HTMLMediaElement.prototype.play = jest.fn().mockResolvedValue(undefined);
  HTMLMediaElement.prototype.pause = jest.fn();
  HTMLMediaElement.prototype.load = jest.fn();
});
beforeEach(() => {
  __resetCoreMock();
  document.body.innerHTML = '';
  document.exitFullscreen = jest.fn(async () => browserShows(null));
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
});
afterEach(() => {
  Reflect.deleteProperty(document, 'fullscreenElement');
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('parts and icons', () => {
  it('names each button, the sliders and the menus', () => {
    mount({ controls: '', sources: JSON.stringify([{ src: MP4 }, { src: HLS }]) });
    const names = ['previous', 'play', 'next', 'volume', 'live', 'settings', 'fullscreen', 'pip', 'audio', 'quality', 'subtitles', 'playlist'];
    for (const name of names) expect(part(`${name}-button`)).toBeInstanceOf(HTMLButtonElement);
    for (const name of ['timeline', 'volume']) expect(part(name)).toBeInstanceOf(HTMLInputElement);
    for (const name of ['time', 'menu']) expect(part(name)).toBeInstanceOf(HTMLElement);
    expect(element.shadowRoot!.querySelectorAll('[part~="play-button"]')).toHaveLength(1);
  });

  it('has a slot for the icon of each state, and keeps the name of the button', () => {
    mount({ src: MP4, controls: '' }, '<b slot="icon-play">P</b>');
    const button = part('play-button');
    expect(button.querySelector('slot')).toHaveAttribute('name', 'icon-play');
    expect(slot('icon-play').assignedElements()[0]).toHaveTextContent('P');
    expect(button).toHaveAttribute('aria-label', 'Play');
    Object.defineProperty(element.mediaElement, 'paused', { configurable: true, get: () => false });
    element.mediaElement.dispatchEvent(new Event('play'));
    expect(button.querySelector('slot')).toHaveAttribute('name', 'icon-pause');
    expect(slot('icon-pause').querySelector('svg')).toBeInTheDocument();
    expect(button).toHaveAttribute('aria-label', 'Pause');
  });
});

describe('content for a wait', () => {
  it('shows from the delay until the first picture, while the words are only read out', async () => {
    mount({ src: MP4 }, '<div slot="loading">Warming up</div>');
    await wait(499);
    expect(slot('loading').hidden).toBe(true);
    await wait(1);
    const words = find('.lb-loading [role="status"]');
    expect([slot('loading').hidden, words.textContent, unseen(words)]).toEqual([false, 'Loading video...', true]);
    expect(element.shadowRoot!.querySelectorAll('.lb-loading [role="status"]')).toHaveLength(1);
    showPicture();
    expect([slot('loading').hidden, words.textContent]).toEqual([true, '']);
  });

  it('can come and go while the wait shows', async () => {
    mount({ src: MP4 });
    await wait(500);
    const words = find('.lb-loading [role="status"]');
    expect(unseen(words)).toBe(false);
    element.innerHTML = '<div slot="loading">Warming up</div>';
    await settle();
    expect(unseen(words)).toBe(true);
    element.innerHTML = '';
    await settle();
    expect(unseen(words)).toBe(false);
  });

  it('tells each step, with its state', async () => {
    const stages: string[] = [];
    element = document.createElement('lightbird-player');
    element.addEventListener('loadstatechange', () => stages.push(`${element.loadState.stage}${element.loadState.visible ? ' shown' : ''}`));
    element.src = MP4;
    document.body.append(element);
    await wait(500);
    showPicture();
    expect(stages.at(0)).toBe('opening');
    expect(stages).toContain('opening shown');
    expect(stages.at(-1)).toBe('ready');
  });

  it('keeps the focus in the player when a control of the page goes away with it', async () => {
    mount({ src: MP4, controls: '' }, '<div slot="loading"><button>Stop</button></div>');
    await wait(500);
    const own = element.querySelector('button')!;
    own.addEventListener('click', () => element.cancelLoad());
    own.focus();
    own.click();
    expect(slot('loading').hidden).toBe(true);
    expect(element.shadowRoot!.activeElement).toBe(part('retry'));
    expect([find('.lb-loading p').textContent, unseen(find('.lb-loading p'))]).toEqual(['Loading stopped.', false]);
  });

  it('has nothing to cancel once the video plays', async () => {
    mount({ src: MP4 });
    await settle();
    showPicture();
    element.cancelLoad();
    expect(element.loadState.stage).toBe('ready');
    expect(part('retry').hidden).toBe(true);
  });
});

describe('a page that acts while it hears of a new load', () => {
  const mountWith = (act: () => void, src = MP4) => {
    element = document.createElement('lightbird-player');
    let acted = false;
    element.addEventListener('loadstatechange', () => {
      if (acted || element.loadState.stage !== 'opening') return;
      acted = true;
      act();
    });
    element.setAttribute('src', src);
    document.body.append(element);
  };

  it('can cancel it', async () => {
    mountWith(() => element.cancelLoad());
    await settle();
    expect(element.mediaElement).not.toHaveAttribute('src');
    expect([element.loadState.stage, part('retry').hidden]).toEqual(['idle', false]);
  });

  it('can open something else', async () => {
    mountWith(() => { element.src = 'https://example.com/other.mp4'; });
    await settle();
    expect(element.mediaElement).toHaveAttribute('src', 'https://example.com/other.mp4');
  });

  it('can take the player away, which creates no engine and ignores retry()', async () => {
    mountWith(() => element.remove(), HLS);
    await settle();
    element.retry();
    await settle();
    expect(createdPlayers).toHaveLength(0);
    expect(element.loadState.stage).toBe('idle');
  });
});

describe('content for a failure', () => {
  it('takes the place of the message, which is still read out once', async () => {
    await fail('<div slot="error"><button>Again</button></div>');
    const message = part<HTMLElement>('error');
    expect([slot('error').hidden, message.hidden, unseen(message), message.textContent]).toEqual([false, false, true, 'No picture']);
    expect(element.shadowRoot!.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(element.loadState).toMatchObject({ stage: 'failed', error: { code: 'decode' } });
  });

  it('goes when the page retries, and hands its focus on', async () => {
    await fail('<div slot="error"><button>Again</button></div>');
    const again = element.querySelector('button')!;
    again.addEventListener('click', () => element.retry());
    again.focus();
    again.click();
    expect(slot('error').hidden).toBe(true);
    expect(element.shadowRoot!.activeElement).toBe(part('play-button'));
    await settle();
    showPicture();
    expect(element.loadState.stage).toBe('ready');
  });

  it('leaves the usual message where the page has none', async () => {
    await fail();
    expect(unseen(part<HTMLElement>('error'))).toBe(false);
    expect(slot('error').hidden).toBe(false);
  });
});

describe('fullscreen', () => {
  const button = () => part('fullscreen-button');
  const requests: LightBirdEventDetail[] = [];
  const listen = (take: boolean) => {
    requests.length = 0;
    element.addEventListener('fullscreenrequest', (event) => {
      requests.push((event as CustomEvent<LightBirdEventDetail>).detail);
      if (take) event.preventDefault();
    });
  };
  beforeEach(() => mount({ src: MP4, controls: '' }));

  it('uses the browser when nobody takes the request', async () => {
    element.requestFullscreen = jest.fn(async () => browserShows(element));
    listen(false);
    button().click();
    await settle();
    expect(requests).toEqual([expect.objectContaining({ fullscreen: true })]);
    expect([element.fullscreen, button().getAttribute('aria-label')]).toEqual([true, 'Exit fullscreen']);
    button().click();
    await settle();
    expect([element.fullscreen, button().getAttribute('aria-label')]).toEqual([false, 'Fullscreen']);
  });

  it('stays as it is when the browser refuses', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    element.requestFullscreen = jest.fn().mockRejectedValue(new TypeError('Permissions check failed'));
    button().focus();
    button().click();
    await settle();
    expect([element.fullscreen, button().getAttribute('aria-label')]).toEqual([false, 'Fullscreen']);
    expect(element.shadowRoot!.activeElement).toBe(button());
  });

  it('leaves it to the page, and follows its reports', () => {
    element.requestFullscreen = jest.fn();
    listen(true);
    button().focus();
    button().click();
    expect(element.requestFullscreen).not.toHaveBeenCalled();
    expect(element.fullscreen).toBe(false);
    element.reportFullscreen(true);
    expect(button()).toHaveAttribute('aria-label', 'Exit fullscreen');
    button().blur();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expect(requests.map(({ fullscreen }) => fullscreen)).toEqual([true, false]);
    element.reportFullscreen(false);
    expect(button()).toHaveAttribute('aria-label', 'Fullscreen');
    expect(element.shadowRoot!.activeElement).toBe(button());
  });

  it('forgets a report and its keys when it leaves the page', () => {
    listen(true);
    element.reportFullscreen(true);
    element.remove();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    element.reportFullscreen(true);
    expect([requests.length, element.fullscreen]).toEqual([0, false]);
    expect(element.shadowRoot!.querySelector('[part="controls"]')).toBeNull();
    document.body.append(element);
    expect([element.fullscreen, button().getAttribute('aria-label')]).toEqual([false, 'Fullscreen']);
  });
});

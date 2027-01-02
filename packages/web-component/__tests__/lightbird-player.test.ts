import { runInThisContext } from 'node:vm';
import { LightBirdPlayerElement, register } from '../src/index';
import {
  configureLightBird,
  createdPlayers,
  DashPlayer,
  HLSPlayer,
  MockVideoPlayer,
  __resetCoreMock,
  __setNextAudioTracks,
  __setNextQualityLevels,
  __setNextSubtitles,
} from '../__mocks__/lightbird-core';
import { watchPlaybackWarnings } from '@lightbird/core/diagnostics';

jest.mock('@lightbird/core/diagnostics', () => ({ watchPlaybackWarnings: jest.fn() }));

/** Drains the microtask queue so lazy `import()` chains settle. */
const flush = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};

function mount(attributes: Record<string, string> = {}): LightBirdPlayerElement {
  const el = document.createElement('lightbird-player');
  for (const [name, value] of Object.entries(attributes)) {
    el.setAttribute(name, value);
  }
  document.body.appendChild(el);
  return el;
}

beforeAll(() => {
  // jsdom leaves media playback unimplemented — stub the verbs the element calls.
  HTMLMediaElement.prototype.play = jest.fn().mockResolvedValue(undefined);
  HTMLMediaElement.prototype.pause = jest.fn();
  HTMLMediaElement.prototype.load = jest.fn();
});

beforeEach(() => {
  __resetCoreMock();
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('source discovery', () => {
  const url = 'https://example.com/live/channel';
  const originalFetch = global.fetch;

  afterEach(() => { global.fetch = originalFetch; });

  it('routes an extensionless manifest through the HLS engine', async () => {
    const read = jest.fn()
      .mockResolvedValueOnce({ value: new TextEncoder().encode('#EXTM3U\n'), done: false })
      .mockResolvedValueOnce({ done: true });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, url, headers: { get: () => 'text/plain' },
      body: { getReader: () => ({ read, cancel: jest.fn().mockResolvedValue(undefined), releaseLock: jest.fn() }) },
    });
    const element = mount({ src: url });
    await flush();
    expect(createdPlayers).toHaveLength(1);
    expect(createdPlayers[0].player).toBeInstanceOf(HLSPlayer);
    expect(createdPlayers[0].player.initializedWith).toBe(element.mediaElement);
  });

  it('skips probing when the host supplies a source type', async () => {
    global.fetch = jest.fn();
    mount({ src: url, 'source-type': 'hls' });
    await flush();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(createdPlayers[0].player).toBeInstanceOf(HLSPlayer);
  });

  it.each([
    ['https://media.example.com/film.mpd', undefined],
    ['https://media.example.com/film', 'dash'],
  ])('plays %s with the DASH engine, and offers its qualities', async (src, type) => {
    global.fetch = jest.fn();
    __setNextQualityLevels([{ index: 0, height: 360, bitrate: 500_000, name: '360p' }, { index: 1, height: 720, bitrate: 2_000_000, name: '720p' }]);
    const element = mount({ controls: '', src, ...(type && { 'source-type': type }) });
    await flush();
    await flush();
    const { player } = createdPlayers[0];
    expect(player).toBeInstanceOf(DashPlayer);
    expect(player.initializedWith).toBe(element.mediaElement);
    expect(element.shadowRoot!.querySelector<HTMLButtonElement>('.lb-quality')!.hidden).toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('does not offer the subtitles of a stream for the next video when the controls come later', async () => {
    const element = mount({ src: 'https://media.example.com/film.mpd' });
    await flush();
    await flush();
    const tracks = [{ kind: 'subtitles', label: 'Of the stream', language: 'en', mode: 'disabled' }];
    Object.defineProperty(element.mediaElement, 'textTracks', { value: Object.assign(new EventTarget(), {
      [Symbol.iterator]: () => tracks[Symbol.iterator](),
    }) });
    element.src = '/next.mp4';
    await flush();
    tracks.push({ kind: 'subtitles', label: 'Of the video', language: 'en', mode: 'disabled' });
    element.setAttribute('controls', '');
    const menu = element.shadowRoot!.querySelector('.lb-controls')!.textContent;
    expect(menu).toContain('Of the video');
    expect(menu).not.toContain('Of the stream');
  });

  it('explains that Smooth Streaming does not play, and where to go instead', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('CORS'));
    const element = document.createElement('lightbird-player');
    const onError = jest.fn();
    element.addEventListener('error', onError);
    element.setAttribute('src', 'https://media.example.com/film.ism/Manifest');
    document.body.append(element);
    await flush();
    await flush();
    expect(onError.mock.calls.map(([{ detail }]) => detail.playbackError)).toEqual([expect.objectContaining({
      code: 'unsupported', message: expect.stringMatching(/Smooth Streaming.*HLS or DASH/),
    })]);
    expect(createdPlayers).toHaveLength(0);
  });

  it('cancels discovery on source replacement and keeps the new native URL', async () => {
    let signal: AbortSignal | undefined;
    global.fetch = jest.fn().mockImplementation((_url, init: RequestInit) => {
      signal = init.signal as AbortSignal;
      return new Promise((_resolve, reject) => {
        signal!.addEventListener('abort', () => reject(signal!.reason), { once: true });
      });
    });
    const element = mount({ src: url });
    element.src = '/next.mp4';
    await flush();
    expect(signal?.aborted).toBe(true);
    expect(createdPlayers).toHaveLength(0);
    expect(element.mediaElement.getAttribute('src')).toBe('/next.mp4');
  });
});

describe('request policy', () => {
  const originalFetch = global.fetch;
  const secret = 'Bearer private-token';
  const requests = { rules: [{ origins: ['https://media.example.com'], headers: { Authorization: secret } }] };

  beforeAll(() => { Object.assign(global, runInThisContext('({ Headers, Response })')); });
  afterEach(() => { global.fetch = originalFetch; });

  function create(attributes: Record<string, string>, policy: LightBirdPlayerElement['requests'] = requests) {
    const el = document.createElement('lightbird-player');
    el.requests = policy;
    Object.entries(attributes).forEach(([name, value]) => el.setAttribute(name, value));
    return el;
  }

  it.each([
    ['https://media.example.com/live.m3u8', 'hls'],
    ['https://media.example.com/live.mpd', 'dash'],
    ['https://media.example.com/clip.mp4', 'native'],
  ])('gives the policy to the player of %s', async (src, type) => {
    const el = create({ src });
    document.body.append(el);
    await flush();
    expect(createdPlayers).toHaveLength(1);
    expect(createdPlayers[0].options).toMatchObject({ type, requests: { rules: requests.rules } });
    expect(el.outerHTML).not.toContain('private-token');
  });

  it('applies a new policy to the stream that is playing', async () => {
    const el = create({ src: 'https://media.example.com/live.m3u8' });
    document.body.append(el);
    await flush();
    const next = { rules: [] };
    el.requests = next;
    await flush();
    expect(createdPlayers).toHaveLength(1);
    expect(createdPlayers[0].options!.requests!.rules).toBe(next.rules);
  });

  it('takes over a policy that was set before the element was defined', async () => {
    const tag = 'late-lightbird-player';
    const el = document.createElement(tag) as LightBirdPlayerElement;
    el.requests = requests;
    el.setAttribute('src', 'https://media.example.com/clip.mp4');
    document.body.append(el);
    register(tag);
    await flush();
    expect(el.requests).toBe(requests);
    expect(Object.keys(el)).not.toContain('requests');
    expect(createdPlayers[0].options!.requests!.rules).toBe(requests.rules);
  });

  it('explains a refused probe without naming the source', async () => {
    global.fetch = jest.fn().mockImplementation(async () => new Response('', { status: 401 }));
    const el = create({ src: 'https://media.example.com/channel?signature=private-signature' });
    const errors: CustomEvent[] = [];
    el.addEventListener('error', (e) => errors.push(e as CustomEvent));
    document.body.append(el);
    await flush();
    await flush();
    expect(errors.map(({ detail }) => detail.playbackError.code)).toEqual(['authorization']);
    expect(JSON.stringify(errors[0].detail)).not.toMatch(/private|https?:/);
    expect(createdPlayers).toHaveLength(0);
  });

  it('reports a refused probe when core cannot load either', async () => {
    global.fetch = jest.fn().mockImplementation(async () => new Response('', { status: 401 }));
    await jest.isolateModulesAsync(async () => {
      jest.doMock('@lightbird/core', () => { throw new Error('chunk is missing'); });
      try {
        const el = create({ src: 'https://media.example.com/channel' });
        const onError = jest.fn();
        el.addEventListener('error', onError);
        document.body.append(el);
        await flush();
        await flush();
        expect(onError.mock.calls.map(([{ detail }]) => detail.error)).toEqual(['The playback engine could not load.']);
      } finally {
        jest.dontMock('@lightbird/core');
      }
    });
  });

  it('fetches subtitle files again that were added before the policy', async () => {
    const answers: Array<(response: Response) => void> = [];
    const fetchMock = jest.fn().mockImplementation(() => new Promise(resolve => answers.push(resolve)));
    global.fetch = fetchMock;
    const el = create({ src: 'movie.mp4' }, null);
    el.subtitles = [{ src: 'https://media.example.com/en.vtt' }, { src: 'https://media.example.com/fr.srt' }];
    document.body.append(el);
    await flush();
    const tracks = () => Array.from(el.mediaElement.querySelectorAll('track'));
    const before = tracks();
    expect(before[0].src).toBe('https://media.example.com/en.vtt');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    el.requests = requests;
    await flush();
    expect(before[0]).not.toHaveAttribute('src');
    expect(fetchMock.mock.calls.slice(1).map(([url, { headers }]) => [url, new Headers(headers).get('authorization')]))
      .toEqual([['https://media.example.com/en.vtt', secret], ['https://media.example.com/fr.srt', secret]]);
    // The answer to the first request, without the policy, comes too late.
    answers[0](new Response('1'));
    await flush();
    expect(before[1]).not.toHaveAttribute('src');
    answers.slice(1).forEach(answer => answer(new Response('WEBVTT')));
    await flush();
    expect(tracks()).toEqual(before);
    for (const track of before) expect(track.src).toMatch(/^blob:/);

    // A renewed token does not load them once more.
    el.requests = { rules: [] };
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each(['en.vtt', 'en.srt'])('does not name the address of %s when it is missing', async (file) => {
    global.fetch = jest.fn().mockImplementation(async () => new Response('', { status: 404 }));
    const el = create({ src: 'movie.mp4' });
    const errors: CustomEvent[] = [];
    el.addEventListener('error', (e) => errors.push(e as CustomEvent));
    el.subtitles = [{ src: `https://media.example.com/${file}?signature=private-signature` }];
    document.body.append(el);
    await flush();
    expect(errors).toHaveLength(1);
    expect(errors[0].detail.error).toContain('HTTP 404');
    expect(JSON.stringify(errors[0].detail)).not.toMatch(/private|https?:/);
  });

  it('fetches subtitle files with the policy, and stops when they are removed', async () => {
    const fetchMock = jest.fn().mockImplementation(async () => new Response('WEBVTT'));
    global.fetch = fetchMock;
    const el = create({ src: 'movie.mp4' });
    el.subtitles = [{ src: 'https://media.example.com/en.vtt', label: 'English' }];
    document.body.append(el);
    await flush();
    const track = el.mediaElement.querySelector('track')!;
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('authorization')).toBe(secret);
    expect(track.src).toMatch(/^blob:/);

    fetchMock.mockImplementation((_url, { signal }: RequestInit) =>
      new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason))));
    const onError = jest.fn();
    el.addEventListener('error', onError);
    el.subtitles = [{ src: 'https://media.example.com/fr.vtt' }];
    await flush();
    el.subtitles = [];
    await flush();
    expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('renewed addresses', () => {
  const OLD = 'https://media.example.com/live.m3u8?signature=old';
  const NEW = 'https://media.example.com/live.m3u8?signature=new';

  async function open(attributes: Record<string, string>) {
    const el = mount(attributes);
    await flush();
    return el;
  }

  it.each([OLD, 'https://media.example.com/clip.mp4?signature=old'])('goes on in place when %s gets a new address', async (src) => {
    const el = await open({ 'media-id': 'film', src });
    expect(createdPlayers).toHaveLength(1);
    expect(createdPlayers[0].options).toMatchObject({ mediaId: 'film' });
    el.src = NEW;
    el.src = NEW;
    await flush();
    expect(createdPlayers).toHaveLength(1);
    expect(createdPlayers[0].player.renewedWith).toEqual([NEW]);
    expect(createdPlayers[0].player.destroyed).toBe(false);
  });

  it.each([
    ['no media ID', { src: OLD }, (el: LightBirdPlayerElement) => { el.src = NEW; }],
    ['another ID before the address', { src: OLD, 'media-id': 'a' }, (el: LightBirdPlayerElement) => { el.mediaId = 'b'; el.src = NEW; }],
    ['another ID after the address', { src: OLD, 'media-id': 'a' }, (el: LightBirdPlayerElement) => { el.src = NEW; el.mediaId = 'b'; }],
    ['another source type', { src: OLD, 'media-id': 'a' }, (el: LightBirdPlayerElement) => { el.setAttribute('source-type', 'native'); }],
  ] as Array<[string, Record<string, string>, (el: LightBirdPlayerElement) => void]>)('starts a new source with %s', async (_name, attributes, change) => {
    const el = await open(attributes);
    change(el);
    await flush();
    expect(createdPlayers).toHaveLength(2);
    expect(createdPlayers[0].player.destroyed).toBe(true);
    expect(createdPlayers[1].options!.mediaId).toBe(el.mediaId || undefined);
  });

  it('does not load again when the media gets its first ID', async () => {
    const el = await open({ src: OLD });
    el.mediaId = 'film';
    await flush();
    expect(createdPlayers).toHaveLength(1);
    expect(el.getAttribute('media-id')).toBe('film');
    el.mediaId = '';
    expect(el).not.toHaveAttribute('media-id');
  });

  it('follows an entry of a playlist by its ID', async () => {
    const entry = (id: string, src: string) => ({ id, src });
    const el = await open({ sources: JSON.stringify([entry('a', OLD), entry('b', 'b.m3u8')]) });
    el.setAttribute('sources', JSON.stringify([entry('b', 'b.m3u8'), entry('a', NEW)]));
    await flush();
    expect(createdPlayers).toHaveLength(1);
    expect(createdPlayers[0].player.renewedWith).toEqual([NEW]);
    el.setAttribute('sources', JSON.stringify([entry('b', 'b.m3u8')]));
    await flush();
    expect(createdPlayers.map(({ source }) => source)).toEqual([OLD, 'b.m3u8']);
  });

  it('updates the poster of an entry without loading it again', async () => {
    const el = await open({ poster: 'page.jpg', sources: JSON.stringify([{ id: 'a', src: OLD, poster: 'old.jpg' }]) });
    const poster = () => el.mediaElement.getAttribute('poster');
    expect(poster()).toBe('old.jpg');
    el.setAttribute('sources', JSON.stringify([{ id: 'a', src: NEW, poster: 'new.jpg' }]));
    expect(poster()).toBe('new.jpg');
    el.setAttribute('sources', JSON.stringify([{ id: 'a', src: NEW }]));
    expect(poster()).toBe('page.jpg');
    el.removeAttribute('poster');
    el.setAttribute('sources', JSON.stringify([{ id: 'a', src: NEW, title: 'A' }]));
    expect(poster()).toBeNull();
    await flush();
    expect(createdPlayers).toHaveLength(1);
    expect(createdPlayers[0].player.renewedWith).toEqual([NEW]);
  });

  it('asks the latest hook, also one from before the element was defined', async () => {
    const tag = 'late-renewing-player';
    const el = document.createElement(tag) as LightBirdPlayerElement;
    const first = jest.fn();
    el.renewSource = first;
    el.mediaId = 'film';
    el.setAttribute('src', 'https://media.example.com/clip.mp4');
    document.body.append(el);
    register(tag);
    await flush();
    expect(Object.keys(el)).not.toContain('renewSource');
    expect(el.renewSource).toBe(first);
    const { renewSource } = createdPlayers[0].options!;
    const request = { mediaId: 'film' } as Parameters<NonNullable<typeof renewSource>>[0];
    const second = jest.fn().mockReturnValue(NEW);
    el.renewSource = second;
    expect(renewSource!(request)).toBe(NEW);
    expect(second).toHaveBeenCalledWith(request);
    expect(first).not.toHaveBeenCalled();
    el.renewSource = null;
    expect(renewSource!(request)).toBeNull();
  });
});

describe('registration', () => {
  it('defines the <lightbird-player> custom element', () => {
    expect(customElements.get('lightbird-player')).toBe(LightBirdPlayerElement);
  });

  it('register() is idempotent', () => {
    expect(() => {
      register();
      register('lightbird-player');
    }).not.toThrow();
  });

  it('register() defines a fresh subclass for an alternate tag name', () => {
    expect(() => register('my-lightbird-player')).not.toThrow();
    const ctor = customElements.get('my-lightbird-player');
    expect(ctor).toBeDefined();
    // Spec forbids reusing the same constructor under two tag names, so the
    // alternate registration must be a distinct (sub)class.
    expect(ctor).not.toBe(LightBirdPlayerElement);
  });
});

describe('shadow DOM', () => {
  it('renders a <video> element inside an open shadow root', () => {
    const el = mount();
    expect(el.shadowRoot).not.toBeNull();
    const video = el.shadowRoot!.querySelector('video');
    expect(video).toBeInstanceOf(HTMLVideoElement);
    expect(video!.getAttribute('part')).toBe('video');
    expect(el.mediaElement).toBe(video);
  });
});

describe('media attributes', () => {
  it('reflects autoplay / muted / poster onto the internal video', () => {
    const el = mount({
      autoplay: '',
      muted: '',
      poster: 'cover.jpg',
    });
    const video = el.mediaElement;
    expect(video.autoplay).toBe(true);
    expect(video.muted).toBe(true);
    expect(video.poster).toContain('cover.jpg');
  });

  it('uses the styled bar for `controls` and keeps native video controls off', () => {
    const el = mount({ controls: '' });
    // The styled bar is mounted; the native <video> controls stay disabled.
    expect(el.mediaElement.controls).toBe(false);
    expect(el.shadowRoot!.querySelector('.lb-controls')).not.toBeNull();
  });

  it('uses native video controls when `nativecontrols` is also set', () => {
    const el = mount({ controls: '', nativecontrols: '' });
    expect(el.mediaElement.controls).toBe(true);
    expect(el.shadowRoot!.querySelector('.lb-controls')).toBeNull();
  });

  it('keeps the muted property in sync with the internal video', () => {
    const el = mount();
    el.muted = true;
    expect(el.muted).toBe(true);
    expect(el.mediaElement.muted).toBe(true);
    expect(el.hasAttribute('muted')).toBe(true);
  });
});

describe('styled control bar', () => {
  it('is absent until controls are enabled', () => {
    const el = mount();
    expect(el.shadowRoot!.querySelector('.lb-controls')).toBeNull();
  });

  it('mounts when `controls` is toggled on after connection', () => {
    const el = mount();
    el.controls = true;
    expect(el.shadowRoot!.querySelector('.lb-controls')).not.toBeNull();
  });

  it('unmounts when `controls` is toggled back off', () => {
    const el = mount({ controls: '' });
    expect(el.shadowRoot!.querySelector('.lb-controls')).not.toBeNull();
    el.controls = false;
    expect(el.shadowRoot!.querySelector('.lb-controls')).toBeNull();
  });

  it('swaps to native controls when `nativecontrols` is toggled on', () => {
    const el = mount({ controls: '' });
    expect(el.shadowRoot!.querySelector('.lb-controls')).not.toBeNull();
    el.nativeControls = true;
    expect(el.shadowRoot!.querySelector('.lb-controls')).toBeNull();
    expect(el.mediaElement.controls).toBe(true);
  });

  it('renders play, mute, seek, settings and fullscreen affordances', () => {
    const el = mount({ controls: '' });
    const root = el.shadowRoot!;
    expect(root.querySelector('.lb-play')).not.toBeNull();
    expect(root.querySelector('.lb-mute')).not.toBeNull();
    expect(root.querySelector('.lb-seek')).not.toBeNull();
    expect(root.querySelector('.lb-settings')).not.toBeNull();
    expect(root.querySelector('.lb-fs')).not.toBeNull();
  });

  it('toggles play/pause when the play button is clicked', () => {
    const el = mount({ controls: '' });
    const playBtn = el.shadowRoot!.querySelector('.lb-play') as HTMLButtonElement;
    playBtn.click();
    expect(el.mediaElement.play).toHaveBeenCalled();
  });

  it('hides the CC toggle when the media has no text tracks', () => {
    // jsdom does not populate video.textTracks from appended <track> elements,
    // so we can only assert the no-tracks case here; the visible path is
    // exercised in real browsers where textTracks reflects the DOM.
    const el = mount({ controls: '' });
    const cc = el.shadowRoot!.querySelector('.lb-cc') as HTMLButtonElement;
    expect(cc.hidden).toBe(true);
  });

  it('removes the bar and its listeners on disconnect', () => {
    const el = mount({ controls: '' });
    expect(el.shadowRoot!.querySelector('.lb-controls')).not.toBeNull();
    el.remove();
    expect(el.shadowRoot!.querySelector('.lb-controls')).toBeNull();
  });
});

describe('control bar — settings menu', () => {
  it('is closed until the settings button is clicked', () => {
    const el = mount({ controls: '' });
    const menu = el.shadowRoot!.querySelector('.lb-settings-menu') as HTMLElement;
    expect(menu.dataset.open).not.toBe('1');
    (el.shadowRoot!.querySelector('.lb-settings') as HTMLButtonElement).click();
    expect(menu.dataset.open).toBe('1');
  });

  it('offers playback-speed presets and applies them', () => {
    const el = mount({ controls: '' });
    (el.shadowRoot!.querySelector('.lb-settings') as HTMLButtonElement).click();
    const items = el.shadowRoot!.querySelectorAll('.lb-settings-menu .lb-menu-item[data-speed]');
    expect(items.length).toBeGreaterThanOrEqual(5);
    const twoX = Array.from(items).find(
      (i) => (i as HTMLElement).dataset.speed === '2',
    ) as HTMLButtonElement;
    twoX.click();
    expect(el.mediaElement.playbackRate).toBe(2);
    expect(twoX.classList.contains('lb-checked')).toBe(true);
  });

  it('applies a CSS filter when a display slider changes', () => {
    const el = mount({ controls: '' });
    (el.shadowRoot!.querySelector('.lb-settings') as HTMLButtonElement).click();
    const brightness = el.shadowRoot!.querySelector(
      '.lb-settings-menu .lb-filter input',
    ) as HTMLInputElement;
    brightness.value = '150';
    brightness.dispatchEvent(new Event('input'));
    expect(el.mediaElement.style.filter).toContain('brightness(150%)');
  });

  it('resets display filters', () => {
    const el = mount({ controls: '' });
    (el.shadowRoot!.querySelector('.lb-settings') as HTMLButtonElement).click();
    const brightness = el.shadowRoot!.querySelector(
      '.lb-settings-menu .lb-filter input',
    ) as HTMLInputElement;
    brightness.value = '40';
    brightness.dispatchEvent(new Event('input'));
    expect(el.mediaElement.style.filter).toContain('brightness(40%)');
    (el.shadowRoot!.querySelector('.lb-settings-menu .lb-reset') as HTMLButtonElement).click();
    expect(el.mediaElement.style.filter).toContain('brightness(100%)');
  });

  it('keeps the bar pinned open while a menu is open', () => {
    const el = mount({ controls: '' });
    const controls = el.shadowRoot!.querySelector('.lb-controls') as HTMLElement;
    (el.shadowRoot!.querySelector('.lb-settings') as HTMLButtonElement).click();
    expect(controls.dataset.show).toBe('1');
  });

  it('names the settings dialog and toggles aria-expanded on the trigger', () => {
    const el = mount({ controls: '' });
    const settingsBtn = el.shadowRoot!.querySelector('.lb-settings') as HTMLButtonElement;
    const settingsDialog = el.shadowRoot!.querySelector('.lb-settings-menu');
    expect(settingsBtn.getAttribute('aria-haspopup')).toBe('dialog');
    expect(settingsDialog?.getAttribute('role')).toBe('dialog');
    expect(settingsDialog?.getAttribute('aria-label')).toBe('Settings');
    expect(settingsBtn.getAttribute('aria-expanded')).toBe('false');
    settingsBtn.click();
    expect(settingsBtn.getAttribute('aria-expanded')).toBe('true');
    settingsBtn.click();
    expect(settingsBtn.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('control bar — caption settings', () => {
  const cue = { startTime: 0, endTime: 9, text: 'Hello' };
  async function open(attributes: Record<string, string> = {}) {
    const el = mount({ controls: '', src: 'https://example.com/a.mp4', ...attributes });
    const track = Object.assign(new EventTarget(), { kind: 'subtitles', label: 'English', mode: 'disabled', cues: [cue], activeCues: [cue] });
    Object.defineProperty(el.mediaElement, 'textTracks', {
      value: Object.assign(new EventTarget(), { [Symbol.iterator]: () => [track][Symbol.iterator]() }),
    });
    // A new bar listens to the new list.
    el.controls = false;
    el.setAttribute('controls', attributes.controls ?? '');
    await flush();
    const root = el.shadowRoot!;
    const button = (name: string) => Array.from(root.querySelectorAll<HTMLButtonElement>('.lb-subtitle-menu button'))
      .find((item) => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
    const input = (label: string) => root.querySelector<HTMLInputElement>(`.lb-subtitle-menu [aria-label="${label}"]`)!;
    const set = (label: string, value: string) => {
      input(label).value = value;
      input(label).dispatchEvent(new Event('input'));
    };
    const choose = (name: string) => {
      button(name).click();
      el.mediaElement.textTracks.dispatchEvent(new Event('change'));
    };
    const captions = () => root.querySelector('.lb-captions')?.textContent;
    return { el, root, track, button, input, set, choose, captions };
  }

  it('shifts the timing of the subtitle that is on, and brings it back with the video', async () => {
    const first = await open();
    first.choose('English');
    first.button('Subtitle settings').click();
    expect(first.root.activeElement).toBe(first.button('Back to subtitles'));
    first.button('Show 0.5 seconds later').click();
    first.button('Show 0.5 seconds later').click();
    expect(first.input('Timing in seconds').value).toBe('1');
    expect(first.root.querySelector('.lb-caption-page [role="status"]')!.textContent).toBe('1 second later');
    first.el.remove();

    const again = await open();
    again.choose('English');
    again.button('Subtitle settings').click();
    expect(again.input('Timing in seconds').value).toBe('1');
    again.button('Reset timing').click();
    expect(again.input('Timing in seconds').value).toBe('0');
    expect(again.button('Reset timing').disabled).toBe(true);
    again.el.remove();

    const other = await open({ src: 'https://example.com/b.mp4' });
    other.choose('English');
    other.button('Subtitle settings').click();
    expect(other.input('Timing in seconds').value).toBe('0');
  });

  it('draws the captions itself once the viewer changes their look or place', async () => {
    const { el, track, button, set, choose, captions, root } = await open();
    choose('English');
    button('Subtitle settings').click();
    expect([captions(), el.mediaElement.className]).toEqual(['', '']);
    button('Yellow on black').click();
    set('Height on the screen', '40');
    expect([captions(), el.mediaElement.className, track.mode]).toEqual(['Hello', 'lb-captions-drawn', 'showing']);
    expect(root.querySelector<HTMLElement>('.lb-captions > div > div')!.style.top).toBe('60%');
    expect(button('Yellow on black').getAttribute('aria-pressed')).toBe('true');
    button('Reset position').click();
    expect(button('Reset position').disabled).toBe(true);
    button('Reset style and position').click();
    expect([captions(), el.mediaElement.className]).toEqual(['', '']);
  });

  it('goes back to the list with the focus on the way in, and starts there the next time', async () => {
    const { root, button, choose } = await open();
    choose('English');
    const cc = root.querySelector<HTMLButtonElement>('.lb-cc')!;
    cc.click();
    button('Subtitle settings').click();
    button('Back to subtitles').click();
    expect(root.activeElement).toBe(button('Subtitle settings'));
    button('Subtitle settings').click();
    cc.click();
    expect(button('English')).toBeDefined();
    expect(root.activeElement).toBe(cc);
  });

  it('leaves nothing of them behind when the controls go', async () => {
    const { el, button, choose, root } = await open();
    choose('English');
    button('Subtitle settings').click();
    button('Yellow on black').click();
    el.controls = false;
    expect([el.mediaElement.className, root.querySelector('.lb-captions'), root.querySelectorAll('style').length]).toEqual(['', null, 1]);
  });

  it('only loads them with subtitles', async () => {
    const el = mount({ controls: '', src: 'https://example.com/a.mp4' });
    await flush();
    expect(el.shadowRoot!.querySelector('.lb-captions')).toBeNull();
  });

  it('has no effect where the controls have no subtitles', async () => {
    localStorage.setItem('lightbird-captions', '{"size":150}');
    const { el, track, captions } = await open({ controls: 'play' });
    track.mode = 'showing';
    el.mediaElement.textTracks.dispatchEvent(new Event('change'));
    expect([captions(), el.mediaElement.className]).toEqual([undefined, '']);
  });
});

describe('control bar — feature allow-list', () => {
  it('renders every feature for a bare `controls` attribute', () => {
    const el = mount({ controls: '' });
    const root = el.shadowRoot!;
    expect(root.querySelector('.lb-play')).not.toBeNull();
    expect(root.querySelector('.lb-seek')).not.toBeNull();
    expect(root.querySelector('.lb-mute')).not.toBeNull();
    expect(root.querySelector('.lb-settings')).not.toBeNull();
    expect(root.querySelector('.lb-fs')).not.toBeNull();
  });

  it('renders only the allow-listed features', () => {
    const el = mount({ controls: 'play seek fullscreen' });
    const root = el.shadowRoot!;
    expect(root.querySelector('.lb-play')).not.toBeNull();
    expect(root.querySelector('.lb-seek')).not.toBeNull();
    expect(root.querySelector('.lb-fs')).not.toBeNull();
    // Excluded affordances are not in the DOM at all.
    expect(root.querySelector('.lb-mute')).toBeNull();
    expect(root.querySelector('.lb-settings')).toBeNull();
    expect(root.querySelector('.lb-volume')).toBeNull();
  });

  it('falls back to all features when the allow-list matches nothing valid', () => {
    const el = mount({ controls: 'bogus nonsense' });
    expect(el.shadowRoot!.querySelector('.lb-settings')).not.toBeNull();
  });

  it('keeps a disabled audio feature hidden even for multi-track sources', async () => {
    __setNextAudioTracks([
      { id: '0', name: 'English', lang: 'en' },
      { id: '1', name: 'Japanese', lang: 'ja' },
    ]);
    const el = mount({ controls: 'play seek fullscreen', src: 'https://cdn.example.com/stream.m3u8' });
    await flush();
    await flush();
    expect(el.shadowRoot!.querySelector('.lb-audio')).toBeNull();
  });

  it('rebuilds the bar when the allow-list changes', () => {
    const el = mount({ controls: 'play' });
    expect(el.shadowRoot!.querySelector('.lb-fs')).toBeNull();
    el.setAttribute('controls', 'play fullscreen');
    expect(el.shadowRoot!.querySelector('.lb-fs')).not.toBeNull();
  });
});

describe('control bar — playlist', () => {
  const TWO = JSON.stringify([
    { src: 'a.mp4', title: 'First' },
    { src: 'b.mp4', title: 'Second' },
  ]);

  it('shows no playlist affordances for a single entry', () => {
    const el = mount({ controls: '', sources: JSON.stringify([{ src: 'a.mp4' }]) });
    expect((el.shadowRoot!.querySelector('.lb-playlist') as HTMLButtonElement).hidden).toBe(true);
    expect((el.shadowRoot!.querySelector('.lb-prev') as HTMLButtonElement).hidden).toBe(true);
  });

  it('loads the first entry and exposes prev/next + a menu for 2+ entries', () => {
    const el = mount({ controls: '', sources: TWO });
    expect(el.mediaElement.src).toContain('a.mp4');
    const playlistBtn = el.shadowRoot!.querySelector('.lb-playlist') as HTMLButtonElement;
    expect(playlistBtn.hidden).toBe(false);
    playlistBtn.click();
    const items = el.shadowRoot!.querySelectorAll('.lb-playlist-menu .lb-menu-item');
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toBe('First');
  });

  it('disables Previous on the first entry and Next on the last', () => {
    const el = mount({ controls: '', sources: TWO });
    const prev = el.shadowRoot!.querySelector('.lb-prev') as HTMLButtonElement;
    const next = el.shadowRoot!.querySelector('.lb-next') as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(false);
    next.click();
    expect(el.mediaElement.src).toContain('b.mp4');
    expect((el.shadowRoot!.querySelector('.lb-next') as HTMLButtonElement).disabled).toBe(true);
    expect((el.shadowRoot!.querySelector('.lb-prev') as HTMLButtonElement).disabled).toBe(false);
  });

  it('selecting a playlist item loads that source', () => {
    const el = mount({ controls: '', sources: TWO });
    (el.shadowRoot!.querySelector('.lb-playlist') as HTMLButtonElement).click();
    const items = el.shadowRoot!.querySelectorAll('.lb-playlist-menu .lb-menu-item');
    (items[1] as HTMLButtonElement).click();
    expect(el.mediaElement.src).toContain('b.mp4');
  });

  it('auto-advances to the next entry when the current one ends', () => {
    const el = mount({ controls: '', sources: TWO });
    expect(el.mediaElement.src).toContain('a.mp4');
    el.mediaElement.dispatchEvent(new Event('ended'));
    expect(el.mediaElement.src).toContain('b.mp4');
  });

  it('hides playlist affordances when the feature is not allow-listed', () => {
    const el = mount({ controls: 'play seek fullscreen', sources: TWO });
    expect(el.shadowRoot!.querySelector('.lb-playlist')).toBeNull();
    // First entry still loads — playback is independent of the UI affordance.
    expect(el.mediaElement.src).toContain('a.mp4');
  });

  it('keeps the active entry poster after an unrelated attribute sync', () => {
    const sources = JSON.stringify([
      { src: 'a.mp4', title: 'First', poster: 'a.jpg' },
      { src: 'b.mp4', title: 'Second', poster: 'b.jpg' },
    ]);
    const el = mount({ controls: '', sources });
    expect(el.mediaElement.poster).toContain('a.jpg');
    // Toggling an unrelated attribute triggers syncMediaAttributes.
    el.muted = true;
    expect(el.mediaElement.poster).toContain('a.jpg');
  });
});

describe('control bar — picture-in-picture', () => {
  it('hides the PiP button when the API is unavailable', () => {
    // jsdom does not implement the PiP API, so the button stays hidden.
    const el = mount({ controls: '' });
    const pip = el.shadowRoot!.querySelector('.lb-pip') as HTMLButtonElement;
    expect(pip.hidden).toBe(true);
  });

  it('shows and wires the PiP button when the API is present', () => {
    Object.defineProperty(document, 'pictureInPictureEnabled', {
      value: true,
      configurable: true,
    });
    const requestPip = jest.fn().mockResolvedValue(undefined);
    (HTMLVideoElement.prototype as unknown as { requestPictureInPicture: unknown })
      .requestPictureInPicture = requestPip;

    try {
      const el = mount({ controls: '' });
      const pip = el.shadowRoot!.querySelector('.lb-pip') as HTMLButtonElement;
      expect(pip.hidden).toBe(false);
      pip.click();
      expect(requestPip).toHaveBeenCalled();
    } finally {
      delete (HTMLVideoElement.prototype as unknown as { requestPictureInPicture?: unknown })
        .requestPictureInPicture;
      Object.defineProperty(document, 'pictureInPictureEnabled', {
        value: false,
        configurable: true,
      });
    }
  });
});

/** The entries of a control-bar menu, as they are now. */
const menuItems = (el: LightBirdPlayerElement, menu: string): HTMLButtonElement[] =>
  Array.from(el.shadowRoot!.querySelectorAll(`.lb-${menu}-menu .lb-menu-item`));

describe('control bar — quality levels', () => {
  const LEVELS = [
    { index: 0, height: 720, bitrate: 2_500_000, name: '720p' },
    { index: 1, height: 1080, bitrate: 5_000_000, name: '1080p' },
  ];
  const labels = (el: LightBirdPlayerElement) => menuItems(el, 'quality').map((item) => item.textContent);
  const pressed = (el: LightBirdPlayerElement) =>
    menuItems(el, 'quality').filter((item) => item.getAttribute('aria-pressed') === 'true').map((item) => item.textContent);
  const button = (el: LightBirdPlayerElement) => el.shadowRoot!.querySelector('.lb-quality') as HTMLButtonElement;

  async function mountStream(levels = LEVELS, attributes: Record<string, string> = { controls: '' }) {
    __setNextQualityLevels(levels);
    const el = mount({ ...attributes, src: 'https://cdn.example.com/stream.m3u8' });
    await flush();
    await flush();
    return { el, player: createdPlayers[0].player as HLSPlayer };
  }

  it('appears when a delayed manifest brings the levels', async () => {
    const { el, player } = await mountStream([]);
    expect(button(el).hidden).toBe(true);

    player.levels = LEVELS;
    player.emitMetadataChange();

    expect(button(el).hidden).toBe(false);
    expect(labels(el)).toEqual(['Auto', '720p · 2.5 Mbps', '1080p · 5 Mbps']);
    expect(pressed(el)).toEqual(['Auto']);
  });

  it('separates the requested level from the one that is playing', async () => {
    const { el, player } = await mountStream();
    player.playingLevel = 0;
    player.emitMetadataChange();
    expect(pressed(el)).toEqual(['Auto']);
    expect(labels(el)).toEqual(['Auto', '720p · 2.5 Mbps (playing)', '1080p · 5 Mbps']);

    menuItems(el, 'quality')[2].click();
    expect(player.requestedLevel).toBe(1);
    expect(pressed(el)).toEqual(['1080p · 5 Mbps']);

    player.playingLevel = 1;
    player.emitMetadataChange();
    expect(pressed(el)).toEqual(['1080p · 5 Mbps (playing)']);

    menuItems(el, 'quality')[0].click();
    expect(player.requestedLevel).toBe(-1);
    expect(pressed(el)).toEqual(['Auto']);
  });

  it('keeps the pinned level when the audio group changes', async () => {
    const { el, player } = await mountStream();
    menuItems(el, 'quality')[2].click();

    player.audioTracks = [{ id: '0', name: 'English', lang: 'en' }, { id: '1', name: 'Japanese', lang: 'ja' }];
    player.activeAudioTrackId = '1';
    player.emitMetadataChange();
    await flush();

    expect(menuItems(el, 'audio')).toHaveLength(2);
    expect(pressed(el)).toEqual(['1080p · 5 Mbps']);
  });

  it('fills a bar that is created or rebuilt after the stream loaded', async () => {
    const { el } = await mountStream(LEVELS, {});
    el.setAttribute('controls', '');
    expect(labels(el)).toHaveLength(3);
    el.setAttribute('controls', 'play quality');
    expect(button(el).hidden).toBe(false);
    expect(labels(el)).toHaveLength(3);
  });

  it('starts again with the next source', async () => {
    const { el, player } = await mountStream();
    menuItems(el, 'quality')[2].click();

    __setNextQualityLevels(LEVELS);
    el.setAttribute('src', 'https://cdn.example.com/next.m3u8');
    expect(button(el).hidden).toBe(true);
    await flush();
    await flush();
    expect(pressed(el)).toEqual(['Auto']);

    // The previous engine no longer reaches the menu.
    player.levels = [];
    player.emitMetadataChange();
    expect(labels(el)).toHaveLength(3);
  });
});

describe('control bar — audio tracks', () => {
  it('shows no audio button for a single-track source', async () => {
    __setNextAudioTracks([{ id: '0', name: 'Default', lang: 'en' }]);
    const el = mount({ controls: '', src: 'https://cdn.example.com/stream.m3u8' });
    await flush();
    await flush();
    const audioBtn = el.shadowRoot!.querySelector('.lb-audio') as HTMLButtonElement;
    expect(audioBtn.hidden).toBe(true);
  });

  it('exposes an audio picker for a multi-track source', async () => {
    __setNextAudioTracks([
      { id: '0', name: 'English', lang: 'en' },
      { id: '1', name: 'Japanese', lang: 'ja' },
    ]);
    const el = mount({ controls: '', src: 'https://cdn.example.com/stream.m3u8' });
    await flush();
    await flush();

    const audioBtn = el.shadowRoot!.querySelector('.lb-audio') as HTMLButtonElement;
    expect(audioBtn.hidden).toBe(false);

    audioBtn.click();
    const items = el.shadowRoot!.querySelectorAll('.lb-audio-menu .lb-menu-item');
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toBe('English');
    expect(items[1].textContent).toBe('Japanese');
  });

  it('switches the core player audio track on selection', async () => {
    __setNextAudioTracks([
      { id: '0', name: 'English', lang: 'en' },
      { id: '1', name: 'Japanese', lang: 'ja' },
    ]);
    const el = mount({ controls: '', src: 'https://cdn.example.com/stream.m3u8' });
    await flush();
    await flush();

    (el.shadowRoot!.querySelector('.lb-audio') as HTMLButtonElement).click();
    const items = el.shadowRoot!.querySelectorAll('.lb-audio-menu .lb-menu-item');
    (items[1] as HTMLButtonElement).click();

    expect(createdPlayers[0].player.switchAudioTrackCalls).toContain('1');

    // Selecting rebuilds the menu, so re-query to read the new checked state.
    (el.shadowRoot!.querySelector('.lb-audio') as HTMLButtonElement).click();
    const refreshed = el.shadowRoot!.querySelectorAll('.lb-audio-menu .lb-menu-item');
    expect(refreshed[1].classList.contains('lb-checked')).toBe(true);
  });

  it('shows the track the engine selected after a metadata update', async () => {
    const tracks = ['English', 'Japanese', 'French'].map((name, i) => ({ id: String(i), name, lang: 'en' }));
    __setNextAudioTracks(tracks);
    const el = mount({ controls: '', src: 'https://cdn.example.com/stream.m3u8' });
    await flush();
    await flush();
    const checked = () => el.shadowRoot!.querySelector('.lb-audio-menu .lb-checked')?.textContent;
    const player = createdPlayers[0].player as HLSPlayer;

    menuItems(el, 'audio')[1].click();
    await flush();
    player.emitMetadataChange();
    await flush();
    expect(checked()).toBe('Japanese');

    // The next audio group has other tracks, and the engine picks its second one.
    player.audioTracks = [tracks[2], { ...tracks[1], id: '3' }];
    player.activeAudioTrackId = '3';
    player.emitMetadataChange();
    await flush();
    expect(menuItems(el, 'audio')).toHaveLength(2);
    expect(checked()).toBe('Japanese');
  });

  it('keeps the MKV audio choice when the bar is rebuilt and drops it with the source', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200, headers: new Headers(), blob: async () => new Blob(['mkv']) });
    const originalFetch = global.fetch;
    global.fetch = fetchMock as unknown as typeof fetch;
    try {
      __setNextAudioTracks([
        { id: '0', name: 'English', lang: 'en' },
        { id: '1', name: 'Japanese', lang: 'ja' },
      ]);
      const el = mount({ controls: '', src: 'https://cdn.example.com/a.mkv' });
      await flush();
      await flush();
      const checked = () => el.shadowRoot!.querySelector('.lb-audio-menu .lb-checked')?.textContent;
      expect(createdPlayers[0].player).not.toBeInstanceOf(HLSPlayer);

      menuItems(el, 'audio')[1].click();
      await flush();
      el.setAttribute('controls', 'play audio');
      await flush();
      expect(checked()).toBe('Japanese');

      el.setAttribute('src', 'https://cdn.example.com/b.mkv');
      await flush();
      await flush();
      expect(createdPlayers).toHaveLength(2);
      expect(checked()).toBe('English');
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('keeps the audio button hidden for native (non-core) sources', async () => {
    const el = mount({ controls: '', src: 'movie.mp4' });
    await flush();
    const audioBtn = el.shadowRoot!.querySelector('.lb-audio') as HTMLButtonElement;
    expect(audioBtn.hidden).toBe(true);
  });
});

describe('native source playback', () => {
  it('sets the video src directly for an MP4 and never loads core', async () => {
    const el = mount({ src: 'movie.mp4' });
    await flush();
    expect(el.mediaElement.src).toContain('movie.mp4');
    expect(createdPlayers).toHaveLength(0);
  });

  it('reloads when the src attribute changes', async () => {
    const el = mount({ src: 'first.mp4' });
    await flush();
    expect(el.mediaElement.src).toContain('first.mp4');
    el.src = 'second.webm';
    await flush();
    expect(el.mediaElement.src).toContain('second.webm');
    expect(createdPlayers).toHaveLength(0);
  });
});

describe('event forwarding', () => {
  it('re-dispatches native media events as CustomEvents with a detail snapshot', () => {
    const el = mount();
    const received: CustomEvent[] = [];
    el.addEventListener('play', (e) => received.push(e as CustomEvent));
    el.addEventListener('timeupdate', (e) => received.push(e as CustomEvent));

    el.mediaElement.dispatchEvent(new Event('play'));
    el.mediaElement.dispatchEvent(new Event('timeupdate'));

    expect(received.map((e) => e.type)).toEqual(['play', 'timeupdate']);
    expect(received[0].detail).toMatchObject({
      paused: expect.any(Boolean),
      volume: expect.any(Number),
      muted: expect.any(Boolean),
      playbackRate: expect.any(Number),
    });
  });

  it('stops forwarding events once disconnected', () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener('pause', handler);
    el.remove();
    el.mediaElement.dispatchEvent(new Event('pause'));
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('playback control', () => {
  it('delegates play() and pause() to the internal video', async () => {
    const el = mount();
    await el.play();
    el.pause();
    expect(el.mediaElement.play).toHaveBeenCalled();
    expect(el.mediaElement.pause).toHaveBeenCalled();
  });

  it('proxies volume and playbackRate to the internal video', () => {
    const el = mount();
    el.volume = 0.5;
    el.playbackRate = 1.5;
    expect(el.mediaElement.volume).toBe(0.5);
    expect(el.mediaElement.playbackRate).toBe(1.5);
  });
});

describe('subtitles', () => {
  it('renders <track> elements from the subtitles property', () => {
    const el = mount();
    el.subtitles = [
      { src: 'en.vtt', label: 'English', srclang: 'en', default: true },
      { src: 'es.vtt', label: 'Spanish', srclang: 'es' },
    ];
    const tracks = el.mediaElement.querySelectorAll('track[data-lightbird]');
    expect(tracks).toHaveLength(2);
    expect(tracks[0].getAttribute('src')).toBe('en.vtt');
    expect(tracks[0].getAttribute('label')).toBe('English');
    expect(tracks[0].getAttribute('srclang')).toBe('en');
    expect(tracks[0].hasAttribute('default')).toBe(true);
    expect(tracks[1].hasAttribute('default')).toBe(false);
  });

  it('renders <track> elements from the subtitles JSON attribute', () => {
    const el = mount({
      subtitles: JSON.stringify([{ src: 'fr.vtt', label: 'French', srclang: 'fr' }]),
    });
    const tracks = el.mediaElement.querySelectorAll('track[data-lightbird]');
    expect(tracks).toHaveLength(1);
    expect(tracks[0].getAttribute('src')).toBe('fr.vtt');
  });

  it('lets the forced subtitles of a stream back when the added file that shows is removed', async () => {
    const el = mount({ controls: '', src: 'https://cdn.example.com/stream.m3u8' });
    await flush();
    await flush();
    const player = createdPlayers[0].player as HLSPlayer;
    const switchSubtitle = jest.spyOn(player, 'switchSubtitle');
    const add = (mode: TextTrackMode) => {
      el.subtitles = [{ src: 'en.vtt', label: 'English', srclang: 'en' }];
      Object.defineProperty(el.mediaElement.querySelector('track[data-lightbird]')!, 'track', { value: { mode } });
    };

    add('disabled');
    el.subtitles = [];
    expect(switchSubtitle).not.toHaveBeenCalled();

    add('showing');
    el.subtitles = [];
    expect(switchSubtitle.mock.calls).toEqual([['-1']]);

    // A new default takes its place.
    add('showing');
    el.subtitles = [{ src: 'es.vtt', label: 'Spanish', srclang: 'es', default: true }];
    expect(switchSubtitle).toHaveBeenCalledTimes(1);
  });

  it('keeps the added file that shows when another one is added or removed', async () => {
    const textTracks = new WeakMap<object, { mode: string }>();
    const getter = jest.spyOn(HTMLTrackElement.prototype, 'track', 'get').mockImplementation(function (this: object) {
      if (!textTracks.has(this)) textTracks.set(this, { mode: 'disabled' });
      return textTracks.get(this) as unknown as TextTrack;
    });
    try {
      const el = mount({ controls: '', src: 'https://cdn.example.com/stream.m3u8' });
      await flush();
      await flush();
      const switchSubtitle = jest.spyOn(createdPlayers[0].player as HLSPlayer, 'switchSubtitle');
      const modes = () => Array.from(el.mediaElement.querySelectorAll('track'), ({ label, track }) => `${label} ${track.mode}`);
      const english = { src: 'en.vtt', label: 'English', srclang: 'en' };
      const spanish = { src: 'es.vtt', label: 'Spanish', srclang: 'es' };

      el.subtitles = [english, spanish];
      const showing = el.mediaElement.querySelectorAll('track')[1];
      showing.track.mode = 'showing';
      el.subtitles = [spanish];
      expect(modes()).toEqual(['Spanish showing']);
      expect(el.mediaElement.querySelector('track')).toBe(showing);
      el.subtitles = [english, spanish];
      expect(modes()).toEqual(['English disabled', 'Spanish showing']);
      expect(switchSubtitle).not.toHaveBeenCalled();

      el.subtitles = [english];
      expect(modes()).toEqual(['English disabled']);
      expect(switchSubtitle.mock.calls).toEqual([['-1']]);
    } finally {
      getter.mockRestore();
    }
  });

  it('lets the browser select a new file only while nothing shows', () => {
    /** As in Chromium, which leaves a track alone once its mode has changed. */
    class FakeTrack {
      configured = false;
      constructor(readonly kind = 'subtitles') {}
      private current = 'disabled';
      get mode() { return this.current; }
      set mode(mode: string) {
        if (mode !== this.current) this.configured = true;
        this.current = mode;
      }
    }
    const textTracks = new WeakMap<object, FakeTrack>();
    const getter = jest.spyOn(HTMLTrackElement.prototype, 'track', 'get').mockImplementation(function (this: object) {
      if (!textTracks.has(this)) textTracks.set(this, new FakeTrack());
      return textTracks.get(this) as unknown as TextTrack;
    });
    try {
      const el = mount({ controls: '' });
      const stream = new FakeTrack();
      const chapters = new FakeTrack('chapters');
      chapters.mode = 'showing';
      const tracks = () => Array.from(el.mediaElement.querySelectorAll('track'), ({ track }) => track as unknown as FakeTrack);
      Object.defineProperty(el.mediaElement, 'textTracks', {
        value: Object.assign(new EventTarget(), { [Symbol.iterator]: () => [chapters, stream, ...tracks()][Symbol.iterator]() }),
      });
      const english = { src: 'en.vtt', label: 'English', srclang: 'en' };
      const spanish = { src: 'es.vtt', label: 'Spanish', srclang: 'es', default: true };

      el.subtitles = [english];
      expect(tracks()).toMatchObject([{ mode: 'disabled', configured: false }]);

      // A track of the stream shows.
      el.subtitles = [];
      stream.mode = 'showing';
      el.subtitles = [english, spanish];
      expect(tracks()).toMatchObject([{ mode: 'disabled', configured: true }, { mode: 'disabled', configured: true }]);

      // The new default takes the place of the file that showed.
      el.subtitles = [english];
      stream.mode = 'disabled';
      tracks()[0].mode = 'showing';
      el.subtitles = [spanish];
      expect(tracks()).toMatchObject([{ mode: 'disabled', configured: false }]);
    } finally {
      getter.mockRestore();
    }
  });

  it('lists the subtitles inside an MKV file, and leaves styled ones to the core player', async () => {
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn()
      .mockResolvedValue({ ok: true, status: 200, headers: new Headers(), blob: async () => new Blob(['mkv']) });
    const textTracks = new WeakMap<object, { mode: string; kind: string }>();
    /** The first modes that an added file gets. */
    const configured: string[] = [];
    const getter = jest.spyOn(HTMLTrackElement.prototype, 'track', 'get').mockImplementation(function (this: object) {
      if (!textTracks.has(this)) {
        let mode = 'disabled';
        const added = (this as unknown as HTMLElement).dataset.mkvId === undefined;
        textTracks.set(this, {
          kind: 'subtitles',
          get mode() { return mode; },
          set mode(value) {
            if (added && configured.length < 2) configured.push(value);
            mode = value;
          },
        });
      }
      return textTracks.get(this) as unknown as TextTrack;
    });
    try {
      __setNextSubtitles([
        { id: '0', name: 'English', lang: 'eng', type: 'embedded' },
        { id: '1', name: 'Signs', lang: 'jpn', type: 'embedded', format: 'ass' },
        { id: '2', name: 'Old pictures', lang: 'eng', type: 'embedded', supported: false },
        { id: '3', name: 'Blu-ray', lang: 'eng', type: 'embedded', picture: true },
      ]);
      const el = mount({ controls: '', src: 'https://cdn.example.com/a.mkv' });
      await flush();
      await flush();
      const canvas = el.shadowRoot!.querySelector('canvas.lb-styled-subtitles');
      expect(canvas).not.toBeNull();
      expect(createdPlayers[0].player.subtitleCanvas).toBe(canvas);
      const switchSubtitle = jest.spyOn(createdPlayers[0].player, 'switchSubtitle');
      const items = () => Array.from(el.shadowRoot!.querySelectorAll<HTMLButtonElement>('.lb-menu-item'));
      const item = (name: string) => items().find(({ textContent }) => textContent === name);
      const modes = () => Array.from(el.mediaElement.querySelectorAll<HTMLTrackElement>('track[data-mkv-id]'),
        ({ dataset, track }) => `${dataset.mkvId} ${track.mode}`);
      expect(item('Old pictures')).toBeUndefined();

      item('English')!.click();
      await flush();
      expect(modes()).toEqual(['0 showing']);
      item('Signs')!.click();
      await flush();
      expect(modes()).toEqual(['0 disabled', '1 hidden']);
      expect(item('Signs')!.classList).toContain('lb-checked');
      expect(items().filter(({ textContent }) => textContent === 'Signs')).toHaveLength(1);
      // The styled one is drawn from a hidden track, and still the only one that shows.
      el.subtitles = [{ src: 'es.vtt', label: 'Spanish', srclang: 'es', default: true }];
      expect(configured).toEqual(['hidden', 'disabled']);
      item('Off')!.click();
      await flush();
      expect(modes()).toEqual(['0 disabled', '1 disabled']);
      expect(switchSubtitle.mock.calls).toEqual([['0'], ['1'], ['-1']]);

      // The viewer can have the text of styled ones in their own style.
      item('Signs')!.click();
      await flush();
      const openSettings = () => {
        Array.from(el.shadowRoot!.querySelectorAll('button')).find(({ textContent }) => textContent === 'Subtitle settings')!.click();
        return {
          replace: el.shadowRoot!.querySelector<HTMLInputElement>('.lb-caption-restyle input')!, look: item('Yellow on black')!,
          back: el.shadowRoot!.querySelector<HTMLElement>('[aria-label="Back to subtitles"]')!,
        };
      };
      const { replace, look, back } = openSettings();
      expect(look.matches(':disabled')).toBe(true);
      replace.click();
      expect(look.matches(':disabled')).toBe(false);
      expect(modes()).toEqual(['0 disabled', '1 showing']);
      expect(createdPlayers[0].player.subtitleCanvas).toBeNull();
      // Pictures have no text to show in another style.
      back.click();
      item('Blu-ray')!.click();
      await flush();
      expect(modes()).toEqual(['0 disabled', '1 disabled', '3 hidden']);
      expect(createdPlayers[0].player.subtitleCanvas).toBe(canvas);
      const ofPictures = openSettings();
      expect(ofPictures.look.matches(':disabled')).toBe(true);
      expect(ofPictures.replace.closest('label')!.hidden).toBe(true);
      ofPictures.back.click();
      item('Signs')!.click();
      await flush();
      expect(createdPlayers[0].player.subtitleCanvas).toBeNull();
      openSettings().replace.click();
      expect(modes()).toEqual(['0 disabled', '1 hidden', '3 disabled']);
      expect(createdPlayers[0].player.subtitleCanvas).toBe(canvas);

      __setNextSubtitles([]);
      el.src = 'https://cdn.example.com/b.mkv';
      await flush();
      await flush();
      expect(item('English')).toBeUndefined();
    } finally {
      getter.mockRestore();
    }
  });

  it('ignores a malformed subtitles attribute', () => {
    const el = mount({ subtitles: 'not json' });
    expect(el.mediaElement.querySelectorAll('track[data-lightbird]')).toHaveLength(0);
    expect(el.subtitles).toEqual([]);
  });

  it('emits an error event when an SRT subtitle fetch returns a non-2xx response', async () => {
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'oops',
    });
    const el = mount();
    const errors: CustomEvent[] = [];
    el.addEventListener('error', (e) => errors.push(e as CustomEvent));
    el.subtitles = [{ src: 'broken.srt', label: 'English', srclang: 'en' }];
    await flush();
    await flush();
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].detail.error).toContain('500');
  });
});

describe('core-routed sources', () => {
  it('lazy-loads core and creates a player for an HLS .m3u8 url', async () => {
    const el = mount({ src: 'https://cdn.example.com/stream.m3u8' });
    await flush();
    expect(createdPlayers).toHaveLength(1);
    expect(createdPlayers[0].source).toBe('https://cdn.example.com/stream.m3u8');
    expect(createdPlayers[0].player.initializedWith).toBe(el.mediaElement);
  });

  it('fetches an MKV url into a File when the server ignores ranges', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      blob: async () => new Blob(['mkv-bytes'], { type: 'video/x-matroska' }),
    });
    (global as unknown as { fetch: jest.Mock }).fetch = fetchMock;

    const el = mount({ src: 'https://cdn.example.com/movie.mkv' });
    await flush();
    await flush();

    expect(fetchMock).toHaveBeenCalledWith('https://cdn.example.com/movie.mkv', {
      headers: { Range: 'bytes=0-524287' }, signal: expect.any(AbortSignal),
    });
    expect(createdPlayers).toHaveLength(1);
    const { source } = createdPlayers[0];
    expect(source).toBeInstanceOf(File);
    expect((source as File).name).toBe('movie.mkv');
    expect(el).toBeDefined();
  });

  it.each(['replace', 'disconnect', 'clear'])('aborts an MKV body read on %s', async (action) => {
    const finishReads: (() => void)[] = [];
    const fetchMock = jest.fn((_src: string, _options: { signal: AbortSignal }) =>
      Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        blob: () => new Promise<Blob>((resolve) => {
          finishReads.push(() => resolve(new Blob(['mkv-bytes'])));
        }),
      }),
    );
    (global as unknown as { fetch: jest.Mock }).fetch = fetchMock;
    const el = mount({ src: 'https://cdn.example.com/a.mkv' });
    const onError = jest.fn();
    el.addEventListener('error', onError);
    await flush();
    el.src = 'https://cdn.example.com/b.mkv';
    await flush();

    if (action === 'replace') el.src = 'https://cdn.example.com/c.mp4';
    else if (action === 'disconnect') el.remove();
    else el.removeAttribute('src');

    expect(fetchMock.mock.calls.map(([, { signal }]) => signal.aborted)).toEqual([true, true]);
    finishReads.reverse().forEach((finish) => finish());
    await flush();

    expect(createdPlayers).toHaveLength(0);
    expect(onError).not.toHaveBeenCalled();
    expect(el.mediaElement.getAttribute('src')).toBe(
      action === 'replace' ? 'https://cdn.example.com/c.mp4' : null,
    );
  });

  it('destroys a core player before its initialization completes', async () => {
    let finishInitialization: () => void = () => {};
    const initialize = jest.spyOn(MockVideoPlayer.prototype, 'initialize').mockImplementationOnce(
      () => new Promise((resolve) => {
        finishInitialization = () => resolve({ url: 'https://cdn.example.com/old.m3u8' });
      }),
    );
    try {
      const el = mount({ src: 'https://cdn.example.com/old.m3u8' });
      await flush();
      const destroy = jest.spyOn(createdPlayers[0].player, 'destroy');
      el.src = 'https://cdn.example.com/current.mp4';
      expect(destroy).toHaveBeenCalledTimes(1);

      finishInitialization();
      await flush();
      expect(destroy).toHaveBeenCalledTimes(1);
      expect(el.mediaElement.src).toBe('https://cdn.example.com/current.mp4');
    } finally {
      initialize.mockRestore();
    }
  });

  it('destroys the core player when the element is disconnected', async () => {
    const el = mount({ src: 'https://cdn.example.com/stream.m3u8' });
    await flush();
    expect(createdPlayers).toHaveLength(1);
    el.remove();
    expect(createdPlayers[0].player.destroyed).toBe(true);
  });

  it('emits an error event when an MKV fetch fails', async () => {
    (global as unknown as { fetch: jest.Mock }).fetch = jest
      .fn()
      .mockResolvedValue({ ok: false, status: 404 });

    const el = mount();
    const errors: CustomEvent[] = [];
    el.addEventListener('error', (e) => errors.push(e as CustomEvent));
    el.src = 'https://cdn.example.com/missing.mkv';
    await flush();
    await flush();

    expect(errors).toHaveLength(1);
    expect(errors[0].detail.error).toContain('404');
    expect(errors[0].detail.playbackError).toMatchObject({
      code: 'unavailable', stage: 'source', backend: 'mkv', httpStatus: 404, retryable: true,
    });
    expect(JSON.stringify(errors[0].detail)).not.toContain('https://');
    const retry = el.shadowRoot!.querySelector<HTMLButtonElement>('[part="retry"]')!;
    expect(retry.hidden).toBe(false);
    retry.click();
    await flush();
    await flush();
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(global.fetch).toHaveBeenLastCalledWith(el.src, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    el.src = 'https://cdn.example.com/new.mp4';
    expect(retry.hidden).toBe(true);
  });
});

describe('control bar — accessibility', () => {
  it('keeps the check mark on a selected menu item out of its name', () => {
    const el = mount({ controls: '' });
    const css = Array.from(el.shadowRoot!.querySelectorAll('style'))
      .map((style) => style.textContent)
      .join('\n');
    // Generated content is read as part of the name unless it has empty alt text.
    expect(css).toMatch(/\.lb-checked::before\s*\{[^}]*content:\s*"✓"\s*\/\s*""/);
  });

  it('speaks the volume as a percentage and follows the media element', () => {
    const el = mount({ controls: '' });
    const volume = el.shadowRoot!.querySelector('.lb-volume') as HTMLInputElement;
    expect(volume.getAttribute('aria-valuetext')).toBe('100%');
    el.mediaElement.volume = 0.35;
    el.mediaElement.dispatchEvent(new Event('volumechange'));
    expect(volume.getAttribute('aria-valuetext')).toBe('35%');
    el.mediaElement.muted = true;
    el.mediaElement.dispatchEvent(new Event('volumechange'));
    expect(volume.getAttribute('aria-valuetext')).toBe('0%');
  });

  it('speaks display filter values with their units', () => {
    const el = mount({ controls: '' });
    (el.shadowRoot!.querySelector('.lb-settings') as HTMLButtonElement).click();
    const brightness = el.shadowRoot!.querySelector(
      '.lb-settings-menu input[aria-label="Brightness"]',
    ) as HTMLInputElement;
    const hue = el.shadowRoot!.querySelector(
      '.lb-settings-menu input[aria-label="Hue"]',
    ) as HTMLInputElement;
    expect(brightness.getAttribute('aria-valuetext')).toBe('100%');
    expect(hue.getAttribute('aria-valuetext')).toBe('0 degrees');
    hue.value = '90';
    hue.dispatchEvent(new Event('input'));
    expect(hue.getAttribute('aria-valuetext')).toBe('90 degrees');
    (el.shadowRoot!.querySelector('.lb-settings-menu .lb-reset') as HTMLButtonElement).click();
    expect(hue.getAttribute('aria-valuetext')).toBe('0 degrees');
  });

  it('exposes picture-in-picture as a pressed toggle', () => {
    Object.defineProperty(document, 'pictureInPictureEnabled', { value: true, configurable: true });
    (HTMLVideoElement.prototype as unknown as { requestPictureInPicture: unknown })
      .requestPictureInPicture = jest.fn().mockResolvedValue(undefined);

    try {
      const exitPip = jest.fn().mockResolvedValue(undefined);
      (document as unknown as { exitPictureInPicture: unknown }).exitPictureInPicture = exitPip;
      const el = mount({ controls: '' });
      const pip = el.shadowRoot!.querySelector('.lb-pip') as HTMLButtonElement;
      expect(pip.getAttribute('aria-pressed')).toBe('false');
      // As in a browser: the document reports the host, never the inner video.
      Object.defineProperty(document, 'pictureInPictureElement', { value: el, configurable: true });
      el.mediaElement.dispatchEvent(new Event('enterpictureinpicture'));
      expect(pip.getAttribute('aria-pressed')).toBe('true');
      expect(pip.classList.contains('lb-active')).toBe(true);
      pip.click();
      expect(exitPip).toHaveBeenCalledTimes(1);
      el.mediaElement.dispatchEvent(new Event('leavepictureinpicture'));
      expect(pip.getAttribute('aria-pressed')).toBe('false');
    } finally {
      delete (document as unknown as { exitPictureInPicture?: unknown }).exitPictureInPicture;
      delete (HTMLVideoElement.prototype as unknown as { requestPictureInPicture?: unknown })
        .requestPictureInPicture;
      Object.defineProperty(document, 'pictureInPictureElement', { value: null, configurable: true });
      Object.defineProperty(document, 'pictureInPictureEnabled', { value: false, configurable: true });
    }
  });

  it('keeps focus on the play button when playback starts', () => {
    const el = mount({ controls: '' });
    const play = el.shadowRoot!.querySelector('.lb-play') as HTMLButtonElement;
    play.focus();
    Object.defineProperty(el.mediaElement, 'paused', { value: false, configurable: true });
    el.mediaElement.dispatchEvent(new Event('play'));
    expect(play.getAttribute('aria-label')).toBe('Pause');
    expect(el.shadowRoot!.activeElement).toBe(play);
  });

  describe('keyboard seeking', () => {
    /** jsdom plays no media, so the test supplies the clock the bar reads. */
    function mountWithMedia(duration: number, currentTime = 0) {
      const el = mount({ controls: '' });
      const video = el.mediaElement;
      Object.defineProperty(video, 'duration', { value: duration, configurable: true });
      Object.defineProperty(video, 'currentTime', {
        value: currentTime,
        writable: true,
        configurable: true,
      });
      video.dispatchEvent(new Event('durationchange'));
      const seek = el.shadowRoot!.querySelector('.lb-seek') as HTMLInputElement;
      return { el, video, seek };
    }

    function press(target: HTMLElement, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      return event;
    }

    it('seeks 5 seconds per arrow key and 30 with Shift', () => {
      const { video, seek } = mountWithMedia(600, 100);
      const steps: Array<[string, KeyboardEventInit, number]> = [
        ['ArrowRight', {}, 105],
        ['ArrowUp', {}, 110],
        ['ArrowLeft', {}, 105],
        ['ArrowDown', {}, 100],
        ['ArrowRight', { shiftKey: true }, 130],
        ['ArrowUp', { shiftKey: true }, 160],
        ['ArrowLeft', { shiftKey: true }, 130],
        ['ArrowDown', { shiftKey: true }, 100],
      ];
      for (const [key, init, expected] of steps) {
        const event = press(seek, key, init);
        expect(video.currentTime).toBe(expected);
        // The range's own step must not run on top of the seek.
        expect(event.defaultPrevented).toBe(true);
      }
    });

    it('seeks 60 seconds with Page Up and Page Down', () => {
      const { video, seek } = mountWithMedia(600, 100);
      expect(press(seek, 'PageUp').defaultPrevented).toBe(true);
      expect(video.currentTime).toBe(160);
      expect(press(seek, 'PageDown').defaultPrevented).toBe(true);
      expect(video.currentTime).toBe(100);
    });

    it('moves to the start and the end with Home and End', () => {
      const { video, seek } = mountWithMedia(600, 100);
      expect(press(seek, 'End').defaultPrevented).toBe(true);
      expect(video.currentTime).toBe(600);
      expect(press(seek, 'Home').defaultPrevented).toBe(true);
      expect(video.currentTime).toBe(0);
    });

    it('stays inside the media and reports the new position at once', () => {
      const { el, video, seek } = mountWithMedia(8);
      const time = el.shadowRoot!.querySelector('.lb-time') as HTMLElement;
      press(seek, 'ArrowRight');
      expect(video.currentTime).toBe(5);
      expect(seek.value).toBe('5');
      expect(seek.getAttribute('aria-valuetext')).toBe('0:05 of 0:08');
      expect(time.textContent).toBe('0:05 / 0:08');
      press(seek, 'ArrowRight', { shiftKey: true });
      expect(video.currentTime).toBe(8);
      expect(seek.getAttribute('aria-valuetext')).toBe('0:08 of 0:08');
      press(seek, 'PageDown');
      expect(video.currentTime).toBe(0);
      expect(seek.getAttribute('aria-valuetext')).toBe('0:00 of 0:08');
    });

    it('takes over from an unfinished pointer scrub', () => {
      const { video, seek } = mountWithMedia(600, 100);
      seek.dispatchEvent(new Event('pointerdown'));
      seek.value = '300';
      seek.dispatchEvent(new Event('input'));
      press(seek, 'ArrowRight');
      expect(video.currentTime).toBe(105);
      // The slider follows the media again instead of the abandoned drag.
      expect(seek.value).toBe('105');
    });

    it('leaves other keys and modified keys to the browser', () => {
      const { video, seek } = mountWithMedia(600, 100);
      const untouched: Array<[string, KeyboardEventInit]> = [
        ['Tab', {}],
        ['a', {}],
        ['ArrowRight', { ctrlKey: true }],
        ['ArrowLeft', { altKey: true }],
        ['Home', { metaKey: true }],
      ];
      for (const [key, init] of untouched) {
        expect(press(seek, key, init).defaultPrevented).toBe(false);
        expect(video.currentTime).toBe(100);
      }
    });

    it('does nothing until the media has a known, finite length', () => {
      for (const duration of [NaN, Infinity, 0]) {
        const { video, seek } = mountWithMedia(duration, 3);
        expect(press(seek, 'ArrowRight').defaultPrevented).toBe(false);
        expect(press(seek, 'End').defaultPrevented).toBe(false);
        expect(video.currentTime).toBe(3);
      }
    });
  });

  it('gives every control button an accessible name and hides its icon', () => {
    const el = mount({
      controls: '',
      sources: JSON.stringify([{ src: 'a.mp4', title: 'A' }, { src: 'b.mp4', title: 'B' }]),
    });
    const buttons = el.shadowRoot!.querySelectorAll<HTMLButtonElement>('.lb-row .lb-btn');
    expect(buttons.length).toBeGreaterThan(5);
    for (const button of buttons) {
      expect(button.getAttribute('aria-label')).toBeTruthy();
      expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    }
  });
});

describe('playback warnings', () => {
  const WARNING = { code: 'audio_unsupported' as const, message: 'This browser cannot play the DTS audio.', codec: 'dts' };
  const noticeOf = (el: LightBirdPlayerElement) => el.shadowRoot!.querySelector<HTMLElement>('[part="notice"]')!;

  async function mountPlaying() {
    const el = mount({ src: 'https://cdn.example.com/live.m3u8' });
    await flush();
    return { el, notice: noticeOf(el), player: createdPlayers.at(-1)!.player };
  }

  it('shows the message in a live region, without an error, until the problem is gone', async () => {
    const { el, notice, player } = await mountPlaying();
    const onError = jest.fn();
    el.addEventListener('error', onError);
    expect(notice.hidden).toBe(true);
    expect(notice.closest('[role="status"]')).not.toBeNull();

    player.emitWarning(WARNING);
    expect(notice.hidden).toBe(false);
    expect(notice.querySelector('p')!.textContent).toBe(WARNING.message);
    // The message must survive the events of a video that plays on.
    el.mediaElement.dispatchEvent(new Event('loadeddata'));
    expect(notice.hidden).toBe(false);
    expect(player.destroyed).toBe(false);
    expect(onError).not.toHaveBeenCalled();

    player.emitWarning(null);
    expect(notice.hidden).toBe(true);
  });

  describe('of a file that the browser plays', () => {
    const watched = jest.mocked(watchPlaybackWarnings);
    const play = (src = '/film.mp4') => {
      const el = mount({ src });
      const video = el.mediaElement;
      video.currentTime = 3;
      const fire = async (type: string) => {
        video.dispatchEvent(new Event(type));
        await flush();
      };
      return { el, video, notice: noticeOf(el), fire };
    };
    beforeEach(() => { watched.mockClear(); });

    it('loads the checks when the video has to wait, and shows what they find', async () => {
      const { el, video, notice, fire } = play();
      await fire('timeupdate');
      expect(watched).not.toHaveBeenCalled();
      await fire('waiting');
      await fire('waiting');
      expect(watched).toHaveBeenCalledTimes(1);
      const [target, report, { network, signal }] = watched.mock.lastCall!;
      expect([target, network, signal.aborted]).toEqual([video, true, false]);
      report(WARNING);
      expect(notice.hidden).toBe(false);
      expect(createdPlayers).toHaveLength(0);

      el.src = '/next.mp4';
      expect(signal.aborted).toBe(true);
      await fire('waiting');
      expect(watched).toHaveBeenCalledTimes(2);
    });

    it('takes no notice of the waits of a start and of a seek', async () => {
      const { video, fire } = play();
      video.currentTime = 0;
      await fire('waiting');
      video.currentTime = 9;
      Object.defineProperty(video, 'seeking', { value: true });
      await fire('waiting');
      expect(watched).not.toHaveBeenCalled();
    });

    it('loads the checks when the video loses many frames', async () => {
      const { video, fire } = play();
      let droppedVideoFrames = 5;
      video.getVideoPlaybackQuality = () => ({ droppedVideoFrames, totalVideoFrames: 400, corruptedVideoFrames: 0, creationTime: 0 });
      await fire('timeupdate');
      expect(watched).not.toHaveBeenCalled();
      droppedVideoFrames = 40;
      await fire('timeupdate');
      expect(watched).toHaveBeenCalledTimes(1);
    });
  });

  it('can be dismissed', async () => {
    const { notice, player } = await mountPlaying();
    player.emitWarning(WARNING);
    notice.querySelector('button')!.click();
    expect(notice.hidden).toBe(true);
  });
});

describe('asset-base', () => {
  const open = async (attributes: Record<string, string>) => {
    configureLightBird.mockClear();
    const el = document.createElement('lightbird-player');
    Object.entries({ src: 'https://cdn.example.com/live.m3u8', ...attributes }).forEach(([name, value]) => el.setAttribute(name, value));
    document.body.append(el);
    await new Promise((resolve) => setTimeout(resolve, 20));
    el.remove();
    return { el, calls: configureLightBird.mock.calls };
  };

  it('sets the folder of the engine before a source that needs it', async () => {
    const { el, calls } = await open({ 'asset-base': '/player/engine' });
    expect(calls).toEqual([[{ assetBase: '/player/engine' }]]);
    expect(el.assetBase).toBe('/player/engine');
    el.assetBase = '';
    expect(el.hasAttribute('asset-base')).toBe(false);
  });

  it('counts for the next player that needs the engine when it was set on an MP4', async () => {
    expect((await open({ src: 'https://cdn.example.com/a.mp4', 'asset-base': '/player/engine' })).calls).toEqual([]);
    expect((await open({})).calls).toEqual([[{ assetBase: '/player/engine' }]]);
    // Only once: what the page sets itself afterwards has to stay.
    expect((await open({})).calls).toEqual([]);
  });

  it('leaves the setting of the page alone without it', async () => {
    expect((await open({})).calls).toEqual([]);
  });
});

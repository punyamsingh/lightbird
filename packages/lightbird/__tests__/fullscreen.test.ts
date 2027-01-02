import { FullscreenController, type FullscreenControllerOptions } from '../src/fullscreen';

type SafariVideo = HTMLVideoElement & { webkitDisplayingFullscreen?: boolean; webkitEnterFullscreen?: jest.Mock; webkitExitFullscreen?: jest.Mock };

let container: HTMLDivElement;
let button: HTMLButtonElement;
let video: SafariVideo;
let controller: FullscreenController;
const onChange = jest.fn();
const settle = () => new Promise(process.nextTick);

/** What the browser does when an element enters fullscreen, or with null when it leaves. */
function browserShows(element: Element | null) {
  Object.defineProperty(document, 'fullscreenElement', { value: element, configurable: true });
  document.dispatchEvent(new Event('fullscreenchange'));
}
const escape = (target: EventTarget = document) => {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
};
function create(options: Partial<FullscreenControllerOptions> = {}) {
  controller = new FullscreenController({ container, video, onChange, ...options });
}

beforeEach(() => {
  onChange.mockClear();
  document.body.innerHTML = '<div><video></video><button>Fullscreen</button></div>';
  container = document.querySelector('div')!;
  button = document.querySelector('button')!;
  video = document.querySelector('video')!;
  container.requestFullscreen = jest.fn(async () => browserShows(container));
  document.exitFullscreen = jest.fn(async () => browserShows(null));
});
afterEach(() => {
  controller.destroy();
  Reflect.deleteProperty(document, 'fullscreenElement');
  jest.restoreAllMocks();
});

describe('fullscreen of the browser', () => {
  it('enters and leaves, and tells about each change once', async () => {
    create();
    controller.toggle();
    await settle();
    expect(controller.isFullscreen).toBe(true);
    controller.toggle();
    await settle();
    expect(controller.isFullscreen).toBe(false);
    expect(onChange.mock.calls).toEqual([[true], [false]]);
  });

  it('returns the focus that got lost on the way out, and takes none that the page has moved', async () => {
    create();
    button.focus();
    controller.toggle();
    await settle();
    button.blur();
    browserShows(null);
    expect(document.activeElement).toBe(button);

    controller.toggle();
    await settle();
    const other = document.body.appendChild(document.createElement('button'));
    other.focus();
    browserShows(null);
    expect(document.activeElement).toBe(other);
  });

  it('changes nothing when the request is refused, and works the next time', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.mocked(container.requestFullscreen).mockRejectedValueOnce(new TypeError('Permissions check failed'));
    create();
    button.focus();
    controller.toggle();
    await settle();
    expect(controller.isFullscreen).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(button);
    controller.toggle();
    await settle();
    expect(controller.isFullscreen).toBe(true);
  });

  it('knows an element of a shadow tree, whose document only names the host', () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = host.attachShadow({ mode: 'open' });
    root.append(container);
    create();
    Object.defineProperty(root, 'fullscreenElement', { value: container, configurable: true });
    browserShows(host);
    expect(controller.isFullscreen).toBe(true);
  });
});

it('returns the focus to where it was last, not to where a refused or slow request began', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const other = container.appendChild(document.createElement('button'));
  const leave = () => { (document.activeElement as HTMLElement).blur(); controller.report(false); };
  jest.mocked(container.requestFullscreen).mockRejectedValueOnce(new TypeError('Permissions check failed'));
  create();
  button.focus();
  controller.toggle();
  await settle();
  other.focus();
  controller.report(true);
  leave();
  expect(document.activeElement).toBe(other);

  // Nothing had the focus this time.
  jest.mocked(container.requestFullscreen).mockRejectedValueOnce(new TypeError('Permissions check failed'));
  button.focus();
  controller.toggle();
  await settle();
  button.blur();
  controller.report(true);
  controller.report(false);
  expect(document.activeElement).toBe(document.body);
});

describe('fullscreen of a video, as on an iPhone', () => {
  beforeEach(() => {
    Object.assign(container, { requestFullscreen: undefined });
    video.webkitEnterFullscreen = jest.fn(() => { video.webkitDisplayingFullscreen = true; video.dispatchEvent(new Event('webkitbeginfullscreen')); });
    video.webkitExitFullscreen = jest.fn(() => { video.webkitDisplayingFullscreen = false; video.dispatchEvent(new Event('webkitendfullscreen')); });
  });

  it('enters and leaves', () => {
    create();
    expect(controller.isSupported).toBe(true);
    controller.toggle();
    expect(controller.isFullscreen).toBe(true);
    controller.toggle();
    expect(controller.isFullscreen).toBe(false);
  });

  it('returns the focus after the viewer closes it', () => {
    create();
    button.focus();
    controller.toggle();
    button.blur();
    video.webkitExitFullscreen!();
    expect(document.activeElement).toBe(button);
  });

  it('takes the place of a request that is refused for the player', async () => {
    container.requestFullscreen = jest.fn().mockRejectedValue(new Error('unsupported'));
    create();
    controller.toggle();
    await settle();
    expect(controller.isFullscreen).toBe(true);
  });
});

describe('fullscreen of the page', () => {
  it('leaves each change to the page, and waits for its report', () => {
    const onRequest = jest.fn(() => true);
    create({ onRequest });
    controller.toggle();
    expect(onRequest).toHaveBeenLastCalledWith(true);
    expect(container.requestFullscreen).not.toHaveBeenCalled();
    expect(controller.isFullscreen).toBe(false);

    controller.report(true);
    controller.report(true);
    expect(controller.isFullscreen).toBe(true);
    controller.toggle();
    expect(onRequest).toHaveBeenLastCalledWith(false);
    expect(controller.isFullscreen).toBe(true);
    controller.report(false);
    expect(onChange.mock.calls).toEqual([[true], [false]]);
  });

  it('uses the browser when the page lets a request pass', async () => {
    create({ onRequest: () => false });
    controller.toggle();
    await settle();
    expect(container.requestFullscreen).toHaveBeenCalledTimes(1);
  });

  it('asks to leave on Escape, unless a menu or the browser has used the key', () => {
    const onRequest = jest.fn(() => true);
    create({ onRequest });
    escape();
    expect(onRequest).not.toHaveBeenCalled();
    controller.report(true);
    button.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
    escape(button);
    expect(onRequest).not.toHaveBeenCalled();
    browserShows(document.body);
    escape();
    expect(onRequest).not.toHaveBeenCalled();
    browserShows(null);
    expect(escape().defaultPrevented).toBe(true);
    expect(onRequest.mock.calls).toEqual([[false]]);
    controller.report(false);
    escape();
    expect(onRequest).toHaveBeenCalledTimes(1);
  });

  it('returns the focus when the page reports that it is over', () => {
    create({ onRequest: () => true });
    button.focus();
    controller.toggle();
    controller.report(true);
    button.blur();
    controller.report(false);
    expect(document.activeElement).toBe(button);
  });
});

it('hears nothing more once it is destroyed', () => {
  const onRequest = jest.fn(() => true);
  create({ onRequest });
  controller.report(true);
  controller.destroy();
  onChange.mockClear();
  escape();
  browserShows(container);
  controller.report(false);
  expect(onRequest).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
});

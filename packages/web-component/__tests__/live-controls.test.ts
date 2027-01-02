import type { LiveWindow } from '@lightbird/core';
import { createControlBar, type ControlBar } from '../src/controls';

const LIVE: LiveWindow = { kind: 'live', start: 100, edge: 225, target: 223, canSeek: true };
/** An event keeps its beginning, so a viewer can really be at zero. */
const EVENT: LiveWindow = { kind: 'event', start: 0, edge: 125, target: 123, canSeek: true };

interface Place { currentTime: number; readyState: number }

let bar: ControlBar;
let video: HTMLVideoElement;

function open(live: LiveWindow, place: Partial<Place> = {}): void {
  video = document.createElement('video');
  move({ currentTime: 0, readyState: 0, ...place });
  const host = document.createElement('div');
  bar = createControlBar(video, host, { isFullscreen: false, toggle: async () => {} });
  host.append(bar.element);
  document.body.append(host);
  bar.setLiveControls({ read: () => live, seek: () => {} });
}

/** Puts the element somewhere, and says so with an event if one is given. */
function move(place: Partial<Place>, event?: string): void {
  for (const [name, value] of Object.entries(place)) {
    Object.defineProperty(video, name, { value, configurable: true });
  }
  if (event) video.dispatchEvent(new Event(event));
}

function find(selector: string): HTMLElement {
  const element = bar.element.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`no ${selector}`);
  return element;
}

const shown = () => ({
  button: !find('.lb-go-live').hidden,
  time: find('.lb-time').textContent,
  slider: find('.lb-seek').getAttribute('aria-valuetext'),
});
const AT_LIVE = { button: false, time: 'LIVE', slider: 'LIVE' };
const behind = (seconds: number) => ({
  button: true, time: `${seconds}s behind live`, slider: `${seconds} seconds behind live`,
});

afterEach(() => {
  bar.destroy();
  document.body.replaceChildren();
});

describe('the control bar while a live stream opens', () => {
  it.each([['a live stream', LIVE], ['an event', EVENT]])('offers nothing before %s has a position', (_, live) => {
    open(live, { readyState: 1 });
    expect(shown()).toEqual(AT_LIVE);
    expect(find('.lb-seek')).toHaveValue(String(live.target));
    move({ currentTime: live.target, readyState: 4 }, 'timeupdate');
    expect(shown()).toEqual(AT_LIVE);
  });

  it('offers nothing at a position that the engine still corrects', () => {
    open(LIVE, { currentTime: 215, readyState: 1 });
    expect(shown()).toEqual(AT_LIVE);
  });

  it('forgets the position of the source before', () => {
    open(LIVE, { currentTime: 50, readyState: 4 });
    expect(shown()).toEqual(behind(175));
    move({ currentTime: 0, readyState: 0 }, 'emptied');
    bar.update();
    expect(shown()).toEqual(AT_LIVE);
  });
});

describe('the control bar of a viewer who is behind', () => {
  it('offers to go live once a slow start turns out to be behind', () => {
    open(LIVE, { currentTime: 205, readyState: 1 });
    expect(shown()).toEqual(AT_LIVE);
    move({ readyState: 4 }, 'timeupdate');
    expect(shown()).toEqual(behind(20));
  });

  it('offers to go live after a pause before the first frame', () => {
    // The engine has put the element in its place, and the stream went on without it.
    open({ ...LIVE, start: 130, edge: 255, target: 253 }, { currentTime: 223, readyState: 4 });
    expect(shown()).toEqual(behind(32));
  });

  it('offers to go live when the window has left the viewer behind', () => {
    open(LIVE, { currentTime: 60, readyState: 2 });
    expect(shown()).toEqual(behind(165));
  });

  it('offers to go live as soon as a paused event shows its beginning', () => {
    open(EVENT, { readyState: 1 });
    expect(shown()).toEqual(AT_LIVE);
    move({ readyState: 2 }, 'loadeddata');
    expect(shown()).toEqual(behind(125));
  });

  it('keeps the offer while a seek waits for data', () => {
    open(EVENT, { currentTime: 123, readyState: 4 });
    expect(shown()).toEqual(AT_LIVE);
    move({ currentTime: 0, readyState: 1 });
    bar.update();
    expect(shown()).toEqual(behind(125));
  });
});

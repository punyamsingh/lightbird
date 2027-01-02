import { CaptionSettings, CaptionView, CAPTIONS_DRAWN } from '../src/captions';
import { captionOffset } from '../src/subtitles/caption-clock';

type Cue = Partial<VTTCue> & { startTime: number; endTime: number; text: string };
class FakeTrack extends EventTarget {
  mode = 'hidden';
  kind = 'subtitles';
  constructor(readonly cues: Cue[]) { super(); }
  get activeCues() { return this.cues.filter(({ startTime, endTime }) => startTime <= video.currentTime && video.currentTime < endTime); }
}
const cue = (startTime: number, endTime: number, text: string, more: Partial<VTTCue> = {}): Cue => ({ startTime, endTime, text, ...more });

let video: HTMLVideoElement;
let layer: HTMLElement;
let tracks: FakeTrack[];
let settings: CaptionSettings;
let view: CaptionView;
const show = (track: FakeTrack | null) => view.show(track as unknown as TextTrack);
const blocks = () => Array.from(layer.firstElementChild!.children) as HTMLElement[];
const texts = () => blocks().map(({ textContent }) => textContent);
const text = () => layer.querySelector('span')!;
function seek(time: number) {
  video.currentTime = time;
  video.dispatchEvent(new Event('seeking'));
  tracks.forEach((track) => track.dispatchEvent(new Event('cuechange')));
}
function start(...added: FakeTrack[]) {
  tracks = added;
  Object.defineProperty(video, 'textTracks', { value: Object.assign(new EventTarget(), { [Symbol.iterator]: () => tracks[Symbol.iterator]() }) });
  view = new CaptionView(layer, video, settings);
}

beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
  document.body.innerHTML = '<div><video></video><div></div></div>';
  video = document.querySelector('video')!;
  layer = video.nextElementSibling as HTMLElement;
  Object.defineProperty(video, 'currentTime', { value: 0, writable: true });
  settings = new CaptionSettings();
  settings.setTrack({ name: 'English' });
});
afterEach(() => {
  view.destroy();
  jest.useRealTimers();
});

describe('timing', () => {
  const track = () => new FakeTrack([cue(1, 3, 'First'), cue(4, 6, 'Second')]);

  it('shows each cue at its own time', () => {
    const own = track();
    start(own);
    show(own);
    expect(texts()).toEqual([]);
    seek(2);
    expect(texts()).toEqual(['First']);
    seek(3.5);
    expect(texts()).toEqual([]);
  });

  it('shows cues later or earlier, and leaves their own times alone', () => {
    const own = track();
    start(own);
    show(own);
    settings.setOffset(2);
    seek(2);
    expect(texts()).toEqual([]);
    seek(4);
    expect(texts()).toEqual(['First']);
    settings.setOffset(-3.5);
    expect(texts()).toEqual([]);
    seek(1);
    expect(texts()).toEqual(['Second']);
    expect(own.cues[0]).toMatchObject({ startTime: 1, endTime: 3 });
    settings.setOffset(0);
    expect(texts()).toEqual(['First']);
  });

  it('changes cues on time while the video plays', () => {
    const own = track();
    start(own);
    show(own);
    settings.setOffset(0.1);
    seek(1);
    expect(texts()).toEqual([]);
    video.currentTime = 1.1;
    jest.advanceTimersByTime(101);
    expect(texts()).toEqual(['First']);
  });
});

describe('text', () => {
  const draw = (...cues: Cue[]) => {
    const own = new FakeTrack(cues);
    start(own);
    show(own);
  };

  it('cannot be selected', () => {
    start();
    expect(getComputedStyle(layer).getPropertyValue('user-select')).toBe('none');
  });

  it('keeps simple markup, and never becomes markup of the page', () => {
    draw(cue(0, 1, '<v Ann>Hi <b>there</b> <i>you</v></i>\n<img src=x onerror=alert(1)>&lt;b&gt; &amp; 1 < 2'));
    expect(text().innerHTML).toBe('Hi <b>there</b> <i>you</i>\n&lt;b&gt; &amp; 1 &lt; 2');
  });

  it('puts cues where the file wants them', () => {
    draw(cue(0, 1, 'Plain', { line: 'auto', position: 'auto', align: 'center', size: 100, snapToLines: true }),
      cue(0, 1, 'Top', { line: 0, snapToLines: true, position: 'auto', align: 'start', size: 40 }),
      cue(0, 1, 'Middle', { line: 50, snapToLines: false, position: 30, align: 'center', size: 100 }),
      cue(0, 1, 'Third from below', { line: -3, snapToLines: true, position: 'auto', align: 'end', size: 100 }),
      cue(0, 1, 'Upright', { vertical: 'rl', line: 10, snapToLines: false, position: 'auto', align: 'start', size: 100 }));
    expect(blocks().map(({ style }) => [style.left, style.top, style.textAlign, style.maxWidth, style.paddingBottom])).toEqual([
      ['50%', '100%', 'center', '100%', '0px'], ['0%', '0%', 'start', '40%', '0px'], ['30%', '50%', 'center', '100%', '0px'],
      ['100%', '100%', 'end', '100%', '2.6em'], ['90%', '0%', 'start', '100%', '0px'],
    ]);
    settings.update({ position: { x: 10, y: 20 } });
    // All in one place, one below the other.
    expect(blocks()).toHaveLength(1);
    expect(blocks()[0].style).toMatchObject({ left: '10%', top: '20%', transform: 'translate(-10%, -20%)' });
    expect(blocks()[0].children).toHaveLength(5);
  });

  it('takes the look and size that the viewer chose', () => {
    draw(cue(0, 1, 'Hi'));
    settings.update({ look: 'yellow-on-black', size: 150 });
    expect(text().style).toMatchObject({ color: 'rgb(255, 255, 0)', backgroundColor: 'rgb(0, 0, 0)' });
    expect(blocks()[0].style.fontSize).toContain('1.5');
  });
});

describe('captions that the browser draws', () => {
  let own: FakeTrack;
  const drawn = () => video.classList.contains(CAPTIONS_DRAWN);
  beforeEach(() => {
    own = new FakeTrack([cue(0, 9, 'Hi')]);
    own.mode = 'showing';
    start(own);
  });

  it('leaves them to it until something is set, and keeps the track showing', () => {
    expect([drawn(), texts()]).toEqual([false, []]);
    settings.update({ size: 150 });
    expect([drawn(), texts(), own.mode]).toEqual([true, ['Hi'], 'showing']);
    settings.reset();
    expect([drawn(), texts()]).toEqual([false, []]);
    settings.setOffset(1);
    expect([drawn(), texts()]).toEqual([true, []]);
  });

  it('follows the track that shows', () => {
    settings.update({ size: 150 });
    own.mode = 'disabled';
    video.textTracks.dispatchEvent(new Event('change'));
    expect([drawn(), texts()]).toEqual([false, []]);
  });

  it.each([
    ['enterpictureinpicture', 'leavepictureinpicture'], ['webkitbeginfullscreen', 'webkitendfullscreen'],
  ])('gives them back between %s and %s', (away, back) => {
    settings.update({ size: 150 });
    video.dispatchEvent(new Event(away));
    expect([drawn(), texts()]).toEqual([false, []]);
    video.dispatchEvent(new Event(back));
    expect([drawn(), texts()]).toEqual([true, ['Hi']]);
  });

  it('does not touch those that only the browser can draw', () => {
    settings.update({ size: 150 });
    settings.setTrack({ name: 'English', browserOnly: true });
    expect([drawn(), texts()]).toEqual([false, []]);
  });

  it('leaves nothing behind', () => {
    settings.update({ size: 150 });
    settings.setOffset(-1);
    view.destroy();
    expect([drawn(), layer.childElementCount, captionOffset(video)]).toEqual([false, 0, 0]);
    settings.update({ size: 120 });
    expect(layer.childElementCount).toBe(0);
  });
});

describe('dragging', () => {
  const clicked = jest.fn();
  const pointer = (type: string, clientX: number, clientY: number, more: MouseEventInit = {}) =>
    video.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, ...more }), { pointerType: 'mouse' }));
  const box = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;

  beforeEach(() => {
    clicked.mockClear();
    video.onclick = clicked;
    const own = new FakeTrack([cue(0, 9, 'Hi')]);
    start(own);
    show(own);
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this === layer.firstElementChild ? box(0, 0, 500, 300) : box(200, 260, 100, 40);
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it('moves captions with the pointer, in percent of the free room', () => {
    pointer('pointerdown', 250, 280);
    pointer('pointermove', 150, 20);
    expect(blocks()[0].style).toMatchObject({ left: '25%', top: '0%' });
    expect(settings.getState().preferences.position).toBeNull();
    pointer('pointerup', 150, 20);
    expect(settings.getState().preferences.position).toEqual({ x: 25, y: 0 });
    // The click that ends it does not pause the video. The next one does.
    pointer('click', 150, 20);
    expect(clicked).not.toHaveBeenCalled();
    pointer('click', 150, 20);
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('takes hold of captions under the empty part of the control bar, and not under its buttons', () => {
    layer.insertAdjacentHTML('afterend', '<div class="lb-controls"><button></button></div>');
    const drag = (target: Element) => {
      const send = (type: string, clientX: number, clientY: number) =>
        target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, clientX, clientY }), { pointerType: 'mouse' }));
      send('pointermove', 250, 280);
      const { cursor } = (target as HTMLElement).style;
      send('pointerdown', 250, 280);
      send('pointermove', 150, 20);
      send('pointerup', 150, 20);
      return [cursor, settings.getState().preferences.position];
    };
    expect(drag(document.querySelector('button')!)).toEqual(['', null]);
    expect(drag(document.querySelector('.lb-controls')!)).toEqual(['grab', { x: 25, y: 0 }]);
    expect(document.querySelector<HTMLElement>('.lb-controls')!.style.cursor).toBe('');
  });

  it('leaves a click on the captions, and a press next to them, to the video', () => {
    pointer('pointerdown', 250, 280);
    pointer('pointermove', 252, 281);
    pointer('pointerup', 252, 281);
    pointer('click', 252, 281);
    pointer('pointerdown', 10, 10);
    pointer('pointermove', 90, 90);
    pointer('pointerup', 90, 90);
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(settings.getState().preferences.position).toBeNull();
  });

  it('keeps a finger on the captions from swiping the player', () => {
    const swiped = jest.fn();
    layer.parentElement!.addEventListener('touchmove', swiped);
    const touch = () => {
      const event = new Event('touchmove', { bubbles: true, cancelable: true });
      video.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(touch()).toBe(false);
    pointer('pointerdown', 250, 280);
    expect(touch()).toBe(true);
    expect(swiped).toHaveBeenCalledTimes(1);
  });
});

it('draws without settings, as before there were any', () => {
  view?.destroy();
  const own = new FakeTrack([cue(0, 9, 'Hi')]);
  view = new CaptionView(layer, video);
  show(own);
  expect(texts()).toEqual(['Hi']);
  // White, unless the page has set another colour.
  expect(text().style.color).toBe('var(--lb-caption-color, #fff)');
});

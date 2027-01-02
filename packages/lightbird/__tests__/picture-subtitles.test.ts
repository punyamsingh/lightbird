import type { SubtitleScreen } from '../src/engine/protocol';
import { PictureSubtitles, place } from '../src/subtitles/picture-subtitles';

const part = (x: number, y: number, width: number, height: number) =>
  ({ x, y, width, height, pixels: new Uint8Array(width * height), colours: new Uint8Array(1024) });
const screen = (width: number, height: number, ...pictures: ReturnType<typeof part>[]): SubtitleScreen => ({ width, height, pictures });

describe('place', () => {
  const whole = { x: 0, y: 0, width: 960, height: 540 };
  const canvas = { width: 960, height: 540 };

  it('scales with the video', () => {
    expect(place(screen(1920, 1080, part(400, 900, 200, 100)), whole, canvas)).toEqual([{ x: 200, y: 450, width: 100, height: 50 }]);
  });

  it('puts subtitles of a Blu-ray on the black bars that were cut off the video', () => {
    const video = { x: 0, y: 70, width: 960, height: 400 };
    expect(place(screen(1920, 1080, part(400, 1000, 200, 40)), video, canvas)).toEqual([{ x: 200, y: 500, width: 100, height: 20 }]);
  });

  it('moves everything by the same way where there are no bars', () => {
    const video = { width: 960, height: 400, x: 0, y: 0 };
    expect(place(screen(1920, 1080, part(400, 900, 200, 40), part(400, 1000, 200, 40)), video, video).map(({ y }) => y)).toEqual([330, 380]);
  });

  it('stretches those of a DVD, whose pixels are not square', () => {
    expect(place(screen(720, 576, part(72, 288, 360, 144)), whole, canvas)).toEqual([{ x: 96, y: 270, width: 480, height: 135 }]);
  });
});

describe('PictureSubtitles', () => {
  let active: TextTrackCue[];
  let track: TextTrack;
  let frames: Array<() => void>;
  const drawImage = jest.fn();
  const clearRect = jest.fn();
  const painted: number[][] = [];
  const nextFrame = () => frames.splice(0).forEach((run) => run());
  const show = (...cues: TextTrackCue[]) => {
    active = cues;
    track.dispatchEvent(new Event('cuechange'));
    nextFrame();
  };

  beforeEach(() => {
    frames = [];
    active = [];
    painted.length = 0;
    drawImage.mockClear();
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => frames.push(() => run(0)));
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return {
        canvas: this, drawImage, clearRect,
        createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
        putImageData: ({ data }: ImageData) => painted.push([...data]),
      } as never;
    });
    track = Object.defineProperties(new EventTarget(), { activeCues: { get: () => active }, cues: { get: () => active } }) as unknown as TextTrack;
  });
  afterEach(() => jest.restoreAllMocks());

  it('draws the screen of the cue that is due, and says that there is one', () => {
    const canvas = document.createElement('canvas');
    const video = document.createElement('video');
    for (const [name, value] of Object.entries({ clientWidth: 192, clientHeight: 108, videoWidth: 1920, videoHeight: 1080 })) {
      Object.defineProperty(video, name, { value });
    }
    const picture = part(100, 900, 2, 1);
    picture.pixels.set([1, 0]);
    picture.colours.set([255, 128, 0, 127], 4);
    const cue = { startTime: 0, endTime: 2 } as TextTrackCue;
    const drawing = new PictureSubtitles(canvas, video, track, new Map([[cue, screen(1920, 1080, picture)]]));
    nextFrame();
    expect(drawImage).not.toHaveBeenCalled();
    expect(canvas.hasAttribute('role')).toBe(false);

    show(cue);
    expect(painted).toEqual([[255, 128, 0, 127, 0, 0, 0, 0]]);
    expect(drawImage.mock.calls[0].slice(1)).toEqual([10, 90, 0.2, 0.1]);
    expect(canvas.getAttribute('aria-label')).toBe('Subtitle shown as a picture');
    // It is not made again for the next size of the window.
    drawing.refresh();
    nextFrame();
    expect(drawImage).toHaveBeenCalledTimes(2);
    expect(painted).toHaveLength(1);

    show();
    expect(drawImage).toHaveBeenCalledTimes(2);
    expect(canvas.hasAttribute('aria-label')).toBe(false);
    show(cue);
    drawing.destroy();
    expect(canvas.hasAttribute('aria-label')).toBe(false);
  });
});

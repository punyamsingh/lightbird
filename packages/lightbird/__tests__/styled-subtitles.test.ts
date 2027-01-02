import { ASSRenderer } from '../src/subtitles/ass-renderer';
import { StyledSubtitles } from '../src/subtitles/styled-subtitles';
import { setCaptionOffset } from '../src/subtitles/caption-clock';

const HEADER = `[Script Info]
ScriptType: v4.00+
PlayResX: 320
PlayResY: 180

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Fancy "Font,20,&H0000FFFF,&H000000FF,&H00112233,&H80000000,0,0,0,0,100,100,0,0,1,1,0,2,10,10,12,1
Style: Boxed,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,3,1,0,8,10,10,12,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

interface Drawn { text: string; x: number; y: number; font: string; color: string; angle: number }

/** Each letter is half as wide as the font is high. Keeps where text is filled, after every transform. */
class FakeContext {
  font = '10px x';
  fillStyle = '';
  strokeStyle = '';
  drawn: Drawn[] = [];
  outlined: string[] = [];
  boxes: number[][] = [];
  private at = { x: 0, y: 0, angle: 0 };
  private readonly saved: Array<typeof this.at> = [];
  save() { this.saved.push({ ...this.at }); }
  restore() { this.at = this.saved.pop()!; }
  translate(x: number, y: number) { this.at.x += x; this.at.y += y; }
  rotate(angle: number) { this.at.angle += angle; }
  scale() {}
  private get size() { return Number(/([\d.]+)px/.exec(this.font)![1]); }
  measureText(text: string) {
    return { width: text.length * this.size / 2, fontBoundingBoxAscent: this.size, fontBoundingBoxDescent: this.size / 4 };
  }
  fillText(text: string) { this.drawn.push({ text, ...this.at, font: this.font, color: this.fillStyle }); }
  strokeText(text: string) { this.outlined.push(text); }
  fillRect(...box: number[]) { this.boxes.push(box); }
  clearRect() { this.drawn = []; this.outlined = []; this.boxes = []; }
}

let ctx: FakeContext;
let canvas: HTMLCanvasElement;
let video: HTMLVideoElement;
let frames: Array<() => void>;
const nextFrame = () => frames.splice(0).forEach((run) => run());
const texts = () => ctx.drawn.map(({ text }) => text);

function resize(width: number, height: number, videoWidth = 320, videoHeight = 180) {
  for (const [name, value] of Object.entries({ clientWidth: width, clientHeight: height, videoWidth, videoHeight })) {
    Object.defineProperty(video, name, { value, configurable: true });
  }
}

beforeEach(() => {
  frames = [];
  ctx = new FakeContext();
  canvas = document.createElement('canvas');
  jest.spyOn(canvas, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D as never);
  video = document.createElement('video');
  resize(320, 180);
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => frames.push(() => run(0)));
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { frames = []; });
});
afterEach(() => jest.restoreAllMocks());

describe('ASSRenderer', () => {
  function render(...lines: string[]) {
    Object.assign(canvas, { width: 320, height: 180 });
    const renderer = new ASSRenderer(canvas);
    renderer.load(HEADER + lines.map((line) => `Dialogue: ${line}`).join('\n'));
    renderer.renderAt(1);
    return ctx.drawn;
  }
  const line = (text: string, style = 'Default', margins = '0,0,0') => `0,0:00:00.00,0:00:02.00,${style},,${margins},,${text}`;

  it('places a line by its alignment and margins, in its font and colours', () => {
    const [only] = render(line('Hello'));
    // 20 high, of which the letter box is 16. Five letters of 8 around the middle.
    expect(only).toMatchObject({ text: 'Hello', x: 140, y: 180 - 12 - 20 + 16, color: 'rgba(255,255,0,1.000)' });
    expect(only.font).toBe('16px "Fancy Font", sans-serif');
    expect(ctx.outlined).toEqual(['Hello']);
  });

  it('keeps the anchor of a position, and the look of each part', () => {
    const drawn = render(line('{\\an9\\pos(300,20)}One{\\i1\\b1\\c&H0000FF&\\1a&H80&} two'));
    expect(drawn.map(({ text, x, y }) => [text, x, y])).toEqual([['One', 300 - 56, 36], [' two', 300 - 32, 36]]);
    expect(drawn[1]).toMatchObject({ font: 'italic bold 16px "Fancy Font", sans-serif', color: 'rgba(255,0,0,0.498)' });
  });

  it('breaks lines where the script says and where the picture ends', () => {
    expect(render(line('Up\\NDown')).map(({ text, y }) => [text, y])).toEqual([['Up', 144], ['Down', 164]]);
    // 300 wide, so 37 letters.
    render(line(`${'a'.repeat(20)} ${'b'.repeat(15)} ${'c'.repeat(5)}`));
    expect(texts()).toEqual([`${'a'.repeat(20)} ${'b'.repeat(15)}`, 'ccccc']);
    render(line(`{\\q2}${'a'.repeat(30)} ${'b'.repeat(30)}\\nnew`));
    expect(texts()).toEqual([`${'a'.repeat(30)} ${'b'.repeat(30)}`, 'new']);
  });

  it('does not put lines that show together on top of each other', () => {
    expect(render(line('First'), line('Second')).map(({ text, y }) => [text, y])).toEqual([['First', 164], ['Second', 144]]);
  });

  it('draws boxes and rotated text', () => {
    render(line('In a box', 'Boxed'));
    expect(ctx.boxes).toHaveLength(1);
    expect(ctx.outlined).toEqual([]);
    expect(render(line('{\\frz90}Tilted'))[0].angle).toBeCloseTo(-Math.PI / 2);
  });

  it('ignores drawings', () => {
    expect(render(line('{\\p1}m 0 0 l 10 0{\\p0}'))).toEqual([]);
  });

  it('keeps to the picture of a video with bars around it', () => {
    jest.spyOn(video, 'getBoundingClientRect').mockReturnValue({ width: 320, height: 380 } as DOMRect);
    resize(320, 380);
    Object.defineProperty(video, 'currentTime', { value: 1 });
    const renderer = new ASSRenderer(canvas);
    renderer.load(`${HEADER}Dialogue: ${line('Hello')}`);
    renderer.start(video);
    nextFrame();
    expect(ctx.drawn[0].y).toBe(164 + 100);
    renderer.stop();
    expect(ctx.drawn).toEqual([]);
  });
});

describe('StyledSubtitles', () => {
  type Cue = TextTrackCue & { text: string };
  const cue = (text: string) => ({ text }) as Cue;
  let track: EventTarget & { activeCues: Cue[] };
  let events: Map<TextTrackCue, Set<string>>;
  let subtitles: StyledSubtitles;

  function show(...cues: Cue[]) {
    track.activeCues = cues;
    track.dispatchEvent(new Event('cuechange'));
    nextFrame();
  }
  beforeEach(() => {
    track = Object.assign(new EventTarget(), { activeCues: [] });
    events = new Map();
    subtitles = new StyledSubtitles(canvas, video, track as unknown as TextTrack, HEADER, events);
    nextFrame();
  });

  it('draws the active cues by layer and order, and names the canvas after them', () => {
    const [sign, line] = [cue('Sign'), cue('<i>Line</i>')];
    events.set(line, new Set(['7,1,Default,,0,0,0,,{\\i1}Line']));
    events.set(sign, new Set(['9,0,Boxed,,0,0,0,,Sign, with a comma', '8,0,Default,,0,0,0,,{\\blur3}Glow']));
    show(line, sign);
    expect(texts()).toEqual(['Glow', 'Sign, with a comma', 'Line']);
    expect(canvas.getAttribute('role')).toBe('img');
    expect(canvas.getAttribute('aria-label')).toBe('Line\nSign');
    show();
    expect(texts()).toEqual([]);
    expect(canvas.hasAttribute('aria-label')).toBe(false);
    expect(canvas.hasAttribute('role')).toBe(false);
  });

  it('draws at the resolution of the screen, again when the video changes size', () => {
    const line = cue('Hello');
    events.set(line, new Set(['0,0,Default,,0,0,0,,Hello']));
    show(line);
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    video.dispatchEvent(new Event('resize'));
    nextFrame();
    expect([canvas.width, canvas.height]).toEqual([640, 360]);
    expect(ctx.drawn[0]).toMatchObject({ x: 280, y: 328 });
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });

  it('draws cues later when the viewer moved them', () => {
    const line = Object.assign(cue('Hello'), { startTime: 1, endTime: 2 });
    events.set(line, new Set(['0,0,Default,,0,0,0,,Hello']));
    Object.assign(track, { cues: [line] });
    Object.defineProperty(video, 'currentTime', { value: 1.5, writable: true });
    setCaptionOffset(video, 1);
    nextFrame();
    expect(texts()).toEqual([]);
    video.currentTime = 2.5;
    video.dispatchEvent(new Event('seeking'));
    nextFrame();
    expect(texts()).toEqual(['Hello']);
  });

  it('uses default styles when the header has none', () => {
    subtitles.destroy();
    subtitles = new StyledSubtitles(canvas, video, track as unknown as TextTrack, '', events);
    const line = cue('Hello');
    events.set(line, new Set(['0,0,Missing,,0,0,0,,Hello']));
    show(line);
    expect(texts()).toContain('Hello');
  });

  it('leaves nothing behind', () => {
    const line = cue('Hello');
    events.set(line, new Set(['0,0,Default,,0,0,0,,Hello']));
    show(line);
    subtitles.destroy();
    expect(texts()).toEqual([]);
    expect(canvas.hasAttribute('aria-label')).toBe(false);
    track.dispatchEvent(new Event('cuechange'));
    expect(frames).toEqual([]);
  });
});

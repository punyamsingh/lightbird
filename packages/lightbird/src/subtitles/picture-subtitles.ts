import type { SubtitlePicture, SubtitleScreen } from '../engine/protocol';
import { CueCanvas } from './cue-canvas';

/** Screens up to this width belong to DVD and television, whose pixels are as wide as those of the video. */
const STANDARD_WIDTH = 720;

interface Size {
  width: number;
  height: number;
}

/** Draws the subtitles of Blu-ray, DVD and television, which are pictures. The track has their times. */
export class PictureSubtitles extends CueCanvas {
  /** The pictures that are shown, ready to draw. */
  private ready = new Map<SubtitlePicture, HTMLCanvasElement>();

  constructor(
    canvas: HTMLCanvasElement,
    video: HTMLVideoElement,
    track: TextTrack,
    private readonly screens: ReadonlyMap<TextTrackCue, SubtitleScreen>,
  ) {
    super(canvas, video, track);
  }

  protected drawCues(ctx: CanvasRenderingContext2D, cues: TextTrackCue[], { videoWidth, videoHeight }: HTMLVideoElement): string {
    const before = this.ready;
    this.ready = new Map();
    ctx.imageSmoothingQuality = 'high';
    for (const cue of cues) {
      const screen = this.screens.get(cue);
      if (!screen) continue;
      const places = place(screen, { width: videoWidth || screen.width, height: videoHeight || screen.height }, this.canvas);
      screen.pictures.forEach((part, i) => {
        const drawn = before.get(part) ?? paint(part);
        this.ready.set(part, drawn);
        const { x, y, width, height } = places[i];
        ctx.drawImage(drawn, x, y, width, height);
      });
    }
    return this.ready.size ? 'Subtitle shown as a picture' : '';
  }
}

/** Where the parts of a screen go on a canvas that has a video of this size in its middle. */
export function place({ width, height, pictures }: SubtitleScreen, video: Size, canvas: Size): Array<Size & { x: number; y: number }> {
  const scale = Math.min(canvas.width / video.width, canvas.height / video.height);
  let scaleX = video.width * scale / width;
  let scaleY = video.height * scale / height;
  // The black bars of a Blu-ray are often cut off the video, and its subtitles can lie on them.
  if (width > STANDARD_WIDTH) scaleX = scaleY = Math.max(scaleX, scaleY);
  const left = (canvas.width - width * scaleX) / 2;
  const top = (canvas.height - height * scaleY) / 2;
  const places = pictures.map((part) => ({
    x: left + part.x * scaleX, y: top + part.y * scaleY, width: part.width * scaleX, height: part.height * scaleY,
  }));
  // All by the same way, so that lines do not end up on top of each other.
  const moveX = inside(Math.min(...places.map(({ x }) => x)), Math.max(...places.map((p) => p.x + p.width)), canvas.width);
  const moveY = inside(Math.min(...places.map(({ y }) => y)), Math.max(...places.map((p) => p.y + p.height)), canvas.height);
  return places.map((part) => ({ ...part, x: part.x + moveX, y: part.y + moveY }));
}

/** How far to move something so that it can be seen, from its beginning where it is too long. */
const inside = (from: number, to: number, length: number) => Math.max(Math.min(0, length - to), -from) || 0;

function paint({ width, height, pixels, colours }: SubtitlePicture): HTMLCanvasElement {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(width, height);
  const table = new Uint32Array(colours.buffer, colours.byteOffset, 256);
  const out = new Uint32Array(image.data.buffer);
  for (let i = 0; i < pixels.length; i++) out[i] = table[pixels[i]];
  ctx.putImageData(image, 0, 0);
  return canvas;
}

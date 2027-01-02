import { pictureIn, type Picture } from './ass-drawing';
import { watchCues } from './caption-clock';

/** Draws the cues of a text track on a canvas that covers the video, while they are active. */
export abstract class CueCanvas {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly resized: ResizeObserver | undefined;
  private readonly unwatch: () => void;
  private cues: TextTrackCue[] = [];
  private frame = 0;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly video: HTMLVideoElement, track: TextTrack) {
    this.ctx = canvas.getContext('2d')!;
    this.unwatch = watchCues(video, track, (cues) => {
      this.cues = cues;
      this.refresh();
    });
    video.addEventListener('resize', this.refresh);
    if (typeof ResizeObserver !== 'undefined') {
      this.resized = new ResizeObserver(this.refresh);
      this.resized.observe(video);
    }
    this.refresh();
  }

  /** Draws the cues, and returns a text for whoever cannot see them. `picture` is where the video is on the canvas. */
  protected abstract drawCues(ctx: CanvasRenderingContext2D, cues: TextTrackCue[], picture: Picture): string;

  /** Draws again with the next frame. */
  readonly refresh = (): void => {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  };

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.unwatch();
    this.video.removeEventListener('resize', this.refresh);
    this.resized?.disconnect();
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.describe('');
  }

  private draw(): void {
    const { canvas, ctx, video, cues } = this;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(video.clientWidth * ratio);
    const height = Math.round(video.clientHeight * ratio);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    ctx.clearRect(0, 0, width, height);
    this.describe(this.drawCues(ctx, cues, pictureIn(video, width, height)));
  }

  private describe(text: string): void {
    if (text) {
      this.canvas.setAttribute('role', 'img');
      this.canvas.setAttribute('aria-label', text);
    } else {
      this.canvas.removeAttribute('role');
      this.canvas.removeAttribute('aria-label');
    }
  }
}

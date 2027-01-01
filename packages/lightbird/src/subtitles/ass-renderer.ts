import type { CompiledASS } from 'ass-compiler';
import { compileScript, drawDialogues, pictureIn } from './ass-drawing';

export class ASSRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private compiled: CompiledASS | null = null;
  private animFrame: number | null = null;
  private video: HTMLVideoElement | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
  }

  load(assText: string): void {
    try {
      this.compiled = compileScript(assText);
    } catch (err) {
      console.error('ASSRenderer: failed to compile ASS file', err);
      this.compiled = null;
    }
  }

  start(videoEl: HTMLVideoElement): void {
    this.stop();
    this.video = videoEl;
    const loop = () => {
      this.syncCanvasSize(videoEl);
      this.renderAt(videoEl.currentTime);
      this.animFrame = requestAnimationFrame(loop);
    };
    this.animFrame = requestAnimationFrame(loop);
  }

  stop(): void {
    if (this.animFrame !== null) {
      cancelAnimationFrame(this.animFrame);
      this.animFrame = null;
    }
    this.video = null;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  renderAt(currentTimeSec: number): void {
    if (!this.compiled) return;
    const { width, height } = this.canvas;
    this.ctx.clearRect(0, 0, width, height);
    const active = this.compiled.dialogues
      .filter((d) => d.start <= currentTimeSec && d.end >= currentTimeSec)
      .sort((a, b) => a.layer - b.layer);
    drawDialogues(this.ctx, this.compiled, active, this.video ? pictureIn(this.video, width, height) : { x: 0, y: 0, width, height });
  }

  private syncCanvasSize(videoEl: HTMLVideoElement): void {
    const rect = videoEl.getBoundingClientRect();
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }
}

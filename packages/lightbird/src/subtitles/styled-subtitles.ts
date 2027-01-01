import type { CompiledASS, Dialogue } from 'ass-compiler';
import { compileScript, drawDialogues, pictureIn } from './ass-drawing';

interface StyledEvent {
  dialogue: Dialogue;
  /** Position in the script, which decides what is drawn on top within a layer. */
  order: number;
}

/**
 * Draws the styled cues of a text track while they are active. The track has the plain text
 * and the times, so what is drawn and what is read out change together.
 */
export class StyledSubtitles {
  private readonly script: string;
  private styles: CompiledASS;
  private readonly compiled = new Map<string, StyledEvent>();
  private readonly ctx: CanvasRenderingContext2D;
  private readonly resized: ResizeObserver | undefined;
  private frame = 0;

  /**
   * `header` is the script without its events, and `events` has those of each cue, as a
   * Matroska file stores them. The canvas covers the video.
   */
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly video: HTMLVideoElement,
    private readonly track: TextTrack,
    header: string,
    private readonly events: ReadonlyMap<TextTrackCue, ReadonlySet<string>>,
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.script = `${header.replace(/^\[Events\][^]*/im, '')}
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
    this.styles = compileScript(this.script);
    track.addEventListener('cuechange', this.refresh);
    video.addEventListener('resize', this.refresh);
    if (typeof ResizeObserver !== 'undefined') {
      this.resized = new ResizeObserver(this.refresh);
      this.resized.observe(video);
    }
    this.refresh();
  }

  /** Draws again with the next frame. */
  readonly refresh = (): void => {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  };

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.track.removeEventListener('cuechange', this.refresh);
    this.video.removeEventListener('resize', this.refresh);
    this.resized?.disconnect();
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.describe('');
  }

  private draw(): void {
    const { canvas, ctx, video } = this;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(video.clientWidth * ratio);
    const height = Math.round(video.clientHeight * ratio);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    ctx.clearRect(0, 0, width, height);

    const cues = Array.from(this.track.activeCues ?? []);
    const active = this.compile(cues.flatMap((cue) => [...this.events.get(cue) ?? []]));
    drawDialogues(ctx, this.styles, active.map(({ dialogue }) => dialogue), pictureIn(video, width, height));
    this.describe(cues.map((cue) => (cue as VTTCue).text.replace(/<[^>]+>/g, '')).join('\n'));
  }

  /** The events in the order to draw them in. */
  private compile(events: string[]): StyledEvent[] {
    const added = events.filter((event) => !this.compiled.has(event));
    if (added.length) {
      const rows = added.map((event) => {
        const [order, layer, ...rest] = event.replace(/\0/g, '').replace(/\r?\n/g, '\\N').split(',');
        // The cue has the times.
        return { order: Number(order), layer: Number(layer) || 0, line: `Dialogue: 0,0:00:00.00,0:00:01.00,${rest.join(',')}` };
      });
      const { dialogues } = compileScript(this.script + rows.map(({ line }) => line).join('\n'));
      rows.forEach(({ order, layer }, index) => {
        this.compiled.set(added[index], { order, dialogue: { ...dialogues[index], layer } });
      });
    }
    return events.map((event) => this.compiled.get(event)!)
      .sort((a, b) => a.dialogue.layer - b.dialogue.layer || a.order - b.order);
  }

  /** Gives the picture of the text its text, for whoever cannot see it. */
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

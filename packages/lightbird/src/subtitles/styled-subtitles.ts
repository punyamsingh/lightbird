import type { CompiledASS, Dialogue } from 'ass-compiler';
import { compileScript, drawDialogues, pictureIn } from './ass-drawing';
import { CueCanvas } from './cue-canvas';

interface StyledEvent {
  dialogue: Dialogue;
  /** Position in the script, which decides what is drawn on top within a layer. */
  order: number;
}

/**
 * Draws the styled cues of a text track while they are active. The track has the plain text
 * and the times, so what is drawn and what is read out change together.
 */
export class StyledSubtitles extends CueCanvas {
  private readonly script: string;
  private styles: CompiledASS;
  private readonly compiled = new Map<string, StyledEvent>();

  /**
   * `header` is the script without its events, and `events` has those of each cue, as a
   * Matroska file stores them. The canvas covers the video.
   */
  constructor(
    canvas: HTMLCanvasElement,
    video: HTMLVideoElement,
    track: TextTrack,
    header: string,
    private readonly events: ReadonlyMap<TextTrackCue, ReadonlySet<string>>,
  ) {
    super(canvas, video, track);
    this.script = `${header.replace(/^\[Events\][^]*/im, '')}
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
    this.styles = compileScript(this.script);
  }

  protected drawCues(ctx: CanvasRenderingContext2D, cues: TextTrackCue[], video: HTMLVideoElement): string {
    const active = this.compile(cues.flatMap((cue) => [...this.events.get(cue) ?? []]));
    drawDialogues(ctx, this.styles, active.map(({ dialogue }) => dialogue), pictureIn(video, this.canvas.width, this.canvas.height));
    return cues.map((cue) => (cue as VTTCue).text.replace(/<[^>]+>/g, '')).join('\n');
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
}

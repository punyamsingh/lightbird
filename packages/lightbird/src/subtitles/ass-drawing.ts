import { compile, type CompiledASS, type CompiledASSStyleTag, type Dialogue } from 'ass-compiler';

/** Where the picture lies on the canvas, in canvas pixels. */
export interface Picture {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Script = Pick<CompiledASS, 'width' | 'height' | 'styles'>;

/** A piece of a line with one look. */
interface Run {
  text: string;
  tag: CompiledASSStyleTag;
  /** Font size in canvas pixels. */
  em: number;
  /** Space that the font takes above and below the baseline. */
  ascent: number;
  height: number;
  /** Extra horizontal scaling. */
  stretch: number;
  width: number;
}

interface Line {
  runs: Run[];
  /** Height while the line has no text. */
  blank: number;
}

/** Compiles a script. Without a wrap style it wraps long lines, as in other players. */
export function compileScript(text: string): CompiledASS {
  // The compiler does not wrap by default. What the script itself says comes later and wins.
  return compile(`[Script Info]\nWrapStyle: 0\n${text}`, {});
}

/** Where a video shows its picture in a box of this size, without the bars around it. */
export function pictureIn({ videoWidth, videoHeight }: HTMLVideoElement, width: number, height: number): Picture {
  if (!videoWidth || !videoHeight) return { x: 0, y: 0, width, height };
  const scale = Math.min(width / videoWidth, height / videoHeight);
  const picture = { width: videoWidth * scale, height: videoHeight * scale };
  return { ...picture, x: (width - picture.width) / 2, y: (height - picture.height) / 2 };
}

/**
 * Draws ASS dialogues over a picture, in the given order. Covers position, alignment,
 * margins, wrapping, rotation, fonts, colours, outline, shadow and box. Animations stand
 * still, and drawings, blur and clips are left out.
 */
export function drawDialogues(ctx: CanvasRenderingContext2D, script: Script, dialogues: Dialogue[], picture: Picture): void {
  // The sizes that scripts without a resolution are written for.
  const scriptHeight = script.height || (script.width ? script.width * 3 / 4 : 288);
  const scaleX = picture.width / (script.width || scriptHeight * 4 / 3);
  const scaleY = picture.height / scriptHeight;
  /** How far the lines that share an edge have filled it. */
  const filled = new Map<string, number>();

  for (const dialogue of dialogues) {
    const { margin, alignment, move } = dialogue;
    const left = margin.left * scaleX;
    const right = margin.right * scaleX;
    const lines = layOut(ctx, script, dialogue, scaleY, picture.width - left - right);
    if (!lines.some(({ runs }) => runs.length)) continue;
    const heights = lines.map(({ runs, blank }) => Math.max(...runs.map((run) => run.height), runs.length ? 0 : blank));
    const height = heights.reduce((sum, value) => sum + value, 0);
    // 1 to 9 as on a number pad.
    const column = (alignment - 1) % 3;
    const row = Math.min(2, Math.floor((alignment - 1) / 3));

    // A moving line is shown where it comes to rest.
    const at = dialogue.pos ?? (move && { x: move.x2, y: move.y2 });
    let x = picture.x + [left, (left + picture.width - right) / 2, picture.width - right][column];
    let y: number;
    if (at) {
      x = picture.x + at.x * scaleX;
      y = picture.y + at.y * scaleY - [height, height / 2, 0][row];
    } else if (row === 1) {
      y = picture.y + (picture.height - height) / 2;
    } else {
      const edge = `${dialogue.layer} ${alignment}`;
      const from = Math.max(margin.vertical * scaleY, filled.get(edge) ?? 0);
      filled.set(edge, from + height);
      y = row === 0 ? picture.y + picture.height - from - height : picture.y + from;
    }

    ctx.save();
    const angle = lines.find(({ runs }) => runs.length)!.runs[0].tag.frz;
    if (angle) {
      const centre = dialogue.org
        ? { x: picture.x + dialogue.org.x * scaleX, y: picture.y + dialogue.org.y * scaleY }
        : { x, y: y + [height, height / 2, 0][row] };
      ctx.translate(centre.x, centre.y);
      ctx.rotate(-angle * Math.PI / 180);
      ctx.translate(-centre.x, -centre.y);
    }
    const boxed = styleOf(script, dialogue.style).style.BorderStyle === 3;
    lines.forEach(({ runs }, index) => {
      const width = runs.reduce((sum, run) => sum + run.width, 0);
      drawLine(ctx, runs, x - width * column / 2, y, heights[index], scaleY, boxed);
      y += heights[index];
    });
    ctx.restore();
  }
}

function styleOf(script: Script, name: string) {
  return script.styles[name] ?? script.styles.Default;
}

function layOut(ctx: CanvasRenderingContext2D, script: Script, dialogue: Dialogue, scale: number, maxWidth: number): Line[] {
  const lines: Line[] = [{ runs: [], blank: 0 }];
  for (const slice of dialogue.slices) {
    for (const fragment of slice.fragments) {
      const tag = { ...styleOf(script, slice.style).tag, ...fragment.tag } as CompiledASSStyleTag;
      const empty = emptyRun(ctx, tag, scale);
      // \n only breaks the line when wrapping is off.
      const text = fragment.text.replace(/\\h/g, '\u00a0').replace(/\\n/g, dialogue.q === 2 ? '\\N' : ' ');
      text.split('\\N').forEach((part, index) => {
        if (index) lines.push({ runs: [], blank: 0 });
        lines[lines.length - 1].blank ||= empty.height / 2;
        for (const word of part.match(/[^ ]* */g)!.filter(Boolean)) {
          let line = lines[lines.length - 1];
          const taken = line.runs.reduce((sum, run) => sum + run.width, 0);
          if (dialogue.q !== 2 && taken && taken + measure(ctx, { ...empty, text: word.trimEnd() }) > maxWidth) {
            lines.push(line = { runs: [], blank: 0 });
          }
          // One run for all words of a look, so that the browser orders right-to-left text.
          let run = line.runs[line.runs.length - 1];
          if (run?.tag !== tag) line.runs.push(run = { ...empty });
          run.text += word;
          run.width = measure(ctx, run);
        }
      });
    }
  }
  for (const line of lines) {
    const { runs } = line;
    if (!runs.length) continue;
    runs[0].text = runs[0].text.replace(/^ +/, '');
    runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/ +$/, '');
    for (const run of runs) run.width = measure(ctx, run);
    line.runs = runs.filter(({ text }) => text);
  }
  return lines;
}

function emptyRun(ctx: CanvasRenderingContext2D, tag: CompiledASSStyleTag, scale: number): Run {
  // An ASS font size is the height of a line. A CSS one is that of the letter box inside it.
  setFont(ctx, tag, 100);
  const { fontBoundingBoxAscent = 80, fontBoundingBoxDescent = 20 } = ctx.measureText('');
  const height = Math.abs(tag.fs) * scale * tag.fscy / 100;
  const em = height * 100 / (fontBoundingBoxAscent + fontBoundingBoxDescent || 100);
  return { text: '', tag, em, height, ascent: fontBoundingBoxAscent * em / 100, stretch: tag.fscx / (tag.fscy || 100), width: 0 };
}

function setFont(ctx: CanvasRenderingContext2D, tag: CompiledASSStyleTag, em: number): void {
  // A bold value can also be a weight. An @ marks a font for vertical text.
  const weight = tag.b as number;
  const family = tag.fn.replace(/["\\]|^@/g, '');
  ctx.font = `${tag.i ? 'italic ' : ''}${weight === 1 || weight > 500 ? 'bold ' : ''}${em}px "${family}", sans-serif`;
  // Not in every browser.
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${tag.fsp * em / (Math.abs(tag.fs) || 1)}px`;
}

function measure(ctx: CanvasRenderingContext2D, run: Run): number {
  setFont(ctx, run.tag, run.em);
  return ctx.measureText(run.text).width * run.stretch;
}

function drawLine(
  ctx: CanvasRenderingContext2D, runs: Run[], left: number, top: number, height: number, scale: number, boxed: boolean,
): void {
  const baseline = top + Math.max(0, ...runs.map(({ ascent }) => ascent));
  const each = (draw: (run: Run, x: number) => void) => {
    let x = left;
    for (const run of runs) {
      draw(run, x);
      x += run.width;
    }
  };
  const write = (run: Run, x: number, y: number, outline: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(run.stretch, 1);
    setFont(ctx, run.tag, run.em);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    if (outline) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = outline * 2;
      ctx.strokeText(run.text, 0, 0);
    } else {
      ctx.fillText(run.text, 0, 0);
      const bar = (offset: number) => ctx.fillRect(0, offset * run.em, run.width / run.stretch, run.em / 16);
      if (run.tag.u) bar(0.1);
      if (run.tag.s) bar(-0.3);
    }
    ctx.restore();
  };

  // Everything behind the letters first, so that no run covers the one before it.
  each((run, x) => {
    const { tag } = run;
    const outline = tag.xbord * scale;
    if (boxed) {
      ctx.fillStyle = cssColor(tag.c3, tag.a3);
      ctx.fillRect(x - outline, top - outline, run.width + 2 * outline, height + 2 * outline);
      return;
    }
    if (!tag.xshad && !tag.yshad) return;
    ctx.fillStyle = ctx.strokeStyle = cssColor(tag.c4, tag.a4);
    const at = [x + tag.xshad * scale, baseline + tag.yshad * scale] as const;
    if (outline) write(run, ...at, outline);
    write(run, ...at, 0);
  });
  if (!boxed) {
    each((run, x) => {
      if (!run.tag.xbord) return;
      ctx.strokeStyle = cssColor(run.tag.c3, run.tag.a3);
      write(run, x, baseline, run.tag.xbord * scale);
    });
  }
  each((run, x) => {
    ctx.fillStyle = cssColor(run.tag.c1, run.tag.a1);
    write(run, x, baseline, 0);
  });
}

/** From `BBGGRR`, and a transparency from `00` to `FF`. */
function cssColor(color: string, transparency: string): string {
  const [blue, green, red] = [0, 2, 4].map((at) => parseInt(color.slice(at, at + 2), 16) || 0);
  return `rgba(${red},${green},${blue},${(1 - (parseInt(transparency, 16) || 0) / 255).toFixed(3)})`;
}

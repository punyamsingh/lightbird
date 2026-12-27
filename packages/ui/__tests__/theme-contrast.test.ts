import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(__dirname, '../src/styles/input.css'), 'utf8');

/** Reads a colour token of the default theme, written as "hue saturation% lightness%". */
function token(name: string): [number, number, number] {
  const match = css.match(new RegExp(`--${name}:\\s*([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%`));
  if (!match) throw new Error(`--${name} is not defined as an HSL colour`);
  return [Number(match[1]), Number(match[2]) / 100, Number(match[3]) / 100];
}

/** Relative luminance as WCAG 2 defines it. */
function luminance([hue, saturation, lightness]: [number, number, number]) {
  const a = saturation * Math.min(lightness, 1 - lightness);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    const value = lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4);
}

function contrast(text: string, fill: string) {
  const [lighter, darker] = [luminance(token(text)), luminance(token(fill))].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('default theme of the packaged stylesheet', () => {
  it('measures white as the lightest colour and black as the darkest', () => {
    expect(luminance([0, 0, 1])).toBeCloseTo(1, 5);
    expect(luminance([0, 0, 0])).toBe(0);
  });

  // Hovered ghost and outline buttons, and the focused option of a select.
  it('gives text on the accent fill a contrast of at least 4.5:1', () => {
    expect(contrast('accent-foreground', 'accent')).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the accent readable as text on the popover and the card', () => {
    expect(contrast('accent', 'popover')).toBeGreaterThanOrEqual(4.5);
    expect(contrast('accent', 'card')).toBeGreaterThanOrEqual(4.5);
  });
});

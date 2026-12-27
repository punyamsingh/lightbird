import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';

const css = readFileSync(join(__dirname, '../src/styles/responsive.css'), 'utf8');

describe('responsive.css', () => {
  let style: HTMLStyleElement;
  beforeEach(() => {
    style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
  });
  afterEach(() => style.remove());

  /** The top-level rule with exactly this selector, and its place in the sheet. */
  function rule(selector: string) {
    const rules = Array.from(style.sheet!.cssRules);
    const index = rules.findIndex((candidate) => (candidate as CSSStyleRule).selectorText === selector);
    expect(index).toBeGreaterThanOrEqual(0);
    return { index, style: (rules[index] as CSSStyleRule).style };
  }

  it('hides the pointer over an idle video surface', () => {
    const { container } = render(<div className="lb-video-surface" data-idle="true" />);
    expect(getComputedStyle(container.firstElementChild!).cursor).toBe('none');
  });

  // jsdom does not match :focus-within, so these rules are read from the sheet.
  it('shows the pointer over a control bar that focus keeps on screen', () => {
    expect(rule('.lb-controls:focus-within').style.getPropertyValue('cursor')).toBe('auto');
  });

  it('keeps the title and Close video on screen with a focused control bar', () => {
    const faded = rule('.lb-topbar[data-visible="false"]:not(:focus-within) > :not(.lb-playlist-trigger)');
    const focused = rule('.lb-video-surface:has(.lb-controls:focus-within) .lb-topbar > *');
    expect(focused.style.getPropertyValue('opacity')).toBe('1');
    expect(focused.style.getPropertyValue('pointer-events')).toBe('auto');
    // Equal specificity: the later rule wins.
    expect(focused.index).toBeGreaterThan(faded.index);
  });

  it('uses the smallest top bar in a wider player when the text is enlarged', () => {
    expect(css).toContain('@container lb-video ((max-width: 199px) or (max-width: 12.4rem))');
  });

  it('keeps a focused control bar interactive after it has faded', () => {
    const faded = rule('.lb-controls[data-visible="false"]');
    const focused = rule('.lb-controls:focus-within');
    expect(faded.style.getPropertyValue('pointer-events')).toBe('none');
    expect(focused.style.getPropertyValue('pointer-events')).toBe('auto');
    // Equal specificity: the later rule wins.
    expect(focused.index).toBeGreaterThan(faded.index);
  });
});

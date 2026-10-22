import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The layered direction (DESIGN.md, 2026-10-20): a tinted canvas, white surfaces on indigo-tinted shadows, and state tags that say their state in words. */
const css = readFileSync(new URL('../../../assets/css/tokens.css', import.meta.url), 'utf8');
const raw = (name: string): string => new RegExp(`${name}:\\s*([^;]+);`).exec(css)?.[1]?.trim() ?? '';
/** The hex value of a token, following its `var(--other)` aliases (a few hops at most). */
const hex = (name: string): string => {
  let resolved = raw(name);
  for (let hop = 0; hop < 4; hop += 1) {
    const alias = /^var\((--[\w-]+)\)$/.exec(resolved)?.[1];
    if (alias === undefined) break;
    resolved = raw(alias);
  }
  return /^#[0-9a-fA-F]{6}$/.test(resolved) ? resolved : '';
};

const rgb = (color: string): [number, number, number] => {
  const n = Number.parseInt(color.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
const channel = (value: number): number => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (color: string): number => {
  const [r, g, b] = rgb(color);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};
const ratio = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

const LAYERS = ['--color-ground', '--color-surface', '--color-surface-sunken', '--color-selected'] as const;

describe('the layered canvas and surfaces', () => {
  it('tints the canvas towards indigo and keeps it a step darker than the white surface', () => {
    const [r, g, b] = rgb(hex('--color-ground'));
    expect(b).toBeGreaterThan(r);
    expect(b).toBeGreaterThan(g);
    expect(luminance(hex('--color-ground'))).toBeLessThan(luminance(hex('--color-surface')));
    expect(hex('--color-ground')).toBe('#eceff6');
  });

  it.each(LAYERS)('keeps the ink and the muted ink at AA on %s', (layer) => {
    expect(hex(layer), layer).not.toBe('');
    expect(ratio(hex('--color-ink'), hex(layer))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(hex('--color-ink-muted'), hex(layer))).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the edge of a control visible (3:1) on the canvas and on the surface', () => {
    for (const layer of ['--color-ground', '--color-surface'] as const) expect(ratio(hex('--color-line-strong'), hex(layer)), layer).toBeGreaterThanOrEqual(3);
  });

  it('keeps the word of the solved seal at 4.5:1 on the new selection wash', () => {
    expect(hex('--color-selected')).toBe('#e4eaf9');
    expect(ratio(hex('--seal-solved'), hex('--color-selected'))).toBeGreaterThanOrEqual(4.5);
  });

  it('draws faint borders in indigo, not grey', () => {
    expect(raw('--color-line-tint')).toMatch(/^rgb\(23 37 84 \/ 0\.\d+\)$/);
  });
});

describe('the elevation scale', () => {
  it.each(['raised', 'pane', 'pop'] as const)('has an indigo-tinted %s shadow', (level) => {
    const shadow = raw(`--shadow-${level}`);
    expect(shadow).not.toBe('');
    expect(shadow).toContain('rgb(23 37 84');
    expect(shadow).not.toContain('rgb(17 24 39');
  });

  it('rounds controls at 12px, cards at 14px and the work area under the rail at 20px', () => {
    expect(raw('--radius-md')).toBe('12px');
    expect(raw('--radius-card')).toBe('14px');
    expect(raw('--radius-work')).toBe('20px');
  });
});

describe('the state tags of a configuration card', () => {
  const STATES = ['on', 'off', 'configured'] as const;

  it.each(STATES)('keeps the word of the %s tag at AA on its fill and its mark visible (3:1)', (state) => {
    const fill = hex(`--color-state-${state}-bg`);
    const ink = hex(`--color-state-${state}-ink`);
    const mark = hex(`--color-state-${state}-mark`);
    expect(fill, 'fill').not.toBe('');
    expect(ink, 'ink').not.toBe('');
    expect(mark, 'mark').not.toBe('');
    expect(hex(`--color-state-${state}-line`), 'edge').not.toBe('');
    expect(ratio(ink, fill), 'word on fill').toBeGreaterThanOrEqual(4.5);
    expect(ratio(mark, fill), 'mark on fill').toBeGreaterThanOrEqual(3);
  });

  it('fills the on tag green and keeps its edge visible on the fill and on white', () => {
    const [r, g, b] = rgb(hex('--color-state-on-bg'));
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
    expect(ratio(hex('--color-state-on-line'), hex('--color-state-on-bg'))).toBeGreaterThanOrEqual(3);
    expect(ratio(hex('--color-state-on-line'), hex('--color-surface'))).toBeGreaterThanOrEqual(3);
  });

  it('fills the configured tag with the same green as the on tag, told apart by its check', () => {
    for (const part of ['bg', 'ink', 'line'] as const) expect(hex(`--color-state-configured-${part}`), part).toBe(hex(`--color-state-on-${part}`));
  });

  it('leaves the off tag neutral, never a second shade of the on green', () => {
    expect(hex('--color-state-off-bg')).not.toBe(hex('--color-state-on-bg'));
    const [r, g, b] = rgb(hex('--color-state-off-mark'));
    expect(g - Math.min(r, b)).toBeLessThan(24);
  });
});

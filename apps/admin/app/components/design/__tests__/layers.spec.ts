import { describe, expect, it } from 'vitest';
import { LAYERS, luminance, paletteOf, ratio, rgb, THEMES } from './theme-palette';

/** The layered direction (DESIGN.md, 2026-10-20): a tinted canvas, surfaces over it, and state tags that say their state in words. In light a surface is white on an indigo-tinted shadow; in dark (ADR-0097 §8) a higher layer is a lighter surface. */
const { hex: lightHex, raw: lightRaw } = paletteOf('light');

describe.each(THEMES)('the layered canvas and surfaces, in the %s theme', (theme) => {
  const { hex } = paletteOf(theme);

  // The light canvas is tinted towards indigo; the dark one is warm sumi ink (ADR-0100).
  it(theme === 'light' ? 'tints the canvas towards indigo and keeps it a step darker than the surface' : 'keeps the canvas a warm sumi and a step darker than the surface', () => {
    const [r, g, b] = rgb(hex('--color-ground'));
    if (theme === 'light') {
      expect(b).toBeGreaterThan(r);
      expect(b).toBeGreaterThan(g);
    } else {
      expect(r).toBeGreaterThan(b);
      expect(g).toBeGreaterThanOrEqual(b);
    }
    expect(luminance(hex('--color-ground'))).toBeLessThan(luminance(hex('--color-surface')));
  });

  it.each(LAYERS)('keeps the ink and the muted ink at AA on %s', (layer) => {
    expect(hex(layer), layer).not.toBe('');
    expect(ratio(hex('--color-ink'), hex(layer))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(hex('--color-ink-muted'), hex(layer))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(LAYERS)('keeps the edge of a control visible (3:1) on %s', (layer) => {
    expect(ratio(hex('--color-line-strong'), hex(layer)), layer).toBeGreaterThanOrEqual(3);
  });

  it('keeps the word of the solved seal at 4.5:1 on the selection wash', () => {
    expect(ratio(hex('--seal-solved'), hex('--color-selected'))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the layered canvas and surfaces, as the light theme pins them', () => {
  it('holds the canvas and the selection wash at their exact tints', () => {
    expect(lightHex('--color-ground')).toBe('#eceff6');
    expect(lightHex('--color-selected')).toBe('#e4eaf9');
  });

  it('draws faint borders in indigo, not grey', () => {
    expect(lightRaw('--color-line-tint')).toMatch(/^rgb\(23 37 84 \/ 0\.\d+\)$/);
  });
});

describe('the elevation scale', () => {
  it.each(['raised', 'pane', 'pop'] as const)('has an indigo-tinted %s shadow', (level) => {
    const shadow = lightRaw(`--shadow-${level}`);
    expect(shadow).not.toBe('');
    expect(shadow).toContain('rgb(23 37 84');
    expect(shadow).not.toContain('rgb(17 24 39');
  });

  it('rounds controls at 12px, cards at 14px and the work area under the rail at 20px', () => {
    expect(lightRaw('--radius-md')).toBe('12px');
    expect(lightRaw('--radius-card')).toBe('14px');
    expect(lightRaw('--radius-work')).toBe('20px');
  });
});

describe.each(THEMES)('the state tags of a configuration card, in the %s theme', (theme) => {
  const { hex } = paletteOf(theme);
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

  it('fills the on tag green and keeps its edge visible on the fill and on the surface', () => {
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

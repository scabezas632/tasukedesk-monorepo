import { describe, expect, it } from 'vitest';
import { colorTokensWithoutDarkValue, darkBlockCount, darkBlockText, darkTokens, isColorToken, LAYERS, luminance, paletteOf, rgb, rootTokens, stylesheet } from './theme-palette';

/** ADR-0097 §6, §7, §8, §17: one dark block that redefines the colour tokens, and only them. */
describe('the dark block of tokens.css', () => {
  it('is one block, and it sets the color scheme of native controls and scrollbars', () => {
    expect(darkBlockCount()).toBe(1);
    expect(darkBlockText()).toMatch(/(^|\s)color-scheme:\s*dark;/);
    expect(stylesheet).not.toMatch(/prefers-color-scheme/);
  });

  it('gives every colour token of :root a dark value', () => {
    expect(colorTokensWithoutDarkValue()).toEqual([]);
  });

  it('fails for a colour token left out of the dark block, and accepts an alias that follows a covered one', () => {
    const css = ":root { --color-a: #111111; --color-b: #222222; --color-c: var(--color-a); --color-d: var(--color-b); --tape-alpha: 0.9; --chevron-x: url(\"a stroke='%23111111'\"); --space-1: 1rem; }\n:root[data-theme='dark'] { --color-a: #eeeeee; }";
    expect(colorTokensWithoutDarkValue(css)).toEqual(['--color-b', '--color-d', '--tape-alpha', '--chevron-x']);
  });

  it('holds nothing but colour tokens: type, space, shape and motion are the same in both themes', () => {
    const root = rootTokens();
    const foreign = [...darkTokens()].filter(([name, value]) => !isColorToken(name, value) || !root.has(name)).map(([name]) => name);
    expect(foreign).toEqual([]);
  });
});

describe('the layers in dark', () => {
  const { hex, raw } = paletteOf('dark');
  const lift = (name: string): number => luminance(hex(name));

  it('makes each higher layer a lighter surface, from the canvas to what pops above the page', () => {
    const ladder = ['--color-ground', '--color-surface-sunken', '--color-surface', '--color-surface-pane', '--color-surface-pop'];
    for (const name of ladder) expect(hex(name), name).not.toBe('');
    for (const [index, name] of ladder.slice(1).entries()) expect(lift(name), `${name} over ${ladder[index]!}`).toBeGreaterThan(lift(ladder[index]!));
  });

  // ADR-0100: the rail is told from the sumi canvas by its hue, an indigo behind warm grounds, not by being the darkest step.
  it('keeps the rail an indigo behind the warm canvas', () => {
    const [r, g, b] = rgb(hex('--color-rail'));
    expect(b).toBeGreaterThan(r);
    expect(b).toBeGreaterThan(g);
    const [gr, , gb] = rgb(hex('--color-ground'));
    expect(gr).toBeGreaterThan(gb);
  });

  it('keeps the selected row a wash lighter than the surface it lies on', () => {
    expect(lift('--color-selected')).toBeGreaterThan(lift('--color-surface'));
  });

  it('draws the faint edge as a light line, because a dark one would vanish', () => {
    expect(raw('--color-line-tint')).toMatch(/^rgb\((\d+) (\d+) (\d+) \/ 0\.\d+\)$/);
    const [, red] = /^rgb\((\d+)/.exec(raw('--color-line-tint')) ?? [];
    expect(Number(red)).toBeGreaterThan(128);
  });

  it.each(['raised', 'pane', 'pop'] as const)('keeps the %s shadow a warm near-black, the sumi of the canvas, never pure black', (level) => {
    const colors = [...raw(`--shadow-${level}`).matchAll(/rgb\((\d+) (\d+) (\d+) \//g)];
    expect(colors.length).toBeGreaterThan(0);
    for (const [, r, g, b] of colors) {
      expect(Number(r)).toBeGreaterThan(Number(b));
      expect(Number(g)).toBeGreaterThanOrEqual(Number(b));
      expect(Number(r)).toBeLessThan(24);
    }
  });

  it('strengthens the seal tint and keeps the tape nearly opaque, so both still read on a dark ground', () => {
    expect(Number(raw('--seal-tint'))).toBeGreaterThan(Number(paletteOf('light').raw('--seal-tint')));
    expect(Number(raw('--tape-alpha'))).toBeGreaterThanOrEqual(Number(paletteOf('light').raw('--tape-alpha')));
  });

  // ADR-0100: a filled indigo with white words. Under the pointer it darkens, because a lighter fill would lose the white words; the action text is the light indigo.
  it('fills the action with indigo and white words, darkens it under the pointer, and lightens the action text', () => {
    expect(hex('--color-action-ink')).toBe('#ffffff');
    expect(lift('--color-action-hover')).toBeLessThan(lift('--color-action'));
    expect(lift('--color-action-text')).toBeGreaterThan(lift('--color-action'));
  });

  it('has a value for every layer the specs read', () => {
    for (const layer of LAYERS) expect(hex(layer), layer).not.toBe('');
  });
});

describe('the surfaces of the higher layers in light', () => {
  it('stay the white surface: the pane and the pop layers are told by their shadow there', () => {
    const { hex } = paletteOf('light');
    expect(rootTokens().get('--color-surface')).toBe('#ffffff');
    expect(hex('--color-surface-pane')).toBe('#ffffff');
    expect(hex('--color-surface-pop')).toBe('#ffffff');
  });
});

/** ADR-0100: «Sumi y añil», the dark palette the user chose on 2026-11-05; the pane, the pop layer and the lines are a step lighter since ADR-0160. */
describe('the Sumi y añil palette of the dark theme', () => {
  const { hex } = paletteOf('dark');
  const PINNED: Record<string, string> = {
    '--color-ground': '#161412',
    '--color-surface': '#201d1a',
    '--color-surface-pane': '#2a2621',
    '--color-surface-pop': '#322d28',
    '--color-surface-sunken': '#1b1916',
    '--color-selected': '#2b2c3a',
    '--color-line': '#443d35',
    '--color-line-strong': '#8c8376',
    '--color-ink': '#ece6dc',
    '--color-ink-muted': '#b9b0a3',
    '--color-rail': '#101a3d',
    '--color-rail-ink': '#eef1fb',
    '--color-rail-muted': '#aab6e8',
    '--color-action': '#4a5bd8',
    '--color-action-ink': '#ffffff',
    '--color-action-text': '#9aa8ff',
    '--color-focus': '#9aa8ff',
    '--color-focus-on-surface': '#9aa8ff',
    '--seal-open': '#9aa8ff',
    '--seal-hold': '#c4b79c',
    '--seal-closed': '#9c958a',
  };

  it.each(Object.entries(PINNED))('holds %s at %s', (name, value) => {
    expect(hex(name)).toBe(value);
  });

  it('draws the faint edge in washi ink', () => {
    expect(paletteOf('dark').raw('--color-line-tint')).toBe('rgb(236 230 220 / 0.08)');
  });
});

describe('the action text in light', () => {
  it('is the action indigo itself, so the light theme does not change', () => {
    const { hex } = paletteOf('light');
    expect(hex('--color-action-text')).toBe('#1e3a8a');
    expect(hex('--color-action-text')).toBe(hex('--color-action'));
  });
});

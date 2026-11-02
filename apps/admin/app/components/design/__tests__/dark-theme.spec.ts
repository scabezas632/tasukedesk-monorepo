import { describe, expect, it } from 'vitest';
import { colorTokensWithoutDarkValue, darkBlockCount, darkBlockText, darkTokens, isColorToken, LAYERS, luminance, paletteOf, rootTokens, stylesheet } from './theme-palette';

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

  it('makes each higher layer a lighter surface, from the rail at the back to what pops above the page', () => {
    const ladder = ['--color-rail', '--color-ground', '--color-surface-sunken', '--color-surface', '--color-surface-pane', '--color-surface-pop'];
    for (const name of ladder) expect(hex(name), name).not.toBe('');
    for (const [index, name] of ladder.slice(1).entries()) expect(lift(name), `${name} over ${ladder[index]!}`).toBeGreaterThan(lift(ladder[index]!));
  });

  it('keeps the selected row a wash lighter than the surface it lies on', () => {
    expect(lift('--color-selected')).toBeGreaterThan(lift('--color-surface'));
  });

  it('draws the faint edge as a light line, because a dark one would vanish', () => {
    expect(raw('--color-line-tint')).toMatch(/^rgb\((\d+) (\d+) (\d+) \/ 0\.\d+\)$/);
    const [, red] = /^rgb\((\d+)/.exec(raw('--color-line-tint')) ?? [];
    expect(Number(red)).toBeGreaterThan(128);
  });

  it.each(['raised', 'pane', 'pop'] as const)('keeps the %s shadow tinted towards indigo, never black', (level) => {
    const colors = [...raw(`--shadow-${level}`).matchAll(/rgb\((\d+) (\d+) (\d+) \//g)];
    expect(colors.length).toBeGreaterThan(0);
    for (const [, r, g, b] of colors) {
      expect(Number(b)).toBeGreaterThan(Number(r));
      expect(Number(b)).toBeGreaterThan(Number(g));
    }
  });

  it('strengthens the seal tint and keeps the tape nearly opaque, so both still read on a dark ground', () => {
    expect(Number(raw('--seal-tint'))).toBeGreaterThan(Number(paletteOf('light').raw('--seal-tint')));
    expect(Number(raw('--tape-alpha'))).toBeGreaterThanOrEqual(Number(paletteOf('light').raw('--tape-alpha')));
  });

  it('changes the ink on the action, which turns light', () => {
    expect(lift('--color-action')).toBeGreaterThan(lift('--color-action-ink'));
    expect(lift('--color-action-hover')).toBeGreaterThan(lift('--color-action'));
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

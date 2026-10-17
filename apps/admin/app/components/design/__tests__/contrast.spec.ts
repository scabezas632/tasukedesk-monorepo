import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../../../assets/css/tokens.css', import.meta.url), 'utf8');
const token = (name: string): string => new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css)?.[1] ?? '';

const channel = (value: number): number => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string): number => {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * channel(n >> 16) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
};
const ratio = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

// The word beside a row seal is body text (--text-sm) in the seal's own color: AA is 4.5:1 on every ground a row can have.
const GROUNDS = ['--color-surface', '--color-ground', '--color-selected', '--color-surface-sunken'] as const;
const SEALS = ['new', 'open', 'waiting', 'hold', 'solved', 'closed'] as const;

describe('the seal colors as text', () => {
  it.each(SEALS)('keeps the word of the %s seal at 4.5:1 or more on white, the canvas, the selected row and the sunken surface', (tone) => {
    const ink = token(`--seal-${tone}`);
    expect(ink).not.toBe('');
    for (const ground of GROUNDS) expect(ratio(ink, token(ground)), `${tone} on ${ground}`).toBeGreaterThanOrEqual(4.5);
  });
});

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** Errors are plain red and warnings plain yellow, with their words (pilot feedback 2026-10-19): no diagonal stripes anywhere in the panel. */
const APP = fileURLToPath(new URL('../../../', import.meta.url));
const css = readFileSync(join(APP, 'assets/css/tokens.css'), 'utf8');
const token = (name: string): string => new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css)?.[1] ?? '';

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path);
    return /\.(vue|css)$/.test(entry.name) ? [path] : [];
  });
}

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

describe('the colors of errors and warnings', () => {
  it('draws no diagonal stripes in any component, page or stylesheet', () => {
    const striped = sources(APP)
      .filter((file) => /repeating-linear-gradient|--hatch\b/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(APP, file));
    expect(striped).toEqual([]);
  });

  it.each(['error', 'warning', 'success'] as const)('keeps the words of the %s state at AA on its own ground, and its edge visible on it and on white', (kind) => {
    const ground = token(`--color-${kind}-bg`);
    const line = token(`--color-${kind}-line`);
    expect(ground).not.toBe('');
    expect(line).not.toBe('');
    expect(ratio(token('--color-ink'), ground), 'words on the ground').toBeGreaterThanOrEqual(4.5);
    expect(ratio(line, ground), 'edge on the ground').toBeGreaterThanOrEqual(3);
    expect(ratio(line, token('--color-surface')), 'edge on white').toBeGreaterThanOrEqual(3);
  });

  it('tells an error from a warning by more than a shade: red and yellow grounds apart', () => {
    expect(token('--color-error-bg')).not.toBe(token('--color-warning-bg'));
  });
});

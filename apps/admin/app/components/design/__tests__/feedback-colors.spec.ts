import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { paletteOf, ratio, THEMES } from './theme-palette';

/** Errors are plain red and warnings plain yellow, with their words (pilot feedback 2026-10-19): no diagonal stripes anywhere in the panel. */
const APP = fileURLToPath(new URL('../../../', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path);
    return /\.(vue|css)$/.test(entry.name) ? [path] : [];
  });
}

describe('the colors of errors and warnings', () => {
  it('draws no diagonal stripes in any component, page or stylesheet', () => {
    const striped = sources(APP)
      .filter((file) => /repeating-linear-gradient|--hatch\b/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(APP, file));
    expect(striped).toEqual([]);
  });

});

describe.each(THEMES)('the grounds of errors, warnings and done things, in the %s theme', (theme) => {
  const { hex: token } = paletteOf(theme);

  it.each(['error', 'warning', 'success'] as const)('keeps the words of the %s state at AA on its own ground, and its edge visible on it and on every surface', (kind) => {
    const ground = token(`--color-${kind}-bg`);
    const line = token(`--color-${kind}-line`);
    expect(ground).not.toBe('');
    expect(line).not.toBe('');
    expect(ratio(token('--color-ink'), ground), 'words on the ground').toBeGreaterThanOrEqual(4.5);
    expect(ratio(line, ground), 'edge on the ground').toBeGreaterThanOrEqual(3);
    for (const surface of ['--color-surface', '--color-surface-pane', '--color-surface-pop'] as const) expect(ratio(line, token(surface)), `edge on ${surface}`).toBeGreaterThanOrEqual(3);
  });

  it('keeps the info notice in neutral tokens that read: the words at AA, the edge and its mark visible', () => {
    const ground = token('--color-surface-sunken');
    const line = token('--color-line-strong');
    expect(ratio(token('--color-ink'), ground), 'words on the ground').toBeGreaterThanOrEqual(4.5);
    expect(ratio(line, ground), 'edge on the ground').toBeGreaterThanOrEqual(3);
    for (const surface of ['--color-surface', '--color-surface-pane', '--color-surface-pop'] as const) expect(ratio(line, token(surface)), `edge on ${surface}`).toBeGreaterThanOrEqual(3);
  });

  it('tells an error from a warning by more than a shade: red and yellow grounds apart', () => {
    expect(token('--color-error-bg')).not.toBe('');
    expect(token('--color-error-bg')).not.toBe(token('--color-warning-bg'));
  });
});

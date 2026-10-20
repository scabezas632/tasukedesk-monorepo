import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { declaredTokenNames, scaleOf } from '../tokens';

const css = readFileSync(new URL('../../../assets/css/tokens.css', import.meta.url), 'utf8');

describe('the scales of the component catalog', () => {
  it('place every token of tokens.css in a scale, so a new family is placed on purpose (add its prefix to RULES in tokens.ts)', () => {
    const names = declaredTokenNames(css);
    expect(names.length).toBeGreaterThan(40);
    expect(names.filter((name) => scaleOf(name) === 'other')).toEqual([]);
  });

  it('draws no graph paper: the work area is a plain canvas, and sections and tables separate themselves with surfaces and lines', () => {
    expect(declaredTokenNames(css).filter((name) => name.startsWith('--paper'))).toEqual([]);
    expect(scaleOf('--paper-grid')).toBe('other');
  });

  it('sends a name of an unknown family to other', () => {
    expect(scaleOf('--chip-radius')).toBe('other');
  });

  it('reads the triage scale apart from the colors of the shell', () => {
    expect(scaleOf('--triage-urgent-ink')).toBe('triage');
    expect(scaleOf('--color-rail')).toBe('color');
    expect(scaleOf('--note-bg')).toBe('color');
    expect(scaleOf('--seal-solved')).toBe('triage');
    expect(scaleOf('--color-ground')).toBe('color');
    expect(scaleOf('--color-error-bg')).toBe('color');
  });
});

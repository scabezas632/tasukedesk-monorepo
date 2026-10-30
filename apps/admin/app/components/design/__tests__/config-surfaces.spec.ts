import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** Findings of the configuration critique (2026-10-20) kept from coming back: each is read in the sources, as a colour or a face is a matter of the stylesheet. */
const APP = fileURLToPath(new URL('../../../', import.meta.url));
const tokens = readFileSync(join(APP, 'assets/css/tokens.css'), 'utf8');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path);
    return /\.(vue|css)$/.test(entry.name) ? [path] : [];
  });
}
const matching = (dir: string, pattern: RegExp): string[] => sources(join(APP, dir)).filter((file) => pattern.test(readFileSync(file, 'utf8'))).map((file) => relative(APP, file).split(sep).join('/'));

describe('the configuration screens', () => {
  // The priority inks are for the tape alone; `--triage-urgent-ink` is white, so an error written in it could not be read on a white card.
  it('write no text in a priority colour: an error takes the error colours', () => {
    expect(matching('components/config', /--triage-/)).toEqual([]);
  });

  // A thick coloured edge on one side of a card or notice is a costume, not a state (DESIGN.md, Don'ts).
  it('draw no side tab: no edge of more than 1 px on one side of a block', () => {
    expect(matching('components/config', /border-(inline-start|inline-end|left|right):\s*([2-9]|\d{2,})px/)).toEqual([]);
  });
});

describe('the faces of the panel', () => {
  it('name no face outside the tokens: code takes --font-mono', () => {
    expect(tokens).toMatch(/--font-mono:/);
    expect(matching('', /SFMono|ui-monospace/)).toEqual(['assets/css/tokens.css']);
    expect(matching('', /var\(--font-mono,/)).toEqual([]); // the token exists: no fallback that hides its absence
  });
});

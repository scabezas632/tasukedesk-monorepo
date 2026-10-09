import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const appRoot = join(import.meta.dirname, '..', '..');

function sourcesUnder(directory: string): string[] {
  return readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((path) => /\.(ts|vue)$/.test(path) && !path.includes('__tests__'))
    .map((path) => join(directory, path));
}

// The panel runs in the browsers its people use. A regular expression with a lookbehind does not parse in every one of
// them (Safari before 16.4 rejects it), and a syntax error there stops the whole module, not just one form.
describe('code that runs in the browser', () => {
  it('uses no regular expression lookbehind', () => {
    const offenders = sourcesUnder(appRoot).filter((path) => /\(\?<[=!]/.test(readFileSync(path, 'utf8')));
    expect(offenders.map((path) => relative(appRoot, path))).toEqual([]);
  });
});

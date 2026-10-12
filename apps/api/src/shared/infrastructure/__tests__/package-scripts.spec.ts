import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Review round 3: the package that becomes the image (`pnpm deploy`) names no script that runs test code (the fake of Google, fixtures): test-only, never shipped. */
describe('the scripts of the API package', () => {
  it('runs nothing under test/ except the test runners themselves', () => {
    const { scripts } = JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };
    const runsTestCode = Object.entries(scripts).filter(([, command]) => /\btest\/support\//.test(command));
    expect(runsTestCode).toEqual([]);
  });
});

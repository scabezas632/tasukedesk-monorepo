// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain ES module without types; only its exported function is used here
import { brandModules } from '../../../scripts/encode-brand.mjs';

describe('scripts/encode-brand.mjs', () => {
  const modules = (brandModules as () => Record<string, string>)();

  it('writes every embedded brand module, the bundled face among them', () => {
    expect(Object.keys(modules).sort()).toEqual(['brand-font.ts', 'seal-font.ts', 'tasu-art.ts']);
  });

  it.each(['brand-font.ts', 'seal-font.ts', 'tasu-art.ts'])('regenerates %s exactly as it is committed', (file) => {
    expect(modules[file]).toBe(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
  });
});

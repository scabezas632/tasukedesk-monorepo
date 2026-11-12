// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { UNICODE_RANGE } from '../brand-font.js';

describe('the range of the bundled face', () => {
  it('covers exactly the characters of the subset (provenance.json)', () => {
    const provenance = JSON.parse(readFileSync(new URL('../../brand/provenance.json', import.meta.url), 'utf8')) as { subsets: Record<string, { unicodes: string }> };
    expect(UNICODE_RANGE).toBe(provenance.subsets['plus-jakarta-sans-latin.woff2']?.unicodes);
  });
});

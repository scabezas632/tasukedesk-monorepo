// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BRAND_FONT_WOFF2 } from '../brand-font.js';
import { SEAL_FONT_WOFF2 } from '../seal-font.js';
import { TASU_ART } from '../tasu-art.js';

const files = { inboxZero: 'tasu-inbox-zero.webp', fixing: 'tasu-fixing.webp', searching: 'tasu-searching.webp' } as const;

describe('Tasu art', () => {
  it.each(Object.entries(files))('embeds %s exactly as the WebP file of the folder (run scripts/encode-brand.mjs after changing it)', (pose, file) => {
    const embedded = TASU_ART[pose as keyof typeof files].replace('data:image/webp;base64,', '');
    expect(Buffer.from(embedded, 'base64').equals(readFileSync(new URL(`../${file}`, import.meta.url)))).toBe(true);
  });
});

describe('the seal font', () => {
  it('embeds the Klee One slice exactly as the file of the folder (run scripts/encode-brand.mjs after changing it)', () => {
    expect(Buffer.from(SEAL_FONT_WOFF2, 'base64').equals(readFileSync(new URL('../klee-one-seal.woff2', import.meta.url)))).toBe(true);
  });
});

describe('the brand font', () => {
  it('embeds the Plus Jakarta Sans subset exactly as the file of the folder (provenance.json says how it was made)', () => {
    expect(Buffer.from(BRAND_FONT_WOFF2, 'base64').equals(readFileSync(new URL('../plus-jakarta-sans-latin.woff2', import.meta.url)))).toBe(true);
  });

  it('is the file provenance.json describes, byte for byte', () => {
    const file = readFileSync(new URL('../plus-jakarta-sans-latin.woff2', import.meta.url));
    const provenance = JSON.parse(readFileSync(new URL('../provenance.json', import.meta.url), 'utf8')) as { subsets: Record<string, { sha256: string; bytes: number }> };
    const entry = provenance.subsets['plus-jakarta-sans-latin.woff2'];
    expect(createHash('sha256').update(file).digest('hex')).toBe(entry?.sha256);
    expect(file.byteLength).toBe(entry?.bytes);
  });
});

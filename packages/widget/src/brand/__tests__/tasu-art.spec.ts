// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TASU_ART } from '../tasu-art.js';

const files = { inboxZero: 'tasu-inbox-zero.webp', fixing: 'tasu-fixing.webp', searching: 'tasu-searching.webp' } as const;

describe('Tasu art', () => {
  it.each(Object.entries(files))('embeds %s exactly as the WebP file of the folder (run scripts/encode-brand.mjs after changing it)', (pose, file) => {
    const embedded = TASU_ART[pose as keyof typeof files].replace('data:image/webp;base64,', '');
    expect(Buffer.from(embedded, 'base64').equals(readFileSync(new URL(`../${file}`, import.meta.url)))).toBe(true);
  });
});

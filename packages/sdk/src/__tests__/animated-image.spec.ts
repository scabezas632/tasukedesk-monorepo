import { describe, expect, it } from 'vitest';
import { isAnimatedWebp } from '../animated-image.js';

/** The first bytes of a WebP: `flags` are those of its extended header. */
const webp = (kind: 'VP8 ' | 'VP8L' | 'VP8X', flags = 0): Blob => new Blob([new TextEncoder().encode('RIFF0000WEBP'), new TextEncoder().encode(kind), new Uint8Array([10, 0, 0, 0, flags, 0, 0, 0])]);

describe('isAnimatedWebp (ADR-0179 §9)', () => {
  it('is what its header says: one that moves, alone or with transparency', async () => {
    expect([await isAnimatedWebp(webp('VP8X', 0x02)), await isAnimatedWebp(webp('VP8X', 0x12))]).toEqual([true, true]);
  });

  it.each([
    ['a still one', webp('VP8 ', 0x02)],
    ['a still one without loss', webp('VP8L', 0x02)],
    ['a still one with transparency', webp('VP8X', 0x10)],
    ['half a header', webp('VP8X', 0x02).slice(0, 20)],
    ['nothing', new Blob([])],
    ['a file of another kind', new Blob(['GIF89a, and what follows is long enough'])],
  ])('is not %s', async (_name, image) => {
    expect(await isAnimatedWebp(image)).toBe(false);
  });
});

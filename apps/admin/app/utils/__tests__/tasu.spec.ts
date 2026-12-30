import { readFileSync } from 'node:fs';
import { TasuCategory } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { TASU_CATEGORIES, TASU_POSES, readStoredTasuCategory, storeTasuCategory, tasuPicture } from '../tasu';

/** The pixels of a WebP: of its canvas (VP8X), or of its only frame (lossy VP8, lossless VP8L). */
function webpSize(file: Buffer): readonly [number, number] {
  const kind = file.toString('latin1', 12, 16);
  if (kind === 'VP8X') return [file.readUIntLE(24, 3) + 1, file.readUIntLE(27, 3) + 1];
  if (kind === 'VP8 ') return [file.readUInt16LE(26) & 0x3fff, file.readUInt16LE(28) & 0x3fff];
  const bits = file.readUInt32LE(21);
  return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
}

/** ADR-0185: every pose of Tasu exists in every category of the brand, at the size the page keeps for it. */
describe('the pictures of Tasu', () => {
  it('has the categories a brand can choose, General first', () => {
    expect(TASU_CATEGORIES[0]).toBe('general');
    expect([...TASU_CATEGORIES].sort()).toEqual(Object.values(TasuCategory).sort());
  });

  it.each(TASU_CATEGORIES.flatMap((category) => TASU_POSES.map((pose) => [category, pose] as const)))('has the file of %s, %s, at its size', (category, pose) => {
    const { src, width, height } = tasuPicture(pose, category);
    expect(src).toBe(category === 'general' ? `/brand/tasu-${pose}.webp` : `/brand/tasu-${pose}-${category}.webp`);
    expect([width, height]).toEqual(webpSize(readFileSync(new URL(`../../../public${src}`, import.meta.url))));
  });

  it('shows General for a category this panel does not know, which a newer API may answer', () => {
    expect(tasuPicture('hello', 'space')).toEqual(tasuPicture('hello', 'general'));
  });
});

describe('the category this browser saw last (ADR-0185 §3)', () => {
  const storageOf = (values = new Map<string, string>()) => ({ getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) });

  it('is General in a browser that saw none, or holds something else', () => {
    expect(readStoredTasuCategory(storageOf())).toBe('general');
    expect(readStoredTasuCategory(storageOf(new Map([['tasuke.tasu-category', 'space']])))).toBe('general');
    expect(readStoredTasuCategory(null)).toBe('general');
  });

  it('is kept for the pages before the sign-in, and a refused storage is not an error', () => {
    const storage = storageOf();
    storeTasuCategory('construction', storage);
    expect(readStoredTasuCategory(storage)).toBe('construction');
    const refuse = (): never => {
      throw new Error('SecurityError');
    };
    expect(() => storeTasuCategory('construction', { getItem: refuse, setItem: refuse })).not.toThrow();
    expect(readStoredTasuCategory({ getItem: refuse, setItem: refuse })).toBe('general');
  });
});

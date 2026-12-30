import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FileTasuImageSource } from '../file-tasu-image.source.js';

const WEBP = Buffer.from('RIFF....WEBP');
const reading = (files: Record<string, Buffer>) => (path: string): Buffer => {
  const found = files[path];
  if (found === undefined) throw new Error(`ENOENT ${path}`);
  return found;
};

/** ADR-0185 §4: the images of Tasu that the widget does not carry, read when the API starts. */
describe('FileTasuImageSource', () => {
  it('has each pose of each category that is not General, with the SHA-256 of its bytes', () => {
    const source = new FileTasuImageSource('/app/widget', reading({ '/app/widget/tasu/construction/searching.webp': WEBP }));
    expect(source.image('construction', 'searching').unwrap()).toEqual({ bytes: WEBP, hash: createHash('sha256').update(WEBP).digest('base64url') });
    expect(source.missing()).toEqual(['tasu/construction/inbox-zero.webp', 'tasu/construction/fixing.webp']);
  });

  it.each([
    ['General, which the widget carries', 'general', 'searching'],
    ['a category it does not know', 'space', 'searching'],
    ['a pose the widget does not show', 'construction', 'avatar'],
    ['a way out of its folder', '..', '../tasuke-widget.js'],
    ['a name every object has', 'construction', 'constructor'],
  ])('has none for %s', (_, category, pose) => {
    expect(new FileTasuImageSource('/app/widget', () => WEBP).image(category, pose).isNone()).toBe(true);
  });

  it('finds every one of them where the widget keeps the originals of what is served', () => {
    const originals = fileURLToPath(new URL('../../../../../../../packages/widget/src/brand/', import.meta.url));
    expect(existsSync(originals)).toBe(true);
    expect(new FileTasuImageSource(originals).missing()).toEqual([]);
  });
});

import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The seals cut six kanji in Klee One. The face is served from slices of the package (assets/css/fonts.css) so that its 2 MB Japanese file is never shipped: a package update that moves a kanji to another slice would
// silently draw it in a fallback face, so the slices named here must exist and must hold the code points.
const fonts = readFileSync(new URL('../../../assets/css/fonts.css', import.meta.url), 'utf8');
const packageCss = readFileSync(new URL('../../../../node_modules/@fontsource/klee-one/600.css', import.meta.url), 'utf8');
const filesDirectory = new URL('../../../../node_modules/@fontsource/klee-one/files/', import.meta.url);

const KANJI = { 新: 0x65b0, 進: 0x9032, 待: 0x5f85, 止: 0x6b62, 済: 0x6e08, 閉: 0x9589 } as const;

const inRanges = (ranges: string, point: number): boolean =>
  ranges.split(',').some((part) => {
    const [from, to] = part.trim().replace(/^U\+/i, '').split('-').map((hex) => Number.parseInt(hex, 16)) as [number, number | undefined];
    return to === undefined ? point === from : point >= from && point <= to;
  });

/** The `src` file and `unicode-range` of every @font-face of a stylesheet. */
const faces = (css: string): Array<{ file: string; range: string }> =>
  [...css.matchAll(/@font-face\s*{([^}]*)}/g)].flatMap(([, body]) => {
    const file = /url\(['"]?[^)'"]*\/([^/)'"]+\.woff2)['"]?\)/.exec(body!)?.[1];
    const range = /unicode-range:\s*([^;]+);/.exec(body!)?.[1];
    return file === undefined || range === undefined ? [] : [{ file, range }];
  });

describe('the Klee One slices of the seals', () => {
  const ours = faces(fonts);
  const theirs = faces(packageCss);

  it('declare every kanji of the seals', () => {
    for (const [kanji, point] of Object.entries(KANJI)) expect(ours.some((face) => inRanges(face.range, point)), `${kanji} is declared in fonts.css`).toBe(true);
  });

  it('point at slice files that exist in the package', () => {
    expect(ours.length).toBeGreaterThanOrEqual(3);
    for (const face of ours) expect(existsSync(new URL(face.file, filesDirectory)), face.file).toBe(true);
  });

  it('are still the slices of the package that hold the kanji', () => {
    for (const [kanji, point] of Object.entries(KANJI)) {
      const declared = ours.filter((face) => inRanges(face.range, point)).map((face) => face.file);
      const holders = theirs.filter((face) => inRanges(face.range, point)).map((face) => face.file);
      expect(holders.length, `${kanji} is in a slice of the package`).toBeGreaterThan(0);
      expect(declared.some((file) => holders.includes(file)), `${kanji}: fonts.css names a slice that holds it (${holders.join(', ')})`).toBe(true);
    }
  });
});

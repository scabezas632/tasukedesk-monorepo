import { describe, expect, it } from 'vitest';
import { contrastRatio, parseHexColor } from '../../../shared/kernel/color-contrast.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { certificateBrandOf } from '../certificate-brand.js';

const { colors } = DEFAULT_PUBLIC_PAGE_APPEARANCE;
const hex = (value: string) => parseHexColor(value).unwrap();
const branded = (light: Partial<typeof colors.light>, logo = { light: null as string | null, dark: null as string | null }) => certificateBrandOf({ logo, colors: { ...colors, light: { ...colors.light, ...light } } });

/** ADR-0170 §7: the sheet is white wherever it is drawn, so it takes from the brand what shows on white. */
describe('what a certificate takes from the brand of its product', () => {
  it('is its logo and its colours for a light page, as the product chose them when they read on white', () => {
    expect(branded({ headerBackground: hex('#1e3a8a'), headerInk: hex('#ffffff'), ink: hex('#111827') }, { light: 'sun.png', dark: 'moon.png' })).toEqual({
      logo: 'sun.png', header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#585d68',
    });
  });

  it('is the only logo there is, or none', () => {
    expect([branded({}, { light: null, dark: 'moon.png' }).logo, branded({}).logo]).toEqual(['moon.png', null]);
  });

  it.each([['yellow', '#fde047', '#1f2937'], ['white', '#ffffff', '#9ca3af'], ['pale', '#f3f4f6', '#e5e7eb']])('reads on white with a %s brand, whose band stays as it is', (_, header, ink) => {
    const brand = branded({ headerBackground: hex(header), ink: hex(ink) });
    expect(brand.header).toBe(header);
    for (const color of [brand.accent, brand.ink, brand.soft]) expect(contrastRatio(color, hex('#ffffff'))).toBeGreaterThanOrEqual(4.5);
  });
});

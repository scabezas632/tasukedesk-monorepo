import { describe, expect, it } from 'vitest';
import type { HexColor } from '../color-contrast.js';
import { closestPassingColor, contrastRatio, hueGap, mix, parseHexColor, relativeLuminance } from '../color-contrast.js';

const hex = (value: string): HexColor => parseHexColor(value).unwrap();

describe('colour contrast (ADR-0107 §20)', () => {
  describe('parseHexColor', () => {
    it('accepts #rrggbb and normalises it to lower case', () => {
      expect(parseHexColor('#1E3A8A').unwrap()).toBe('#1e3a8a');
      expect(parseHexColor('#ffffff').unwrap()).toBe('#ffffff');
    });

    it.each(['#fff', '1e3a8a', '#1e3a8a80', '#1e3a8g', ' #1e3a8a', 'rgb(0,0,0)', 'red', ''])('rejects %j', (value) => {
      expect(parseHexColor(value).isNone()).toBe(true);
    });
  });

  it('computes the WCAG relative luminance of black and white', () => {
    expect(relativeLuminance(hex('#000000'))).toBe(0);
    expect(relativeLuminance(hex('#ffffff'))).toBe(1);
  });

  it.each([
    ['#ffffff', '#1e3a8a', 10.37],
    ['#ffffff', '#0f766e', 5.47],
    ['#111827', '#ffffff', 17.74],
    ['#000000', '#ffffff', 21],
  ])('computes the contrast ratio of %s on %s ≈ %d', (a, b, expected) => {
    expect(contrastRatio(hex(a), hex(b))).toBeCloseTo(expected, 1);
  });

  it('gives the same ratio whichever colour is the foreground', () => {
    expect(contrastRatio(hex('#1e3a8a'), hex('#ffffff'))).toBe(contrastRatio(hex('#ffffff'), hex('#1e3a8a')));
  });

  it('mixes like CSS color-mix(in srgb, a W%, b), rounding each channel', () => {
    const edge = mix(hex('#111827'), hex('#ffffff'), 0.51);
    expect(edge).toBe('#868991');
    expect(contrastRatio(edge, hex('#ffffff'))).toBeCloseTo(3.5, 1);
  });

  it('returns either end at weights 1 and 0', () => {
    expect(mix(hex('#111827'), hex('#ffffff'), 1)).toBe('#111827');
    expect(mix(hex('#111827'), hex('#ffffff'), 0)).toBe('#ffffff');
  });

  it.each([-0.1, 1.1, Number.NaN])('refuses a weight outside 0–1 (%d)', (weight) => {
    expect(() => mix(hex('#111827'), hex('#ffffff'), weight)).toThrow(RangeError);
  });

  it('says how far apart two hues are, the short way round, and nothing of a grey, which has none', () => {
    const gap = (a: string, b: string): number | undefined => hueGap(hex(a), hex(b));
    expect([gap('#ff0000', '#00ff00'), gap('#ff0000', '#ff00ff'), gap('#ff00ff', '#ff0000'), gap('#ff0000', '#800000')]).toEqual([120, 60, 60, 0]);
    expect([gap('#808080', '#ff0000'), gap('#ff0000', '#000000'), gap('#ff0000', '#7f7a7a')]).toEqual([undefined, undefined, undefined]);
  });

  describe('closestPassingColor', () => {
    const white = hex('#ffffff');
    const hueOf = (color: HexColor): number => {
      const [r, g, b] = [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16) / 255) as [number, number, number];
      const max = Math.max(r, g, b);
      const delta = max - Math.min(r, g, b);
      const sector = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
      return (sector * 60 + 360) % 360;
    };

    it('darkens the ADR edge #c9cdd6 on white (1.6:1) to the lightest passing grey of its hue, a smaller change than the #868991 (3.5:1) of the ADR', () => {
      const edge = hex('#c9cdd6');
      expect(contrastRatio(edge, white)).toBeCloseTo(1.6, 1);
      const suggestion = closestPassingColor(edge, white, 3);
      // HSL keeps the saturation of the edge, so it stays a little bluer than the ADR's mix of #111827 into white.
      expect(suggestion).toBe('#8d95a8');
      expect(contrastRatio(suggestion, white)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(suggestion, white)).toBeLessThan(3.05);
      expect(relativeLuminance(suggestion)).toBeGreaterThan(relativeLuminance(hex('#868991')));
    });

    it('keeps the hue while it moves the lightness', () => {
      const accent = hex('#93c5fd');
      const suggestion = closestPassingColor(accent, white, 4.5);
      expect(contrastRatio(suggestion, white)).toBeGreaterThanOrEqual(4.5);
      expect(Math.abs(hueOf(suggestion) - hueOf(accent))).toBeLessThan(3);
    });

    it('returns a colour that already passes unchanged', () => {
      expect(closestPassingColor(hex('#111827'), white, 4.5)).toBe('#111827');
    });

    it('lightens when lightening is the smaller change', () => {
      const ink = hex('#5b6170');
      const surface = hex('#111827');
      const suggestion = closestPassingColor(ink, surface, 4.5);
      expect(contrastRatio(suggestion, surface)).toBeGreaterThanOrEqual(4.5);
      expect(relativeLuminance(suggestion)).toBeGreaterThan(relativeLuminance(ink));
    });

    it('goes the other way when the nearer end can never reach the ratio', () => {
      const grey = hex('#777777');
      expect(contrastRatio(white, grey)).toBeLessThan(4.5);
      const suggestion = closestPassingColor(hex('#7a7a7a'), grey, 4.5);
      expect(contrastRatio(suggestion, grey)).toBeGreaterThanOrEqual(4.5);
      expect(relativeLuminance(suggestion)).toBeLessThan(relativeLuminance(grey));
    });

    it('falls back to black or white, whichever contrasts more, when no lightness reaches the ratio', () => {
      expect(closestPassingColor(hex('#7a7a7a'), hex('#777777'), 21)).toBe('#000000');
      expect(closestPassingColor(hex('#333333'), hex('#222222'), 21)).toBe('#ffffff');
    });
  });
});

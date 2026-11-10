import { describe, expect, it } from 'vitest';
import type { HexColor } from '../color-contrast.js';
import { contrastRatio, mix, parseHexColor, relativeLuminance } from '../color-contrast.js';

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
});

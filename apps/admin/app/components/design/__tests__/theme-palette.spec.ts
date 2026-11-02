import { describe, expect, it } from 'vitest';
import { luminance, over, ratio, rgb } from './theme-palette';

/** A value the helpers cannot read must fail the spec that asked: read as black, it would pass any contrast check against a light colour. */
describe('the contrast helpers', () => {
  const UNSUPPORTED = ['', '#fff', '#12345', '#1234567', '#12345g', '#gggggg', '123456', 'rgb(0 0 0 / 0.5)', 'var(--color-ink)', ' #123456'];

  it.each(UNSUPPORTED)('refuse %j, which is not a six-digit hex', (value) => {
    expect(() => rgb(value)).toThrow(/six-digit hex/);
    expect(() => luminance(value)).toThrow(/six-digit hex/);
    expect(() => ratio(value, '#ffffff')).toThrow(/six-digit hex/);
    expect(() => ratio('#ffffff', value)).toThrow(/six-digit hex/);
    expect(() => over(value, 0.5, '#ffffff')).toThrow(/six-digit hex/);
    expect(() => over('#ffffff', 0.5, value)).toThrow(/six-digit hex/);
  });

  it('read a six-digit hex, in either case', () => {
    expect(rgb('#0a0B0c')).toEqual([10, 11, 12]);
    expect(ratio('#000000', '#FFFFFF')).toBeCloseTo(21);
    expect(over('#000000', 0.5, '#ffffff')).toBe('#808080');
  });
});

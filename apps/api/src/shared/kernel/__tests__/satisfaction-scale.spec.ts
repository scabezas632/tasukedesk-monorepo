import { describe, expect, it } from 'vitest';
import { isLowRating, isPositiveRating, isRatingValidForScale, ratingValuesOf, SatisfactionScale } from '../satisfaction-scale.js';

describe('satisfaction scale (ADR-0086 §5, §7)', () => {
  it('lists rating values per scale', () => {
    expect(ratingValuesOf(SatisfactionScale.THUMBS)).toEqual([0, 1]);
    expect(ratingValuesOf(SatisfactionScale.ONE_TO_THREE)).toEqual([1, 2, 3]);
    expect(ratingValuesOf(SatisfactionScale.ONE_TO_FIVE)).toEqual([1, 2, 3, 4, 5]);
  });

  it('binarizes positives and lows per scale', () => {
    expect(isPositiveRating(SatisfactionScale.THUMBS, 1)).toBe(true);
    expect(isPositiveRating(SatisfactionScale.THUMBS, 0)).toBe(false);
    expect(isLowRating(SatisfactionScale.THUMBS, 0)).toBe(true);
    expect(isPositiveRating(SatisfactionScale.ONE_TO_THREE, 3)).toBe(true);
    expect(isLowRating(SatisfactionScale.ONE_TO_THREE, 1)).toBe(true);
    expect(isPositiveRating(SatisfactionScale.ONE_TO_FIVE, 4)).toBe(true);
    expect(isLowRating(SatisfactionScale.ONE_TO_FIVE, 2)).toBe(true);
  });

  it('validates ratings against the scale', () => {
    expect(isRatingValidForScale(SatisfactionScale.ONE_TO_FIVE, 3)).toBe(true);
    expect(isRatingValidForScale(SatisfactionScale.ONE_TO_FIVE, 0)).toBe(false);
  });
});

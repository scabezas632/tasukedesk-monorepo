/** ADR-0086 §5: the scale a product may use for CSAT; the survey stores the scale it was sent with. */
export const SatisfactionScale = {
  THUMBS: 'THUMBS',
  ONE_TO_THREE: 'ONE_TO_THREE',
  ONE_TO_FIVE: 'ONE_TO_FIVE',
} as const;
export type SatisfactionScale = (typeof SatisfactionScale)[keyof typeof SatisfactionScale];

export const SATISFACTION_SCALES: readonly SatisfactionScale[] = Object.freeze(Object.values(SatisfactionScale));

export function isSatisfactionScale(value: string): value is SatisfactionScale {
  return (SATISFACTION_SCALES as readonly string[]).includes(value);
}

/** Allowed rating values for each scale (what the confirmation page and email links offer). */
export function ratingValuesOf(scale: SatisfactionScale): readonly number[] {
  switch (scale) {
    case SatisfactionScale.THUMBS:
      return [0, 1]; // 0 = bad, 1 = good
    case SatisfactionScale.ONE_TO_THREE:
      return [1, 2, 3];
    case SatisfactionScale.ONE_TO_FIVE:
      return [1, 2, 3, 4, 5];
  }
}

/** ADR-0086 §7: fixed positive band per scale (for metrics binarization). */
export function isPositiveRating(scale: SatisfactionScale, rating: number): boolean {
  switch (scale) {
    case SatisfactionScale.THUMBS:
      return rating === 1;
    case SatisfactionScale.ONE_TO_THREE:
      return rating === 3;
    case SatisfactionScale.ONE_TO_FIVE:
      return rating === 4 || rating === 5;
  }
}

/** ADR-0086 §5: «low» threshold for reasons and bell — distinct from «not positive». */
export function isLowRating(scale: SatisfactionScale, rating: number): boolean {
  switch (scale) {
    case SatisfactionScale.THUMBS:
      return rating === 0;
    case SatisfactionScale.ONE_TO_THREE:
      return rating === 1;
    case SatisfactionScale.ONE_TO_FIVE:
      return rating === 1 || rating === 2;
  }
}

export function isRatingValidForScale(scale: SatisfactionScale, rating: number): boolean {
  return ratingValuesOf(scale).includes(rating);
}

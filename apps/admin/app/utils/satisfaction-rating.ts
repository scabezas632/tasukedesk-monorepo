/** The words of the thumbs scale, which stores bad as 0 and good as 1 (ADR-0086 §5); the numeric scales say their number. */
const LABELLED_SCALES: Readonly<Record<string, readonly number[]>> = { THUMBS: [0, 1] };

/** The label of a rating on its scale: «Mal»/«Bien» on the thumbs scale, the number on 1-3 and 1-5 and on a scale the panel does not know (`/v1` only grows). */
export function satisfactionRatingLabel(scale: string | null | undefined, rating: number, t: (key: string) => string): string {
  if (scale == null || LABELLED_SCALES[scale]?.includes(rating) !== true) return String(rating);
  return t(`config.satisfactionReport.rating.${scale}.${String(rating)}`);
}

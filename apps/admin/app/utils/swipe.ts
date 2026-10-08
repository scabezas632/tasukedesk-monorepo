export interface Point {
  readonly x: number;
  readonly y: number;
}

const MIN_DISTANCE = 60;

/** A swipe to the left asks for the next ticket and one to the right for the previous one. A short one is not meant, and a mostly vertical one is the reader scrolling. */
export function swipeDirection(start: Point, end: Point): 'next' | 'previous' | undefined {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (Math.abs(dx) < MIN_DISTANCE || Math.abs(dy) > Math.abs(dx) / 2) return undefined;
  return dx < 0 ? 'next' : 'previous';
}

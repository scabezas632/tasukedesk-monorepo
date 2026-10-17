/** How far in from an edge (px) a dragged card starts scrolling the board that way. */
export const EDGE_SCROLL_ZONE = 72;
/** The most a board scrolls in one frame (px), with the pointer on its edge or past it. */
export const EDGE_SCROLL_MAX_SPEED = 18;

export interface EdgeScrollOptions {
  readonly zone?: number;
  readonly maxSpeed?: number;
}

/**
 * The scroll of a board, in px per frame, for a drag whose pointer is at `pointerX` over the board's `box`: negative near the left edge, positive near the right one and zero away from
 * both. It grows with closeness to the edge, up to `maxSpeed` on the edge or past it. A zone never takes more than half of the board, so the two zones of a narrow board never meet.
 */
export function edgeScrollSpeed(pointerX: number, box: { readonly left: number; readonly right: number }, options: EdgeScrollOptions = {}): number {
  const width = box.right - box.left;
  if (width <= 0) return 0;
  const zone = Math.min(options.zone ?? EDGE_SCROLL_ZONE, width / 2);
  const maxSpeed = options.maxSpeed ?? EDGE_SCROLL_MAX_SPEED;
  const fromLeft = pointerX - box.left;
  if (fromLeft < zone) return -maxSpeed * Math.min(1, 1 - fromLeft / zone);
  const fromRight = box.right - pointerX;
  if (fromRight < zone) return maxSpeed * Math.min(1, 1 - fromRight / zone);
  return 0;
}

/** Whether a board can still scroll at `speed`: not back from its start, not forward from its end (within the fraction of a pixel a zoomed page leaves there), and not at no speed. */
export function canScrollToward(speed: number, metrics: { readonly scrollLeft: number; readonly scrollWidth: number; readonly clientWidth: number }): boolean {
  if (speed < 0) return metrics.scrollLeft > 0;
  if (speed > 0) return metrics.scrollLeft < metrics.scrollWidth - metrics.clientWidth - 1;
  return false;
}

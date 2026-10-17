import { describe, expect, it } from 'vitest';
import { canScrollToward, edgeScrollSpeed, EDGE_SCROLL_MAX_SPEED, EDGE_SCROLL_ZONE } from '../edge-scroll';

const box = { left: 100, right: 900 };

describe('the speed of a board scrolled by a drag near its edges', () => {
  it('is none while the pointer is away from both edges', () => {
    expect(edgeScrollSpeed(500, box)).toBe(0);
    expect(edgeScrollSpeed(box.left + EDGE_SCROLL_ZONE, box)).toBe(0);
    expect(edgeScrollSpeed(box.right - EDGE_SCROLL_ZONE, box)).toBe(0);
  });

  it('goes back near the left edge and forward near the right one', () => {
    expect(edgeScrollSpeed(box.left + 10, box)).toBeLessThan(0);
    expect(edgeScrollSpeed(box.right - 10, box)).toBeGreaterThan(0);
  });

  it('grows with closeness to the edge, up to the full speed on it or past it', () => {
    expect(edgeScrollSpeed(box.left + EDGE_SCROLL_ZONE / 2, box)).toBeCloseTo(-EDGE_SCROLL_MAX_SPEED / 2);
    expect(edgeScrollSpeed(box.right - EDGE_SCROLL_ZONE / 4, box)).toBeCloseTo((EDGE_SCROLL_MAX_SPEED * 3) / 4);
    expect(edgeScrollSpeed(box.left, box)).toBe(-EDGE_SCROLL_MAX_SPEED);
    expect(edgeScrollSpeed(box.left - 40, box)).toBe(-EDGE_SCROLL_MAX_SPEED);
    expect(edgeScrollSpeed(box.right + 40, box)).toBe(EDGE_SCROLL_MAX_SPEED);
  });

  it('takes its zone and top speed from the options', () => {
    expect(edgeScrollSpeed(box.left + 50, box, { zone: 100, maxSpeed: 10 })).toBeCloseTo(-5);
    expect(edgeScrollSpeed(box.left + 50, box, { zone: 40 })).toBe(0);
  });

  it('never lets the two zones of a narrow board meet: each takes at most half of it', () => {
    const narrow = { left: 0, right: 100 };
    expect(edgeScrollSpeed(50, narrow)).toBe(0);
    expect(edgeScrollSpeed(25, narrow)).toBeCloseTo(-EDGE_SCROLL_MAX_SPEED / 2);
  });

  it('is none for a board with no width', () => {
    expect(edgeScrollSpeed(100, { left: 100, right: 100 })).toBe(0);
  });
});

describe('whether the board can still scroll that way', () => {
  const metrics = { scrollLeft: 0, scrollWidth: 2000, clientWidth: 800 };

  it('cannot go back from the start, nor forward from the end', () => {
    expect(canScrollToward(-5, metrics)).toBe(false);
    expect(canScrollToward(5, metrics)).toBe(true);
    expect(canScrollToward(5, { ...metrics, scrollLeft: 1200 })).toBe(false);
    expect(canScrollToward(-5, { ...metrics, scrollLeft: 1200 })).toBe(true);
  });

  it('tolerates the fraction of a pixel a zoomed page leaves at the end', () => {
    expect(canScrollToward(5, { ...metrics, scrollLeft: 1199.5 })).toBe(false);
  });

  it('does not move at no speed', () => {
    expect(canScrollToward(0, { ...metrics, scrollLeft: 600 })).toBe(false);
  });
});

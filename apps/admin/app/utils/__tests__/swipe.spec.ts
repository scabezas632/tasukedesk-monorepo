import { describe, expect, it } from 'vitest';
import { swipeDirection } from '../swipe';

describe('a swipe on the ticket', () => {
  it('to the left goes to the next ticket, to the right to the previous one', () => {
    expect(swipeDirection({ x: 300, y: 400 }, { x: 150, y: 410 })).toBe('next');
    expect(swipeDirection({ x: 100, y: 400 }, { x: 260, y: 395 })).toBe('previous');
  });

  it('needs to be long enough to be meant', () => {
    expect(swipeDirection({ x: 300, y: 400 }, { x: 260, y: 400 })).toBeUndefined();
  });

  it('is not a swipe when it is mostly vertical: that is the reader scrolling', () => {
    expect(swipeDirection({ x: 300, y: 300 }, { x: 200, y: 500 })).toBeUndefined();
  });
});

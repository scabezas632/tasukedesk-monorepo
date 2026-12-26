import { describe, expect, it } from 'vitest';
import { toolsThatFit } from '../toolbar';

describe('the tools that fit the bar of the editor', () => {
  it('keeps every tool when the width is not known yet, or when they all fit', () => {
    expect(toolsThatFit(undefined, 5, false)).toBe(5);
    expect(toolsThatFit(5 * 32 + 4 * 4, 5, false)).toBe(5);
  });

  it('leaves room for ⋯ when some tools must go into it', () => {
    expect(toolsThatFit(5 * 32 + 4 * 4 - 1, 5, false)).toBe(3); // four would need 4 × 32 + 4 × 4 + 32
    expect(toolsThatFit(4 * 32 + 4 * 4 + 32, 4, true)).toBe(4); // ⋯ stays for the tools that always live in it
  });

  it('keeps none when not even ⋯ has room beside one', () => {
    expect(toolsThatFit(40, 3, false)).toBe(0);
    expect(toolsThatFit(0, 3, false)).toBe(0);
  });
});

describe('the tools that fit a bar of bigger squares (the sheet of an article)', () => {
  it('counts them by their own size and gap', () => {
    expect(toolsThatFit(11 * 40, 10, true, 40, 0)).toBe(10);
    expect(toolsThatFit(6 * 40, 10, true, 40, 0)).toBe(5);
  });
});

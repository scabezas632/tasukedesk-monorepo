import { describe, expect, it } from 'vitest';
import { settleInTurns } from '../settle-in-turns';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('settleInTurns', () => {
  it('settles every item in the order given, whatever order they finish in', async () => {
    const results = await settleInTurns([30, 10, 20], 2, async (ms) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      if (ms === 10) throw new Error('ten');
      return ms * 2;
    });

    expect(results.map((result) => (result.status === 'fulfilled' ? result.value : (result.reason as Error).message))).toEqual([60, 'ten', 40]);
  });

  it('never runs more than the limit at once, and starts the next as soon as one ends', async () => {
    let running = 0;
    let most = 0;
    const started: number[] = [];
    await settleInTurns([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
      started.push(item);
      running += 1;
      most = Math.max(most, running);
      await tick();
      running -= 1;
    });

    expect(most).toBe(3);
    expect(started).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('runs one at a time when the limit is not a positive number', async () => {
    for (const limit of [Number.NaN, 0, -2]) {
      const results = await settleInTurns(['a', 'b'], limit, (item) => Promise.resolve(item.toUpperCase()));
      expect(results).toEqual([
        { status: 'fulfilled', value: 'A' },
        { status: 'fulfilled', value: 'B' },
      ]);
    }
  });

  it('settles nothing for no items', async () => {
    expect(await settleInTurns([], 4, () => Promise.resolve(1))).toEqual([]);
  });
});

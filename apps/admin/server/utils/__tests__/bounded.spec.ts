import { describe, expect, it } from 'vitest';
import { mapBounded } from '../bounded';

/** A call the test answers when it wants, so it can count how many are on their way at once. */
function gate() {
  const waiting: Array<{ item: number; resolve: (value: string) => void; reject: (error: Error) => void }> = [];
  let inFlight = 0;
  let peak = 0;
  const call = (item: number): Promise<string> =>
    new Promise<string>((resolve, reject) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      waiting.push({
        item,
        resolve: (value) => {
          inFlight -= 1;
          resolve(value);
        },
        reject: (error: Error) => {
          inFlight -= 1;
          reject(error);
        },
      });
    });
  return { call, waiting, peak: () => peak };
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('mapBounded', () => {
  it('never has more than the limit on its way at once, and answers in the order of the items', async () => {
    const { call, waiting, peak } = gate();
    const result = mapBounded([1, 2, 3, 4, 5, 6, 7], 3, call);
    await settle();
    expect(waiting.map((entry) => entry.item)).toEqual([1, 2, 3]);
    for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
      next.resolve(`r${String(next.item)}`);
      await settle();
    }
    expect(await result).toEqual(['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7']);
    expect(peak()).toBe(3);
  });

  it('fails with the first failure and starts nothing after it', async () => {
    const { call, waiting } = gate();
    const result = mapBounded([1, 2, 3, 4], 2, call);
    await settle();
    waiting[0]?.reject(new Error('down'));
    await expect(result).rejects.toThrow('down');
    await settle();
    expect(waiting.map((entry) => entry.item)).toEqual([1, 2]);
  });

  it('answers an empty list without calling', async () => {
    const { call, waiting } = gate();
    expect(await mapBounded([], 4, call)).toEqual([]);
    expect(waiting).toHaveLength(0);
  });
});

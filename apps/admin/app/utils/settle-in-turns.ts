/**
 * Runs `task` over every item with at most `limit` running at once, the next starting as soon as one ends, and settles each like `Promise.allSettled`, in the order the
 * items were given. For a change that the panel makes product by product: a dozen products must not mean a dozen calls at the same instant. A limit that is not a
 * positive number runs one at a time.
 */
export async function settleInTurns<T, R>(items: readonly T[], limit: number, task: (item: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const results = new Array<PromiseSettledResult<R>>(items.length);
  let next = 0;
  async function lane(): Promise<void> {
    while (next < items.length) {
      const index = next;
      next += 1;
      try {
        results[index] = { status: 'fulfilled', value: await task(items[index] as T) };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  }
  const lanes = Number.isFinite(limit) && limit >= 1 ? Math.floor(limit) : 1;
  await Promise.all(Array.from({ length: Math.min(lanes, items.length) }, () => lane()));
  return results;
}

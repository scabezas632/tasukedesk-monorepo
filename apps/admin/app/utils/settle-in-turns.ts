/**
 * Runs `task` over every item with at most `limit` running at once, the next starting as soon as one ends, and settles each like `Promise.allSettled`, in the order the
 * items were given. For a change that the panel makes product by product: a dozen products must not mean a dozen calls at the same instant.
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
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, () => lane()));
  return results;
}

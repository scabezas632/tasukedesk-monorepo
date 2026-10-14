/**
 * Maps the items with an async call, at most `limit` of them on their way at once, and answers in the order of the items. A route that fans out one API call per
 * item of a page uses it, so that one request of the browser never turns into a burst of hundreds of calls to the API. The first failure fails the whole map and
 * nothing more is started after it.
 */
export async function mapBounded<T, R>(items: readonly T[], limit: number, call: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const index = next;
      next += 1;
      try {
        results[index] = await call(items[index] as T);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return results;
}

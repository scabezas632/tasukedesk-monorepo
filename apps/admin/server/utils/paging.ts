/**
 * Reads every page of a cursor-paginated list of the API (a directory is small: statuses, topics, teams and agents of one product). A failure of any page fails the read, because half
 * a directory would turn ids into wrong names. `maxPages` is a stop for a list that never ends, and reaching it with a cursor still left is a failure too, never a shorter list.
 */
export async function collectPages<T>(fetchPage: (cursor?: string) => Promise<{ readonly items: readonly T[]; readonly nextCursor: string | null }>, options: { readonly maxPages?: number } = {}): Promise<T[]> {
  const maxPages = options.maxPages ?? 50;
  const all: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await fetchPage(cursor);
    all.push(...result.items);
    if (result.nextCursor === null) return all;
    cursor = result.nextCursor;
  }
  throw new Error(`The list has more than ${String(maxPages)} pages`);
}

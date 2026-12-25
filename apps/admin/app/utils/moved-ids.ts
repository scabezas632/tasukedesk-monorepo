/** The order of a list with one of its ids moved by one place, or `undefined` when it cannot move that way. */
export function movedIds(ids: readonly string[], id: string, offset: -1 | 1): string[] | undefined {
  const index = ids.indexOf(id);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= ids.length) return undefined;
  const next = [...ids];
  next[index] = ids[target] ?? id;
  next[target] = id;
  return next;
}

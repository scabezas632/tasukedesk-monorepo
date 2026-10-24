/** The ticket next to this one in the queue, or none at the ends: the queue does not wrap. With nothing selected (or a selection that left the queue) the first one. */
export function neighbour(ids: readonly string[], current: string | undefined, delta: 1 | -1): string | undefined {
  const index = current === undefined ? -1 : ids.indexOf(current);
  if (index === -1) return ids[0];
  return ids[index + delta];
}

/**
 * The ticket to open when the agent goes to the next or the previous one. On the last ticket of what is loaded, "next" is on the following page: it is loaded first, and `ids` is read again
 * after, because loading adds to it. A page that cannot be loaded (the list says so itself) leaves the agent where they are: no target. `loadMore` is the list's, which does nothing when there
 * is no next page.
 */
export async function stepTarget(direction: 'next' | 'previous', ids: () => readonly string[], current: string | undefined, loadMore: () => Promise<void>): Promise<string | undefined> {
  if (direction === 'next' && current !== undefined && ids().indexOf(current) === ids().length - 1) await loadMore();
  const target = neighbour(ids(), current, direction === 'next' ? 1 : -1);
  return target === current ? undefined : target;
}

/** `left` and `right` are the board's (ADR-0064 §7): the table ignores them. `select` marks the ticket with the focus for a bulk action (ADR-0084 §7). */
export type QueueKey = 'next' | 'previous' | 'left' | 'right' | 'close' | 'select';

interface KeyLike {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly target?: EventTarget | null | { readonly tagName?: string; readonly isContentEditable?: boolean };
}

const FIELDS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/** What a key means to the queue: j/k and the up/down arrows move, h/l and the left/right arrows go sideways on the board, x marks, Escape closes. A key typed into a field, or part of a shortcut, is not the queue's. */
export function queueKey(event: KeyLike): QueueKey | undefined {
  if (event.altKey || event.ctrlKey || event.metaKey) return undefined;
  const target = event.target as { tagName?: string; isContentEditable?: boolean } | null | undefined;
  if (target != null && (FIELDS.has(target.tagName ?? '') || target.isContentEditable === true)) return undefined;
  if (event.key === 'j' || event.key === 'ArrowDown') return 'next';
  if (event.key === 'k' || event.key === 'ArrowUp') return 'previous';
  if (event.key === 'h' || event.key === 'ArrowLeft') return 'left';
  if (event.key === 'l' || event.key === 'ArrowRight') return 'right';
  if (event.key === 'x') return 'select';
  if (event.key === 'Escape') return 'close';
  return undefined;
}

/** The ticket next to this one in the queue, or none at the ends: the queue does not wrap. With nothing selected (or a selection that left the queue) the first one. */
export function neighbour(ids: readonly string[], current: string | undefined, delta: 1 | -1): string | undefined {
  const index = current === undefined ? -1 : ids.indexOf(current);
  if (index === -1) return ids[0];
  return ids[index + delta];
}

export type QueueKey = 'next' | 'previous' | 'close';

interface KeyLike {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly target?: EventTarget | null | { readonly tagName?: string; readonly isContentEditable?: boolean };
}

const FIELDS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/** What a key means to the queue: j/k and the arrows move, Escape closes. A key typed into a field, or part of a shortcut, is not the queue's. */
export function queueKey(event: KeyLike): QueueKey | undefined {
  if (event.altKey || event.ctrlKey || event.metaKey) return undefined;
  const target = event.target as { tagName?: string; isContentEditable?: boolean } | null | undefined;
  if (target != null && (FIELDS.has(target.tagName ?? '') || target.isContentEditable === true)) return undefined;
  if (event.key === 'j' || event.key === 'ArrowDown') return 'next';
  if (event.key === 'k' || event.key === 'ArrowUp') return 'previous';
  if (event.key === 'Escape') return 'close';
  return undefined;
}

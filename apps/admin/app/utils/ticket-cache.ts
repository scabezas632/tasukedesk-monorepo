interface Entry<T> {
  readonly promise: Promise<T>;
  readonly at: number;
  value?: T;
}

/**
 * Keeps the tickets the agent opened or is about to open, so that the next one is already there when they press j or swipe. An entry is good for `ttlMs`; a failure is never kept;
 * a prefetch that fails is nobody's error. Callers that ask at the same time share one request.
 */
export function createTicketCache<T>(fetchOne: (id: string) => Promise<T>, ttlMs: number) {
  const entries = new Map<string, Entry<T>>();
  const fresh = (entry: Entry<T> | undefined): entry is Entry<T> => entry !== undefined && Date.now() - entry.at < ttlMs;

  function get(id: string): Promise<T> {
    const known = entries.get(id);
    if (fresh(known)) return known.promise;
    const entry: Entry<T> = { at: Date.now(), promise: fetchOne(id).then(
      (value) => {
        entry.value = value;
        return value;
      },
      (error: unknown) => {
        if (entries.get(id) === entry) entries.delete(id);
        throw error;
      },
    ) };
    entries.set(id, entry);
    return entry.promise;
  }

  return {
    get,
    /** The ticket as it was when it was last fetched, if that is recent enough to show while the real one is asked for. */
    peek: (id: string): T | undefined => {
      const entry = entries.get(id);
      return fresh(entry) ? entry.value : undefined;
    },
    prefetch: (id: string): void => {
      get(id).catch(() => undefined);
    },
    invalidate: (id: string): void => {
      entries.delete(id);
    },
    clear: (): void => entries.clear(),
  };
}

/** Storage for this visit only, in place of one the browser refuses. */
function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

const answers = (target: Record<string, unknown>, name: string): boolean => {
  try {
    (target[name] as Storage).getItem('tasuke.storage-check');
    return true;
  } catch {
    return false;
  }
};

/**
 * ADR-0097 §5: with the storage refused, the panel still opens, on the system theme. A browser with site data blocked throws on any read of `localStorage`, and a plugin of `nuxt-auth-utils` reads it with
 * no guard, which took the whole panel to its 500 page. So a storage that does not answer is replaced, before that plugin runs, by one that lasts for this visit.
 */
export function keepStorageReadable(target: Record<string, unknown>): void {
  for (const name of ['localStorage', 'sessionStorage']) {
    if (!answers(target, name)) Object.defineProperty(target, name, { configurable: true, value: memoryStorage() });
  }
}

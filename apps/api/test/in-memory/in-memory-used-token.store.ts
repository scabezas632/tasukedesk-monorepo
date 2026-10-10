import type { UsedToken, UsedTokenStore } from '../../src/identity/application/ports/used-token.store.js';

const keyOf = ({ keySet, issuer, jti }: UsedToken): string => JSON.stringify([keySet, issuer, jti]); // a pair, not a joined text: no two pairs share a key

/** Same contract as the Mongo store: the first claim of a (key set, issuer, jti) wins, a later one loses until the entry's expiry has passed. */
export class InMemoryUsedTokenStore implements UsedTokenStore {
  private readonly entries = new Map<string, Date>();
  constructor(private readonly now: () => Date = () => new Date()) {}

  claim(token: UsedToken, expiresAt: Date): Promise<boolean> {
    const key = keyOf(token);
    const kept = this.entries.get(key);
    if (kept !== undefined && kept > this.now()) return Promise.resolve(false);
    this.entries.set(key, expiresAt);
    return Promise.resolve(true);
  }

  release(token: UsedToken): Promise<void> {
    this.entries.delete(keyOf(token));
    return Promise.resolve();
  }

  size(): number {
    return this.entries.size;
  }
}

import type { UsedTokenStore } from '../../src/identity/application/ports/used-token.store.js';

const keyOf = (issuer: string, jti: string): string => JSON.stringify([issuer, jti]); // a pair, not a joined text: no two pairs share a key

/** Same contract as the Mongo store: the first claim of an (issuer, jti) wins, a later one loses until the entry's expiry has passed. */
export class InMemoryUsedTokenStore implements UsedTokenStore {
  private readonly entries = new Map<string, Date>();
  constructor(private readonly now: () => Date = () => new Date()) {}

  claim(issuer: string, jti: string, expiresAt: Date): Promise<boolean> {
    const key = keyOf(issuer, jti);
    const kept = this.entries.get(key);
    if (kept !== undefined && kept > this.now()) return Promise.resolve(false);
    this.entries.set(key, expiresAt);
    return Promise.resolve(true);
  }

  release(issuer: string, jti: string): Promise<void> {
    this.entries.delete(keyOf(issuer, jti));
    return Promise.resolve();
  }

  size(): number {
    return this.entries.size;
  }
}

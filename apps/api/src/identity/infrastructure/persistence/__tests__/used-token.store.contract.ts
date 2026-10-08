import { describe, expect, it } from 'vitest';
import type { UsedTokenStore } from '../../../application/ports/used-token.store.js';

const IN_AN_HOUR = new Date(Date.now() + 3_600_000);

/** What every `UsedTokenStore` adapter does (the in-memory fake of the tests and the Mongo store). */
export function usedTokenStoreContract(create: () => Promise<{ store: UsedTokenStore; reset?: () => Promise<void> }>): void {
  describe('UsedTokenStore contract', () => {
    it('lets the first claim of a token win and refuses every later one', async () => {
      const { store, reset } = await create();
      await reset?.();
      expect(await store.claim('google', 'jti-1', IN_AN_HOUR)).toBe(true);
      expect(await store.claim('google', 'jti-1', IN_AN_HOUR)).toBe(false);
      expect(await store.claim('google', 'jti-1', IN_AN_HOUR)).toBe(false);
    });

    it('keeps the tokens of different jti apart', async () => {
      const { store, reset } = await create();
      await reset?.();
      expect(await store.claim('google', 'jti-a', IN_AN_HOUR)).toBe(true);
      expect(await store.claim('google', 'jti-b', IN_AN_HOUR)).toBe(true);
    });

    it('scopes a jti to its provider: two providers may issue the same one', async () => {
      const { store, reset } = await create();
      await reset?.();
      expect(await store.claim('google', 'same', IN_AN_HOUR)).toBe(true);
      expect(await store.claim('bridge', 'same', IN_AN_HOUR)).toBe(true);
      expect(await store.claim('bridge', 'same', IN_AN_HOUR)).toBe(false);
    });

    it('does not confuse a provider and a jti that join to the same text', async () => {
      const { store, reset } = await create();
      await reset?.();
      expect(await store.claim('ab', 'c:d', IN_AN_HOUR)).toBe(true);
      expect(await store.claim('ab:c', 'd', IN_AN_HOUR)).toBe(true);
    });

    it('lets exactly one of many concurrent claims of the same token win', async () => {
      const { store, reset } = await create();
      await reset?.();
      for (let round = 0; round < 5; round += 1) {
        const results = await Promise.all(Array.from({ length: 20 }, () => store.claim('google', `race-${round}`, IN_AN_HOUR)));
        expect(results.filter(Boolean)).toHaveLength(1);
      }
    });

    it('lets a released token be claimed again, once, and leaves other tokens alone', async () => {
      const { store, reset } = await create();
      await reset?.();
      expect(await store.claim('google', 'rel-1', IN_AN_HOUR)).toBe(true);
      expect(await store.claim('google', 'rel-2', IN_AN_HOUR)).toBe(true);
      await store.release('google', 'rel-1');
      expect(await store.claim('google', 'rel-2', IN_AN_HOUR)).toBe(false);
      const again = await Promise.all(Array.from({ length: 10 }, () => store.claim('google', 'rel-1', IN_AN_HOUR)));
      expect(again.filter(Boolean)).toHaveLength(1);
    });

    it('releases nothing for a token that was never claimed, and a release is scoped to its provider', async () => {
      const { store, reset } = await create();
      await reset?.();
      await expect(store.release('google', 'never-claimed')).resolves.toBeUndefined();
      expect(await store.claim('bridge', 'scoped', IN_AN_HOUR)).toBe(true);
      await store.release('google', 'scoped');
      expect(await store.claim('bridge', 'scoped', IN_AN_HOUR)).toBe(false);
    });
  });
}

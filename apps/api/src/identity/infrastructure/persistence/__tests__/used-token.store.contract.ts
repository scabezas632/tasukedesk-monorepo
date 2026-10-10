import { describe, expect, it } from 'vitest';
import type { UsedToken, UsedTokenStore } from '../../../application/ports/used-token.store.js';

/** Issuers of agent tokens: the key of a used token is the issuer and the jti, in the whole installation (ADR-0046 §6). */
const GOOGLE = 'https://accounts.google.com';
const BRIDGE = 'https://login.acme.example.com';
/** A token of `issuer`, verified with its own key (the thumbprint stands for it). */
const t = (issuer: string, jti: string, verifyingKey = `thumbprint-of-${issuer}`): UsedToken => ({ verifyingKey, issuer, jti });
const IN_AN_HOUR = new Date(Date.now() + 3_600_000);

/** What every `UsedTokenStore` adapter does (the in-memory fake of the tests and the Mongo store). */
export function usedTokenStoreContract(create: () => Promise<{ store: UsedTokenStore; reset?: () => Promise<void> }>): void {
  describe('UsedTokenStore contract', () => {
    it('lets the first claim of a token win and refuses every later one', async () => {
      const { store, reset } = await create();
      await reset?.();
      expect(await store.claim(t(GOOGLE, 'jti-1'), IN_AN_HOUR)).toBe(true);
      expect(await store.claim(t(GOOGLE, 'jti-1'), IN_AN_HOUR)).toBe(false);
      expect(await store.claim(t(GOOGLE, 'jti-1'), IN_AN_HOUR)).toBe(false);
    });

    it('keeps the tokens of different jti apart', async () => {
      const { store, reset } = await create();
      await reset?.();
      expect(await store.claim(t(GOOGLE, 'jti-a'), IN_AN_HOUR)).toBe(true);
      expect(await store.claim(t(GOOGLE, 'jti-b'), IN_AN_HOUR)).toBe(true);
    });

    it('scopes a jti to its issuer: two issuers may issue the same one', async () => {
      const { store, reset } = await create();
      await reset?.();
      expect(await store.claim(t(GOOGLE, 'same'), IN_AN_HOUR)).toBe(true);
      expect(await store.claim(t(BRIDGE, 'same'), IN_AN_HOUR)).toBe(true);
      expect(await store.claim(t(BRIDGE, 'same'), IN_AN_HOUR)).toBe(false);
    });

    it('does not confuse an issuer and a jti that join to the same text', async () => {
      const { store, reset } = await create();
      await reset?.();
      expect(await store.claim(t('ab', 'c:d'), IN_AN_HOUR)).toBe(true);
      expect(await store.claim(t('ab:c', 'd'), IN_AN_HOUR)).toBe(true);
    });

    it('scopes a token to the key that verified it (F27, F33): the same issuer and jti under another key is another token', async () => {
      const { store, reset } = await create();
      await reset?.();
      expect(await store.claim(t(GOOGLE, 'shared', 'thumbprint-of-mallory'), IN_AN_HOUR)).toBe(true);
      expect(await store.claim(t(GOOGLE, 'shared'), IN_AN_HOUR)).toBe(true);
      expect(await store.claim(t(GOOGLE, 'shared'), IN_AN_HOUR)).toBe(false);
    });

    it('lets exactly one of many concurrent claims of the same token win', async () => {
      const { store, reset } = await create();
      await reset?.();
      for (let round = 0; round < 5; round += 1) {
        const results = await Promise.all(Array.from({ length: 20 }, () => store.claim(t(GOOGLE, `race-${round}`), IN_AN_HOUR)));
        expect(results.filter(Boolean)).toHaveLength(1);
      }
    });

    it('lets a released token be claimed again, once, and leaves other tokens alone', async () => {
      const { store, reset } = await create();
      await reset?.();
      expect(await store.claim(t(GOOGLE, 'rel-1'), IN_AN_HOUR)).toBe(true);
      expect(await store.claim(t(GOOGLE, 'rel-2'), IN_AN_HOUR)).toBe(true);
      await store.release(t(GOOGLE, 'rel-1'));
      expect(await store.claim(t(GOOGLE, 'rel-2'), IN_AN_HOUR)).toBe(false);
      const again = await Promise.all(Array.from({ length: 10 }, () => store.claim(t(GOOGLE, 'rel-1'), IN_AN_HOUR)));
      expect(again.filter(Boolean)).toHaveLength(1);
    });

    it('releases nothing for a token that was never claimed, and a release is scoped to its issuer', async () => {
      const { store, reset } = await create();
      await reset?.();
      await expect(store.release(t(GOOGLE, 'never-claimed'))).resolves.toBeUndefined();
      expect(await store.claim(t(BRIDGE, 'scoped'), IN_AN_HOUR)).toBe(true);
      await store.release(t(GOOGLE, 'scoped'));
      expect(await store.claim(t(BRIDGE, 'scoped'), IN_AN_HOUR)).toBe(false);
    });
  });
}

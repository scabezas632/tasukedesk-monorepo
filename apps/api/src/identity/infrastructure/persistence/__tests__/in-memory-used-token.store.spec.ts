import { describe, expect, it } from 'vitest';
import { InMemoryUsedTokenStore } from '../../../../../test/in-memory/in-memory-used-token.store.js';
import { usedTokenStoreContract } from './used-token.store.contract.js';

usedTokenStoreContract(() => Promise.resolve({ store: new InMemoryUsedTokenStore() }));

describe('InMemoryUsedTokenStore', () => {
  it('forgets an entry once its expiry has passed', async () => {
    let now = new Date('2026-06-01T12:00:00Z');
    const store = new InMemoryUsedTokenStore(() => now);
    expect(await store.claim({ keySet: 'https://g.example.com/jwks', issuer: 'https://g.example.com', jti: 'j' }, new Date('2026-06-01T12:01:00Z'))).toBe(true);
    now = new Date('2026-06-01T12:02:00Z');
    expect(await store.claim({ keySet: 'https://g.example.com/jwks', issuer: 'https://g.example.com', jti: 'j' }, new Date('2026-06-01T12:03:00Z'))).toBe(true);
  });
});

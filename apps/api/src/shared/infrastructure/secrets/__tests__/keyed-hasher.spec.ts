import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createKeyedHasher } from '../keyed-hasher.js';

const keyring = (activeKeyId: string, ...keys: Array<{ id: string; key: Buffer }>) => ({ keyring: { activeKeyId, keys } });
const K1 = { id: 'k1', key: randomBytes(32) };
const K2 = { id: 'k2', key: randomBytes(32) };

/** A keyed hash of a value nobody should be able to recover from a store (an address): HMAC-SHA-256 with a key derived from the sealing key (ADR-0046 §4). */
describe('the keyed hasher of the installation', () => {
  it('gives the same digest for the same purpose and value, and another for another purpose', () => {
    const hasher = createKeyedHasher(keyring('k1', K1));
    expect(hasher.available).toBe(true);
    const digest = hasher.digest('system-notice-quota', 'jane@example.org');
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(hasher.digest('system-notice-quota', 'jane@example.org')).toBe(digest);
    expect(hasher.digest('another-purpose', 'jane@example.org')).not.toBe(digest);
  });

  it('is not the bare SHA-256 of the value, nor the same under another master key: a dictionary of addresses does not reverse it', () => {
    const digest = createKeyedHasher(keyring('k1', K1)).digest('system-notice-quota', 'jane@example.org');
    expect(digest).not.toBe(createHash('sha256').update('jane@example.org').digest('hex'));
    expect(createKeyedHasher(keyring('k2', K1, K2)).digest('system-notice-quota', 'jane@example.org')).not.toBe(digest);
  });

  it('is unavailable without a master key: it never falls back to an unkeyed hash', () => {
    const hasher = createKeyedHasher({ keyring: undefined });
    expect(hasher.available).toBe(false);
    expect(hasher.digest('system-notice-quota', 'jane@example.org')).toBeUndefined();
  });
});

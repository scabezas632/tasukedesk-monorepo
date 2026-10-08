import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CryptoSessionTokens } from '../crypto-session-tokens.js';

const tokens = new CryptoSessionTokens();

describe('CryptoSessionTokens (tsr_<secret>, ADR-0040)', () => {
  it('generates tsr_ plus 43 base64url characters: 256 bits of randomness behind a recognizable prefix', () => {
    expect(tokens.generate().plaintext).toMatch(/^tsr_[A-Za-z0-9_-]{43}$/);
  });

  it('keeps only the SHA-256 of the secret part, never the token', () => {
    const { plaintext, hash } = tokens.generate();
    expect(hash).toBe(createHash('sha256').update(plaintext.slice('tsr_'.length)).digest('hex'));
    expect(hash).not.toContain(plaintext.slice('tsr_'.length));
  });

  it('never repeats: a thousand tokens are all different', () => {
    expect(new Set(Array.from({ length: 1000 }, () => tokens.generate().plaintext)).size).toBe(1000);
  });

  it('hashes a presented token to the hash that was stored', () => {
    const { plaintext, hash } = tokens.generate();
    expect(tokens.hashOf(plaintext)).toBe(hash);
  });

  it.each([
    ['empty', ''],
    ['an API key', `tsk_${'a'.repeat(16)}_${'b'.repeat(43)}`],
    ['a bare secret', 'a'.repeat(43)],
    ['too short', `tsr_${'a'.repeat(42)}`],
    ['too long', `tsr_${'a'.repeat(44)}`],
    ['with a character outside base64url', `tsr_${'a'.repeat(42)}+`],
    ['with trailing whitespace', `tsr_${'a'.repeat(43)} `],
    ['a JWT', 'aaaa.bbbb.cccc'],
  ])('hashes nothing that is not shaped like a token: %s', (_, presented) => {
    expect(tokens.hashOf(presented)).toBeUndefined();
  });
});

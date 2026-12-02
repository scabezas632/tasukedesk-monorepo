import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CryptoApiKeySecrets } from '../crypto-api-key-secrets.js';
import { CryptoPersonalAccessTokenSecrets } from '../crypto-personal-access-token-secrets.js';

const secrets = new CryptoPersonalAccessTokenSecrets();

describe('CryptoPersonalAccessTokenSecrets (tsp_<prefix>_<secret>, ADR-0131 §2)', () => {
  it('generates tsp_<16 hex>_<43 base64url> tokens: a lookup prefix and 256 bits of randomness', () => {
    const { plaintext, prefix } = secrets.generate();
    expect(plaintext).toMatch(/^tsp_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/);
    expect(plaintext.startsWith(`tsp_${prefix}_`)).toBe(true);
  });

  it('keeps only the SHA-256 of the secret part, never the plaintext nor the prefix', () => {
    const { plaintext, prefix, secretHash } = secrets.generate();
    const secret = plaintext.slice(`tsp_${prefix}_`.length);
    expect(secretHash).toBe(createHash('sha256').update(secret).digest('hex'));
    expect(secretHash).not.toContain(secret);
  });

  it('never repeats: a thousand tokens are all different', () => {
    const generated = Array.from({ length: 1000 }, () => secrets.generate());
    expect(new Set(generated.map((g) => g.plaintext)).size).toBe(1000);
    expect(new Set(generated.map((g) => g.prefix)).size).toBe(1000);
  });

  it('parses a generated token back into the prefix and hash that were stored', () => {
    const { plaintext, prefix, secretHash } = secrets.generate();
    expect(secrets.parse(plaintext)).toEqual({ prefix, secretHash });
  });

  it.each([
    ['empty', ''],
    ['another scheme', 'Bearer abc'],
    ['no secret', 'tsp_0123456789abcdef_'],
    ['a short secret', `tsp_0123456789abcdef_${'a'.repeat(42)}`],
    ['a long secret', `tsp_0123456789abcdef_${'a'.repeat(44)}`],
    ['a non-hex prefix', `tsp_0123456789abcdeg_${'a'.repeat(43)}`],
    ['surrounding whitespace', ` tsp_0123456789abcdef_${'a'.repeat(43)} `],
    ['a newline', `tsp_0123456789abcdef_${'a'.repeat(43)}\n`],
    ['characters outside base64url', `tsp_0123456789abcdef_${'a'.repeat(42)}+`],
  ])('does not parse %s', (_, presented) => {
    expect(secrets.parse(presented)).toBeUndefined();
  });

  it('never mistakes an API key for a personal access token, nor the other way round (golden rule 10)', () => {
    const apiKeys = new CryptoApiKeySecrets();
    expect(secrets.parse(apiKeys.generate().plaintext)).toBeUndefined();
    expect(apiKeys.parse(secrets.generate().plaintext)).toBeUndefined();
  });

  it('compares hashes in constant time and rejects anything that is not equal, including other lengths and non-hex values', () => {
    const a = secrets.generate().secretHash;
    const b = secrets.generate().secretHash;
    expect(secrets.matches(a, a)).toBe(true);
    expect(secrets.matches(a, b)).toBe(false);
    expect(secrets.matches(a, a.slice(0, 62))).toBe(false);
    expect(secrets.matches('', '')).toBe(false);
    expect(secrets.matches('zz', 'zz')).toBe(false);
    expect(secrets.matches('a'.repeat(64), 'A'.repeat(64))).toBe(false);
  });
});

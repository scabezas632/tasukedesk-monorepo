import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CryptoApiKeySecrets } from '../crypto-api-key-secrets.js';

const secrets = new CryptoApiKeySecrets();

describe('CryptoApiKeySecrets (tsk_<prefix>_<secret>)', () => {
  it('generates tsk_<16 hex>_<43 base64url> keys: a lookup prefix and 256 bits of randomness', () => {
    const { plaintext, prefix } = secrets.generate();
    expect(plaintext).toMatch(/^tsk_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/);
    expect(plaintext.startsWith(`tsk_${prefix}_`)).toBe(true);
  });

  it('stores only the SHA-256 of the secret part, never the plaintext nor the prefix', () => {
    const { plaintext, prefix, secretHash } = secrets.generate();
    const secret = plaintext.slice(`tsk_${prefix}_`.length);
    expect(secretHash).toBe(createHash('sha256').update(secret).digest('hex'));
    expect(secretHash).not.toContain(secret);
    expect(secretHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('never repeats: a thousand keys are all different', () => {
    const generated = Array.from({ length: 1000 }, () => secrets.generate());
    expect(new Set(generated.map((g) => g.plaintext)).size).toBe(1000);
    expect(new Set(generated.map((g) => g.prefix)).size).toBe(1000);
  });

  it('parses a generated key back into the prefix and hash that were stored', () => {
    const { plaintext, prefix, secretHash } = secrets.generate();
    expect(secrets.parse(plaintext)).toEqual({ prefix, secretHash });
  });

  it.each([
    ['empty', ''],
    ['another scheme', 'Bearer abc'],
    ['no secret', 'tsk_0123456789abcdef_'],
    ['a short secret', `tsk_0123456789abcdef_${'a'.repeat(42)}`],
    ['a long secret', `tsk_0123456789abcdef_${'a'.repeat(44)}`],
    ['a non-hex prefix', `tsk_0123456789abcdeg_${'a'.repeat(43)}`],
    ['surrounding whitespace', ` tsk_0123456789abcdef_${'a'.repeat(43)} `],
    ['a newline', `tsk_0123456789abcdef_${'a'.repeat(43)}\n`],
    ['characters outside base64url', `tsk_0123456789abcdef_${'a'.repeat(42)}+`],
  ])('does not parse %s', (_, presented) => {
    expect(secrets.parse(presented)).toBeUndefined();
  });

  it('compares hashes in constant time and rejects anything that is not equal, including other lengths', () => {
    const a = secrets.generate().secretHash;
    const b = secrets.generate().secretHash;
    expect(secrets.matches(a, a)).toBe(true);
    expect(secrets.matches(a, b)).toBe(false);
    expect(secrets.matches(a, a.slice(0, 62))).toBe(false);
    expect(secrets.matches(a, '')).toBe(false);
  });

  // `Buffer.from(value, 'hex')` silently drops what it cannot decode, so two garbage values would both become an empty
  // buffer and compare equal: only a full SHA-256 hex digest is ever "equal" to anything.
  it.each([
    ['two empty values', '', ''],
    ['two identical non-hex values', 'zz', 'zz'],
    ['two different non-hex values', 'not hex', 'also not hex'],
    ['a digest and the same text in upper case', 'a'.repeat(64), 'A'.repeat(64)],
    ['two identical values of the wrong length', 'ab'.repeat(31), 'ab'.repeat(31)],
    ['a digest with a non-hex tail', `${'a'.repeat(63)}z`, `${'a'.repeat(63)}z`],
  ])('never matches %s', (_, a, b) => {
    expect(secrets.matches(a, b)).toBe(false);
  });
});

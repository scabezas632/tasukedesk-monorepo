import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CryptoApiKeySecrets } from '../../../identity/infrastructure/crypto-api-key-secrets.js';
import { CryptoPersonalAccessTokenSecrets } from '../../../identity/infrastructure/crypto-personal-access-token-secrets.js';
import { CryptoMonitoringKeySecrets } from '../crypto-monitoring-key-secrets.js';

const secrets = new CryptoMonitoringKeySecrets();

describe('CryptoMonitoringKeySecrets (tsm_<prefix>_<secret>, ADR-0173 §6)', () => {
  it('mints tsm_<16 hex>_<43 base64url> and keeps only the SHA-256 of the secret', () => {
    const { plaintext, prefix, secretHash } = secrets.generate();
    expect(plaintext).toMatch(/^tsm_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/);
    const secret = plaintext.slice(`tsm_${prefix}_`.length);
    expect(secretHash).toBe(createHash('sha256').update(secret).digest('hex'));
  });

  it('never repeats: a thousand keys are all different', () => {
    const generated = Array.from({ length: 1000 }, () => secrets.generate());
    expect([new Set(generated.map((g) => g.plaintext)).size, new Set(generated.map((g) => g.prefix)).size]).toEqual([1000, 1000]);
  });

  it('parses a minted key back into the prefix and the hash that were stored', () => {
    const { plaintext, prefix, secretHash } = secrets.generate();
    expect(secrets.parse(plaintext)).toEqual({ prefix, secretHash });
  });

  it.each([
    ['empty', ''],
    ['a short secret', `tsm_0123456789abcdef_${'a'.repeat(42)}`],
    ['a long secret', `tsm_0123456789abcdef_${'a'.repeat(44)}`],
    ['a non-hex prefix', `tsm_0123456789abcdeg_${'a'.repeat(43)}`],
    ['surrounding whitespace', ` tsm_0123456789abcdef_${'a'.repeat(43)} `],
    ['a newline', `tsm_0123456789abcdef_${'a'.repeat(43)}\n`],
    ['two headers merged into one', `tsm_0123456789abcdef_${'a'.repeat(43)}, tsm_0123456789abcdef_${'a'.repeat(43)}`],
  ])('does not parse %s', (_, presented) => {
    expect(secrets.parse(presented)).toBeUndefined();
  });

  it('is never taken for an API key or a personal access token, nor they for it (golden rule 10)', () => {
    const others = [new CryptoApiKeySecrets(), new CryptoPersonalAccessTokenSecrets()];
    for (const other of others) expect([secrets.parse(other.generate().plaintext), other.parse(secrets.generate().plaintext)]).toEqual([undefined, undefined]);
  });

  it('matches only an equal digest', () => {
    const [a, b] = [secrets.generate().secretHash, secrets.generate().secretHash];
    expect([secrets.matches(a, a), secrets.matches(a, b), secrets.matches(a, a.slice(0, 62)), secrets.matches('', ''), secrets.matches('zz', 'zz')]).toEqual([true, false, false, false, false]);
  });
});

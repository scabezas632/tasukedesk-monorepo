import { describe, expect, it } from 'vitest';
import { SETUP_CODE_ALPHABET, SETUP_CODE_LENGTH, normalizeSetupCode } from '../../domain/setup-code.js';
import { CryptoSetupCodeSecrets } from '../crypto-setup-code-secrets.js';

describe('CryptoSetupCodeSecrets (ADR-0052 §4)', () => {
  const secrets = new CryptoSetupCodeSecrets();

  it('generates canonical codes of the alphabet, a different one every time', () => {
    const codes = Array.from({ length: 50 }, () => secrets.generate());
    for (const code of codes) {
      expect(code).toHaveLength(SETUP_CODE_LENGTH);
      expect([...code].every((character) => SETUP_CODE_ALPHABET.includes(character))).toBe(true);
      expect(normalizeSetupCode(code)).toBe(code);
    }
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('keeps a code as its SHA-256 in hex', () => {
    expect(secrets.digestOf('0123456789ABCDEFGHJKMNPQRSTVWX')).toMatch(/^[0-9a-f]{64}$/);
    expect(secrets.digestOf('0123456789ABCDEFGHJKMNPQRSTVWX')).not.toBe(secrets.digestOf('1123456789ABCDEFGHJKMNPQRSTVWX'));
  });
});

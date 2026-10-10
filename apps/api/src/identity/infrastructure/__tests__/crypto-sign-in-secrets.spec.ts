import { describe, expect, it } from 'vitest';
import { CryptoSignInSecrets } from '../crypto-sign-in-secrets.js';

describe('CryptoSignInSecrets', () => {
  const secrets = new CryptoSignInSecrets();

  it('makes the S256 challenge of RFC 7636 (the example of its Appendix B)', () => {
    expect(secrets.challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('draws 256 random bits as 43 base64url characters (a valid PKCE verifier), never the same twice', () => {
    const values = Array.from({ length: 50 }, () => secrets.random());
    expect(values.every((value) => /^[A-Za-z0-9_-]{43}$/.test(value))).toBe(true);
    expect(new Set(values).size).toBe(values.length);
  });

  it('keeps a value as its SHA-256 digest in hex', () => {
    expect(secrets.digestOf('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

import { describe, expect, it } from 'vitest';
import { isS256Challenge, pkceVerifierMatches } from '../pkce.js';

// RFC 7636 Appendix B.
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

describe('PKCE S256 (RFC 7636)', () => {
  it('accepts the verifier of the RFC 7636 appendix B vector', () => {
    expect(pkceVerifierMatches(VERIFIER, CHALLENGE)).toBe(true);
  });

  it.each([
    ['another verifier', `${VERIFIER.slice(0, -1)}l`],
    ['a verifier too short', 'abc'],
    ['a verifier with a forbidden character', `${VERIFIER}+`],
    ['the challenge itself', CHALLENGE],
  ])('refuses %s', (_, verifier) => {
    expect(pkceVerifierMatches(verifier, CHALLENGE)).toBe(false);
  });

  it.each([
    [CHALLENGE, true],
    ['E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-c', false],
    ['E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM=', false],
    ['E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw+cM', false],
    ['', false],
  ])('a challenge %s is shaped like an S256 challenge: %s', (challenge, expected) => {
    expect(isS256Challenge(challenge)).toBe(expected);
  });
});

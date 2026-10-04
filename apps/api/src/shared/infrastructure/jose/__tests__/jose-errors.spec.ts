import { errors } from 'jose';
import { describe, expect, it } from 'vitest';
import { CLOCK_TOLERANCE_SECONDS, credentialFailureReason, jwksUnavailableReason } from '../jose-errors.js';

const claimFailure = (message: string, claim = 'exp'): errors.JWTClaimValidationFailed => new errors.JWTClaimValidationFailed(message, { claim }, claim, 'check_failed');

describe('credentialFailureReason (what is wrong with the token itself, whichever key checked it)', () => {
  it.each([
    ['an expired token', new errors.JWTExpired('expired', { exp: 1 }, 'exp', 'check_failed'), 'TOKEN_EXPIRED'],
    ['a claim that does not hold', claimFailure('bad aud', 'aud'), 'INVALID_CLAIMS'],
    ['an algorithm that is not allowed', new errors.JOSEAlgNotAllowed('no'), 'ALGORITHM_NOT_ALLOWED'],
    ['an algorithm that is not supported', new errors.JOSENotSupported('no'), 'ALGORITHM_NOT_ALLOWED'],
    ['a signature that does not verify', new errors.JWSSignatureVerificationFailed(), 'BAD_SIGNATURE'],
    ['a malformed JWS', new errors.JWSInvalid('bad'), 'MALFORMED_TOKEN'],
    ['a malformed JWT', new errors.JWTInvalid('bad'), 'MALFORMED_TOKEN'],
  ])('names %s', (_, error, reason) => {
    expect(credentialFailureReason(error)).toBe(reason);
  });

  it.each([
    ['a key set problem', new errors.JWKSTimeout()],
    ['a bug', new RangeError('bug')],
    ['a value that is not an error', 'boom'],
  ])('says nothing for %s: it is not about the credential', (_, error) => {
    expect(credentialFailureReason(error)).toBeUndefined();
  });

  it('tolerates a few seconds of clock skew, no more', () => {
    expect(CLOCK_TOLERANCE_SECONDS).toBe(5);
  });
});

// A TypeError or a bare JOSEError is only an outage when it says so. Anything else is OUR bug and must stay a 500, never a
// "provider unavailable" 503 that sends operators to look at the provider.
describe('jwksUnavailableReason (why the key set of the issuer could not be used)', () => {
  it.each([
    ['a timeout', new errors.JWKSTimeout(), 'JWKS_TIMEOUT'],
    ['a document that is not a key set', new errors.JWKSInvalid('malformed'), 'JWKS_INVALID'],
    ['several matching keys', new errors.JWKSMultipleMatchingKeys(), 'JWKS_INVALID'],
    ['a key that is not valid', new errors.JWKInvalid('bad'), 'JWKS_INVALID'],
    ['a refused or reset connection (the platform fetch throws exactly this)', new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED') }), 'JWKS_FETCH_FAILED'],
    ['a non-200 answer', new errors.JOSEError('Expected 200 OK from the JSON Web Key Set HTTP response'), 'JWKS_FETCH_FAILED'],
    ['an answer that is not JSON', new errors.JOSEError('Failed to parse the JSON Web Key Set HTTP response as JSON'), 'JWKS_FETCH_FAILED'],
  ])('names %s', (_, error, reason) => {
    expect(jwksUnavailableReason(error)).toBe(reason);
  });

  it.each([
    ['a RangeError', new RangeError('bug')],
    ['a programming TypeError', new TypeError("Cannot read properties of undefined (reading 'kty')")],
    ['a TypeError about a key that cannot be used', new TypeError('Key for the ES256 algorithm must be of type CryptoKey')],
    ['a bare JOSEError that is not about the key set', new errors.JOSEError('something else went wrong')],
    ['a value that is not an error', 'boom'],
  ])('answers undefined for %s', (_, error) => {
    expect(jwksUnavailableReason(error)).toBeUndefined();
  });
});

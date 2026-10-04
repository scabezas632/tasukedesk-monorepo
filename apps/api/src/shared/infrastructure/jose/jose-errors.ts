import { errors } from 'jose';

/** Seconds of clock skew tolerated for `exp` and `nbf`, for external provider tokens, customer tokens and Tasuke's own alike. */
export const CLOCK_TOLERANCE_SECONDS = 5;

/** What can be wrong with a token itself. Constants for the log: they say what failed, never what the token held. */
export type CredentialFailureReason = 'TOKEN_EXPIRED' | 'INVALID_CLAIMS' | 'ALGORITHM_NOT_ALLOWED' | 'BAD_SIGNATURE' | 'MALFORMED_TOKEN';

/** Why the key set of an issuer could not be used. Constants for the log: they say what failed, never what was fetched. */
export type JwksUnavailableReason = 'JWKS_TIMEOUT' | 'JWKS_FETCH_FAILED' | 'JWKS_INVALID';

/**
 * The credential problems every verification can report, whatever key it used. `undefined` is an error that is not about
 * the credential (key retrieval, a bug): each caller decides what that means for it.
 */
export function credentialFailureReason(error: unknown): CredentialFailureReason | undefined {
  if (error instanceof errors.JWTExpired) return 'TOKEN_EXPIRED';
  if (error instanceof errors.JWTClaimValidationFailed) return 'INVALID_CLAIMS';
  if (error instanceof errors.JOSEAlgNotAllowed || error instanceof errors.JOSENotSupported) return 'ALGORITHM_NOT_ALLOWED';
  if (error instanceof errors.JWSSignatureVerificationFailed) return 'BAD_SIGNATURE';
  if (error instanceof errors.JWSInvalid || error instanceof errors.JWTInvalid) return 'MALFORMED_TOKEN';
  return undefined;
}

/** What the platform `fetch` throws for a refused connection, a DNS or a TLS failure: a `TypeError` with exactly this message (the real cause hangs off `cause`). */
const isFetchFailure = (error: unknown): boolean => error instanceof TypeError && error.message === 'fetch failed';

/** `jose` has no dedicated class for a non-200 or non-JSON key set answer: a bare `JOSEError` with these two messages. */
const KEY_SET_ANSWER_MESSAGE = /^(Expected 200 OK from|Failed to parse) the JSON Web Key Set HTTP response/;
const isBadKeySetAnswer = (error: unknown): boolean =>
  error instanceof errors.JOSEError && error.code === 'ERR_JOSE_GENERIC' && KEY_SET_ANSWER_MESSAGE.test(error.message);

/**
 * Why the key set of an issuer could not be used, or `undefined` when the error is something else. Only failures that really
 * are the issuer's (timeout, unreachable, bad answer, bad document) qualify: every other `TypeError` or bare `JOSEError` is a
 * bug of ours and must stay a 500 (never a "provider unavailable" 503 that blames the provider).
 */
export function jwksUnavailableReason(error: unknown): JwksUnavailableReason | undefined {
  if (error instanceof errors.JWKSTimeout) return 'JWKS_TIMEOUT';
  if (error instanceof errors.JWKSInvalid || error instanceof errors.JWKSMultipleMatchingKeys || error instanceof errors.JWKInvalid) return 'JWKS_INVALID';
  if (isFetchFailure(error) || isBadKeySetAnswer(error)) return 'JWKS_FETCH_FAILED';
  return undefined;
}

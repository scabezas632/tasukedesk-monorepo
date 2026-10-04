import { createPrivateKey } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { errors } from 'jose';
import type { AuthenticationFailureReason } from '../domain/identity.errors.js';

/** Seconds of clock skew tolerated for `exp` and `nbf`, for external provider tokens and Tasuke's own alike. */
export const CLOCK_TOLERANCE_SECONDS = 5;

/**
 * The credential problems every verification here can report, whatever key it used. `undefined` is an error that is
 * not about the credential (key retrieval, a bug): each caller decides what that means for it.
 */
export function credentialFailureReason(error: unknown): AuthenticationFailureReason | undefined {
  if (error instanceof errors.JWTExpired) return 'TOKEN_EXPIRED';
  if (error instanceof errors.JWTClaimValidationFailed) return 'INVALID_CLAIMS';
  if (error instanceof errors.JOSEAlgNotAllowed || error instanceof errors.JOSENotSupported) return 'ALGORITHM_NOT_ALLOWED';
  if (error instanceof errors.JWSSignatureVerificationFailed) return 'BAD_SIGNATURE';
  if (error instanceof errors.JWSInvalid || error instanceof errors.JWTInvalid) return 'MALFORMED_TOKEN';
  return undefined;
}

/** The Ed25519 private key a PEM holds, or `undefined` for anything else (RSA, garbage). Never echoes the input. */
export function ed25519PrivateKeyOf(pem: string): KeyObject | undefined {
  try {
    const key = createPrivateKey(pem);
    return key.asymmetricKeyType === 'ed25519' ? key : undefined;
  } catch {
    return undefined;
  }
}

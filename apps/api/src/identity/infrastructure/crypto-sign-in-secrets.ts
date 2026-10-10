import { createHash, randomBytes } from 'node:crypto';
import type { SignInSecrets } from '../application/ports/oidc-sign-in.js';

/** 256 random bits for every state, nonce and PKCE verifier (RFC 7636 §7.1: a verifier of 43 base64url characters); SHA-256 for the challenge and the digests. */
export class CryptoSignInSecrets implements SignInSecrets {
  random(): string {
    return randomBytes(32).toString('base64url');
  }

  challengeOf(verifier: string): string {
    return createHash('sha256').update(verifier, 'ascii').digest('base64url');
  }

  digestOf(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
  }
}

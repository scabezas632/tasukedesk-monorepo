import { createHash, randomBytes } from 'node:crypto';
import type { LinearConnectionSecrets } from '../application/ports/linear-connection-attempts.js';

/** 256 random bits per state and verifier (RFC 7636 §4.1), the S256 challenge and SHA-256 digests. */
export class CryptoLinearSecrets implements LinearConnectionSecrets {
  random(): string {
    return randomBytes(32).toString('base64url');
  }

  challengeOf(verifier: string): string {
    return createHash('sha256').update(verifier).digest('base64url');
  }

  digestOf(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
}

import { createHash, randomBytes } from 'node:crypto';
import type { GeneratedSessionToken, SessionTokens } from '../application/ports/session-tokens.js';

const FORMAT = /^tsr_([A-Za-z0-9_-]{43})$/;
const SECRET_BYTES = 32; // 256 bits, 43 base64url characters

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/**
 * `tsr_<secret>` ("tasuke session refresh") with the secret from the OS CSPRNG, the same recipe as the API keys (`CryptoApiKeySecrets`): 256 random bits, so a fast hash is enough (guessing
 * the secret or reversing a leaked hash is infeasible, and a slow function would only make the endpoint a CPU target). The prefix makes a leaked token recognizable to a secret scanner.
 * There is no lookup handle: the session is found by the hash itself, which the database compares by index; the preimage cannot be derived from it, so how long the comparison takes
 * says nothing about the token.
 */
export class CryptoSessionTokens implements SessionTokens {
  generate(): GeneratedSessionToken {
    const secret = randomBytes(SECRET_BYTES).toString('base64url');
    return { plaintext: `tsr_${secret}`, hash: sha256(secret) };
  }

  hashOf(presented: string): string | undefined {
    const match = FORMAT.exec(presented);
    return match === null ? undefined : sha256(match[1] as string);
  }
}

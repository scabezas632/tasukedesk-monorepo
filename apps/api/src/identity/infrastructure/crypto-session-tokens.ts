import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { GeneratedSessionToken, SessionTokens } from '../application/ports/session-tokens.js';

const FORMAT = /^tsr_([A-Za-z0-9_-]{43})$/;
const SECRET_BYTES = 32; // 256 bits, 43 base64url characters
/** Domain separation of the derivation: the key is used for nothing else, and a change of the recipe changes this label. */
const SUCCESSOR_LABEL = 'tasuke-session-successor-v1';

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/**
 * `tsr_<secret>` ("tasuke session refresh") with the secret from the OS CSPRNG, the same recipe as the API keys (`CryptoApiKeySecrets`): 256 random bits, so a fast hash is enough (guessing
 * the secret or reversing a leaked hash is infeasible, and a slow function would only make the endpoint a CPU target). The prefix makes a leaked token recognizable to a secret scanner.
 * There is no lookup handle: the session is found by the hash itself, which the database compares by index; the preimage cannot be derived from it, so how long the comparison takes
 * says nothing about the token.
 */
export class CryptoSessionTokens implements SessionTokens {
  /** `secret` is the server secret of `AGENT_SESSION_TOKEN_SECRET`: at least 256 bits. */
  constructor(private readonly secret: Buffer) {
    if (secret.length < SECRET_BYTES) throw new RangeError('The session token secret must have at least 256 bits');
  }

  generate(): GeneratedSessionToken {
    const secret = randomBytes(SECRET_BYTES).toString('base64url');
    return { plaintext: `tsr_${secret}`, hash: sha256(secret) };
  }

  /**
   * `tsr_` + base64url(HMAC-SHA256(secret, label NUL sessionId NUL presentedHash)): 32 bytes, so the same 43 characters as a random token. The NUL separators cannot appear in a
   * session id or a hex hash, so two different pairs never produce the same message. Knowing a token does not give its successor (that needs the secret), and the successor does not
   * reveal the token: an HMAC is one way.
   */
  successorOf(sessionId: string, presentedHash: string): GeneratedSessionToken {
    const secret = createHmac('sha256', this.secret).update(`${SUCCESSOR_LABEL}\0${sessionId}\0${presentedHash}`).digest('base64url');
    return { plaintext: `tsr_${secret}`, hash: sha256(secret) };
  }

  hashOf(presented: string): string | undefined {
    const match = FORMAT.exec(presented);
    return match === null ? undefined : sha256(match[1] as string);
  }
}

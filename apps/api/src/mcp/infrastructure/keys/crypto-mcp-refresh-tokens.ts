import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { GeneratedMcpRefreshToken, McpRefreshTokens } from '../../application/ports/mcp-refresh-tokens.js';

const FORMAT = /^tmr_([A-Za-z0-9_-]{43})$/;
const SECRET_BYTES = 32;
/** Domain separation: the panel session tokens derive their successors from the same server secret with another label, so the two chains never meet. */
const SUCCESSOR_LABEL = 'tasuke-mcp-refresh-successor-v1';

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/**
 * `tmr_<secret>` ("tasuke MCP refresh"): 256 random bits from the OS CSPRNG, kept as SHA-256 (a fast hash is enough for a random secret), the recipe of the panel
 * session tokens (`CryptoSessionTokens`). The successor is `HMAC-SHA256(secret, label NUL grantId NUL presentedHash)`: knowing a token does not give its successor.
 * The prefix makes a leaked token recognizable to a secret scanner.
 */
export class CryptoMcpRefreshTokens implements McpRefreshTokens {
  /** `secret`: the server secret of `AGENT_SESSION_TOKEN_SECRET`, at least 256 bits. */
  constructor(private readonly secret: Buffer) {
    if (secret.length < SECRET_BYTES) throw new RangeError('The refresh token secret must have at least 256 bits');
  }

  generate(): GeneratedMcpRefreshToken {
    const secret = randomBytes(SECRET_BYTES).toString('base64url');
    return { plaintext: `tmr_${secret}`, hash: sha256(secret) };
  }

  successorOf(grantId: string, presentedHash: string): GeneratedMcpRefreshToken {
    const secret = createHmac('sha256', this.secret).update(`${SUCCESSOR_LABEL}\0${grantId}\0${presentedHash}`).digest('base64url');
    return { plaintext: `tmr_${secret}`, hash: sha256(secret) };
  }

  hashOf(presented: string): string | undefined {
    const match = FORMAT.exec(presented);
    return match === null ? undefined : sha256(match[1] as string);
  }
}

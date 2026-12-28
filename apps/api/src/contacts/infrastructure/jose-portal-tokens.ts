import { createPublicKey } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { decodeJwt, jwtVerify, SignJWT } from 'jose';
import { InvalidEnvironmentError } from '../../config/env.js';
import { AGENT_TOKEN_SIGNING_KEY_VARIABLE } from '../../identity/infrastructure/config/agent-auth.config.js';
import { CLOCK_TOLERANCE_SECONDS, ed25519PrivateKeyOf } from '../../identity/infrastructure/jose-shared.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import type { PortalTokens } from '../application/ports/portal-tokens.js';

/** Golden rule 10: neither the issuer of the agents nor one that a product may configure (`RESERVED_CUSTOMER_ISSUERS`). */
export const PORTAL_TOKEN_ISSUER = 'tasuke-portal';
export const PORTAL_TOKEN_AUDIENCE = 'tasuke-academy';
const ALGORITHM = 'EdDSA';
const SESSION_CLAIM = 'sid';

function issuerOf(token: string): string | undefined {
  try {
    return decodeJwt(token).iss;
  } catch {
    return undefined;
  }
}

/** Signs with the key of the installation, the one of the agents: what tells one token from the other is who issues it and for whom, and each verifier asks for its own. */
export class JosePortalTokens implements PortalTokens {
  private readonly privateKey: KeyObject;
  private readonly publicKey: KeyObject;

  constructor(
    privateKeyPem: string,
    private readonly keyId: string,
    private readonly clock: Clock,
  ) {
    const privateKey = ed25519PrivateKeyOf(privateKeyPem);
    if (privateKey === undefined) throw new InvalidEnvironmentError([AGENT_TOKEN_SIGNING_KEY_VARIABLE]); // never the key, nor the parser's message
    this.privateKey = privateKey;
    this.publicKey = createPublicKey(privateKey);
  }

  issue(sessionId: string, expiresAt: Date): Promise<string> {
    return new SignJWT({ [SESSION_CLAIM]: sessionId })
      .setProtectedHeader({ alg: ALGORITHM, kid: this.keyId, typ: 'JWT' })
      .setIssuer(PORTAL_TOKEN_ISSUER)
      .setAudience(PORTAL_TOKEN_AUDIENCE)
      .setIssuedAt(Math.floor(this.clock.now().getTime() / 1000))
      .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
      .sign(this.privateKey);
  }

  isOne(token: string): boolean {
    return issuerOf(token) === PORTAL_TOKEN_ISSUER;
  }

  async sessionOf(token: string): Promise<Option<string>> {
    try {
      const { payload, protectedHeader } = await jwtVerify(token, this.publicKey, {
        issuer: PORTAL_TOKEN_ISSUER,
        audience: PORTAL_TOKEN_AUDIENCE,
        algorithms: [ALGORITHM],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['exp'],
        currentDate: this.clock.now(),
      });
      const session = payload[SESSION_CLAIM];
      return protectedHeader.kid === this.keyId && typeof session === 'string' && isCanonicalUuid(session) ? Some(session) : None;
    } catch {
      return None; // a local key, no network: whatever it is, it is no token of ours
    }
  }
}

/** An installation without a key to sign: no agent can sign in either, so nobody turned a portal on. */
export class NoPortalTokens implements PortalTokens {
  issue(): Promise<string> {
    return Promise.reject(new Error(`A portal needs ${AGENT_TOKEN_SIGNING_KEY_VARIABLE}`));
  }

  isOne(token: string): boolean {
    return issuerOf(token) === PORTAL_TOKEN_ISSUER;
  }

  sessionOf(): Promise<Option<string>> {
    return Promise.resolve(None);
  }
}

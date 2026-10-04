import { createPublicKey } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { InvalidEnvironmentError } from '../../config/env.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentTokenIssuer, AgentTokenVerifier, IssuedAgentToken } from '../application/ports/agent-tokens.js';
import { AuthenticationFailedError } from '../domain/identity.errors.js';
import { AGENT_TOKEN_SIGNING_KEY_VARIABLE } from './config/agent-auth.config.js';
import { CLOCK_TOLERANCE_SECONDS, credentialFailureReason, ed25519PrivateKeyOf } from './jose-shared.js';

/** Golden rule 10: agent tokens (`tasuke-api`) and customer tokens (`tasuke-contact`) are never interchangeable. */
export const TASUKE_ISSUER = 'tasuke';
export const TASUKE_API_AUDIENCE = 'tasuke-api';
export const AGENT_TOKEN_TTL_SECONDS = 15 * 60;
const ALGORITHM = 'EdDSA';

/**
 * Issues and verifies the Tasuke agent access token with one Ed25519 key. The token names the agent and nothing
 * else (golden rule 9: roles and memberships are loaded per request), lives 15 minutes and has no refresh token.
 * The public key is derived from the private one, so there is a single secret to configure.
 */
export class JoseAgentTokens implements AgentTokenIssuer, AgentTokenVerifier {
  private readonly privateKey: KeyObject;
  private readonly publicKey: KeyObject;

  constructor(
    privateKeyPem: string,
    private readonly keyId: string,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {
    const privateKey = ed25519PrivateKeyOf(privateKeyPem);
    if (privateKey === undefined) throw new InvalidEnvironmentError([AGENT_TOKEN_SIGNING_KEY_VARIABLE]); // never the key, nor the parser's message
    this.privateKey = privateKey;
    this.publicKey = createPublicKey(privateKey);
  }

  async issue(agentId: string): Promise<IssuedAgentToken> {
    const issuedAt = Math.floor(this.clock.now().getTime() / 1000);
    const accessToken = await new SignJWT({})
      .setProtectedHeader({ alg: ALGORITHM, kid: this.keyId, typ: 'JWT' })
      .setIssuer(TASUKE_ISSUER)
      .setAudience(TASUKE_API_AUDIENCE)
      .setSubject(agentId)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + AGENT_TOKEN_TTL_SECONDS)
      .setJti(this.ids.next())
      .sign(this.privateKey);
    return { accessToken, expiresIn: AGENT_TOKEN_TTL_SECONDS };
  }

  async verify(token: string): Promise<Result<string, AuthenticationFailedError>> {
    try {
      const { payload, protectedHeader } = await jwtVerify(token, this.publicKey, {
        issuer: TASUKE_ISSUER,
        audience: TASUKE_API_AUDIENCE,
        algorithms: [ALGORITHM],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['sub', 'exp'],
        currentDate: this.clock.now(),
      });
      // A single key today; a `kid` we do not hold is a rotated-away or foreign token. (Rotation would hold several.)
      if (protectedHeader.kid !== this.keyId) return Err(new AuthenticationFailedError('UNKNOWN_KEY'));
      return payload.sub === undefined || payload.sub === '' ? Err(new AuthenticationFailedError('INVALID_CLAIMS')) : Ok(payload.sub);
    } catch (error) {
      // Local key, no network: whatever is not a credential problem is an invalid token as far as the caller can tell.
      return Err(new AuthenticationFailedError(credentialFailureReason(error) ?? 'INVALID_TOKEN'));
    }
  }
}

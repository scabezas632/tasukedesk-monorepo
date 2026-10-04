import { createPrivateKey, createPublicKey } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { errors, jwtVerify, SignJWT } from 'jose';
import { InvalidEnvironmentError } from '../../config/env.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentTokenIssuer, AgentTokenVerifier, IssuedAgentToken } from '../application/ports/agent-tokens.js';
import { AuthenticationFailedError } from '../domain/identity.errors.js';
import type { AuthenticationFailureReason } from '../domain/identity.errors.js';

/** Golden rule 10: agent tokens (`tasuke-api`) and customer tokens (`tasuke-contact`) are never interchangeable. */
export const TASUKE_ISSUER = 'tasuke';
export const TASUKE_API_AUDIENCE = 'tasuke-api';
export const AGENT_TOKEN_TTL_SECONDS = 15 * 60;
const ALGORITHM = 'EdDSA';
const CLOCK_TOLERANCE_SECONDS = 5;

function reasonOf(error: unknown): AuthenticationFailureReason {
  if (error instanceof errors.JWTExpired) return 'TOKEN_EXPIRED';
  if (error instanceof errors.JWTClaimValidationFailed) return 'INVALID_CLAIMS';
  if (error instanceof errors.JOSEAlgNotAllowed) return 'ALGORITHM_NOT_ALLOWED';
  if (error instanceof errors.JWSSignatureVerificationFailed) return 'BAD_SIGNATURE';
  if (error instanceof errors.JWSInvalid || error instanceof errors.JWTInvalid) return 'MALFORMED_TOKEN';
  return 'INVALID_TOKEN';
}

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
    try {
      this.privateKey = createPrivateKey(privateKeyPem);
      this.publicKey = createPublicKey(this.privateKey);
    } catch {
      throw new InvalidEnvironmentError(['AGENT_TOKEN_SIGNING_KEY']); // never the key, nor the parser's message
    }
    if (this.privateKey.asymmetricKeyType !== 'ed25519') throw new InvalidEnvironmentError(['AGENT_TOKEN_SIGNING_KEY']);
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
      return Err(new AuthenticationFailedError(reasonOf(error)));
    }
  }
}

import { createPrivateKey, randomBytes } from 'node:crypto';
import { decodeProtectedHeader, importJWK, jwtVerify, SignJWT } from 'jose';
import { AuthenticationFailedError } from '../../../identity/domain/identity.errors.js';
import type { SecretSealer } from '../../../shared/application/secret-sealer.js';
import type { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import { CLOCK_TOLERANCE_SECONDS, credentialFailureReason } from '../../../shared/infrastructure/jose/jose-errors.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { McpSigningKeys } from '../../application/mcp-signing-keys.js';
import type {
  IssuedMcpAccessToken,
  McpAccessTokenContent,
  McpAccessTokenSigner,
  McpAccessTokenVerifier,
  VerifiedMcpAccessToken,
} from '../../application/ports/mcp-access-tokens.js';
import { mcpSigningKeyContextOf } from '../../application/ports/mcp-signing-key-factory.js';
import { MCP_ACCESS_TOKEN_TTL_SECONDS } from '../../domain/mcp-signing-key-ring.js';
import { McpSigningKeyUnavailableError } from '../../domain/mcp-token.errors.js';
import { MCP_TOKEN_ALGORITHM } from './ed25519-mcp-signing-key-factory.js';

/** RFC 9068 §2.1: the media type of a JWT access token. */
const ACCESS_TOKEN_TYPE = 'at+jwt';

export interface JoseMcpAccessTokensDeps {
  readonly keys: McpSigningKeys;
  readonly sealer: SecretSealer;
  readonly tenants: { current(): TenantId };
  readonly clock: Clock;
}

/**
 * MCP access tokens (ADR-0103 §3) with the organization's key ring: a JWT with `typ: at+jwt`, EdDSA, the `kid` of the key that signs now, 15 minutes of life and a
 * random `jti`. The private key is opened for each signature only; verifying needs only the public JWK of the token's `kid`. Nothing here logs: neither the token
 * nor a key ever reaches a log (§10).
 */
export class JoseMcpAccessTokens implements McpAccessTokenSigner, McpAccessTokenVerifier {
  constructor(private readonly deps: JoseMcpAccessTokensDeps) {}

  async sign(content: McpAccessTokenContent): Promise<Result<IssuedMcpAccessToken, SecretSealingNotConfiguredError | McpSigningKeyUnavailableError>> {
    const found = await this.deps.keys.signingKey();
    if (found.isErr()) return found;
    const key = found.unwrap();
    let pem: string;
    try {
      pem = await this.deps.sealer.unseal(key.privateKey, mcpSigningKeyContextOf(this.deps.tenants.current(), key.kid));
    } catch {
      // The master key changed or the sealed key is damaged: a typed refusal the token endpoint answers as a controlled error (nothing about the key is told).
      return Err(new McpSigningKeyUnavailableError());
    }
    const issuedAt = Math.floor(this.deps.clock.now().getTime() / 1000);
    let accessToken: string;
    try {
      accessToken = await new SignJWT({ ...content.claims })
        .setProtectedHeader({ alg: MCP_TOKEN_ALGORITHM, typ: ACCESS_TOKEN_TYPE, kid: key.kid })
        .setIssuer(content.issuer)
        .setAudience(content.audience)
        .setSubject(content.subject)
        .setIssuedAt(issuedAt)
        .setExpirationTime(issuedAt + MCP_ACCESS_TOKEN_TTL_SECONDS)
        .setJti(randomBytes(16).toString('base64url'))
        .sign(createPrivateKey(pem));
    } catch {
      // Unsealed, but not an Ed25519 key it can sign with (a damaged or foreign value): the same typed refusal, never a throw out of the token endpoint.
      return Err(new McpSigningKeyUnavailableError());
    }
    return Ok({ accessToken, expiresIn: MCP_ACCESS_TOKEN_TTL_SECONDS });
  }

  async verify(token: string, expected: { readonly issuer: string; readonly audience: string }): Promise<Result<VerifiedMcpAccessToken, AuthenticationFailedError>> {
    let kid: unknown;
    try {
      kid = decodeProtectedHeader(token).kid;
    } catch {
      return Err(new AuthenticationFailedError('MALFORMED_TOKEN'));
    }
    if (typeof kid !== 'string') return Err(new AuthenticationFailedError('UNKNOWN_KEY'));
    const key = await this.deps.keys.verifyingKey(kid);
    if (key.isNone()) return Err(new AuthenticationFailedError('UNKNOWN_KEY'));
    try {
      const { payload } = await jwtVerify(token, await importJWK(key.unwrap().publicJwk, MCP_TOKEN_ALGORITHM), {
        issuer: expected.issuer,
        audience: expected.audience,
        algorithms: [MCP_TOKEN_ALGORITHM],
        typ: ACCESS_TOKEN_TYPE,
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['sub', 'exp', 'iat', 'jti'],
        currentDate: this.deps.clock.now(),
      });
      if (typeof payload.sub !== 'string' || payload.sub === '') return Err(new AuthenticationFailedError('INVALID_CLAIMS'));
      return Ok({ kid, subject: payload.sub, claims: payload });
    } catch (error) {
      // Local keys, no network: whatever is not a credential problem is an invalid token as far as the caller can tell.
      return Err(new AuthenticationFailedError(credentialFailureReason(error) ?? 'INVALID_TOKEN'));
    }
  }
}

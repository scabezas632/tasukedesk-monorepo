import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { CompleteOidcSignIn } from '../../identity/application/complete-oidc-sign-in.js';
import type { IdentifyBridgeAgent } from '../../identity/application/identify-bridge-agent.js';
import type { StartOidcSignIn } from '../../identity/application/start-oidc-sign-in.js';
import { AuthenticationFailedError, RateLimitedError } from '../../identity/domain/identity.errors.js';
import type { DomainError } from '../../shared/kernel/domain-error.js';
import type { AgentSignIn, AgentSignInRefusal, McpOAuthSecrets } from '../application/ports/mcp-authorization.js';

/** What a refusal of the identity context becomes: a rate limit stays one (429); anything else is the generic failure, its reason for the log only. */
function refusalOf(error: DomainError): AgentSignInRefusal {
  if (error instanceof RateLimitedError) return { kind: 'RATE_LIMITED', retryAfterSeconds: error.retryAfterSeconds };
  return { kind: 'REFUSED', reason: error instanceof AuthenticationFailedError ? error.reason : error.code };
}

/**
 * `AgentSignIn` over the identity context's OIDC sign-in (ADR-0046 §3): the same start and return as a panel sign-in, with the purpose `MCP_AUTHORIZATION`
 * (ADR-0103 §2 step 2), so the provider and the panel callback registered at it are reused, and the return opens no panel session. A bridge sign-in returns to
 * the bridge's own panel callback with a product token, admitted the same way and opening no session either.
 */
export class IdentityAgentSignIn implements AgentSignIn {
  constructor(
    private readonly starter: Pick<StartOidcSignIn, 'execute'>,
    private readonly completer: Pick<CompleteOidcSignIn, 'identify'>,
    private readonly bridge: Pick<IdentifyBridgeAgent, 'execute'>,
  ) {}

  async start(input: Parameters<AgentSignIn['start']>[0]): ReturnType<AgentSignIn['start']> {
    const started = await this.starter.execute({
      tenantId: input.tenantId,
      provider: input.provider,
      redirectUri: input.redirectUri,
      mcpAuthorization: input.reference,
      ...(input.redirectOrigin !== undefined && { redirectOrigin: input.redirectOrigin }),
      ...(input.selectAccount === true && { selectAccount: true }),
    });
    if (started.isErr()) return { ok: false, ...refusalOf(started.unwrapErr()) };
    return { ok: true, ...started.unwrap() };
  }

  async identify(input: Parameters<AgentSignIn['identify']>[0]): ReturnType<AgentSignIn['identify']> {
    const identified = await this.completer.identify({ state: input.state, code: input.code, mcpAuthorization: input.reference });
    if (identified.isErr()) return { ok: false, ...refusalOf(identified.unwrapErr()) };
    const { tenantId, agentId, provider, subject } = identified.unwrap();
    return { ok: true, tenantId, identity: { agentId, provider, subject } };
  }

  async identifyBridge(input: Parameters<AgentSignIn['identifyBridge']>[0]): ReturnType<AgentSignIn['identifyBridge']> {
    const identified = await this.bridge.execute({ tenantId: input.tenantId, subjectToken: input.token });
    if (identified.isErr()) return { ok: false, ...refusalOf(identified.unwrapErr()) };
    return { ok: true, identity: identified.unwrap() };
  }
}

/** 256 random bits from the OS CSPRNG, base64url; kept as SHA-256 (hex). The values are random, so a fast hash is enough (the session tokens' reasoning). */
export class CryptoMcpOAuthSecrets implements McpOAuthSecrets {
  random(): string {
    return randomBytes(32).toString('base64url');
  }

  digestOf(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  sameDigest(a: string, b: string): boolean {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && timingSafeEqual(left, right);
  }
}

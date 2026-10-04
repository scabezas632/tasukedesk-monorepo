import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AuthenticationFailedError, TokenExchangeDisabledError } from '../domain/identity.errors.js';
import type { IdentityProviderUnavailableError } from '../domain/identity.errors.js';
import type { AgentByIdentityQuery } from './ports/agent-by-identity.query.js';
import type { AgentTokenIssuer, ExternalTokenVerifier, IssuedAgentToken } from './ports/agent-tokens.js';

export interface ExchangeAgentTokenCommand {
  /** A token of a configured agent identity provider. Never logged. */
  readonly subjectToken: string;
}

export type ExchangeAgentTokenError = AuthenticationFailedError | IdentityProviderUnavailableError | TokenExchangeDisabledError;

/**
 * ADR-0016: turns a verified external identity into a Tasuke agent token. The identity must be linked to an
 * ACTIVE `Agent` (no auto-provisioning). Unknown and inactive agents answer the same error as a bad token.
 * `undefined` verifier or issuer means the deployment configured no agent identity provider or signing key.
 */
export class ExchangeAgentToken {
  constructor(
    private readonly verifier: ExternalTokenVerifier | undefined,
    private readonly agents: AgentByIdentityQuery,
    private readonly issuer: AgentTokenIssuer | undefined,
  ) {}

  async execute(command: ExchangeAgentTokenCommand): Promise<Result<IssuedAgentToken, ExchangeAgentTokenError>> {
    if (this.verifier === undefined || this.issuer === undefined) return Err(new TokenExchangeDisabledError());
    const verified = await this.verifier.verify(command.subjectToken);
    if (verified.isErr()) return verified;
    const { provider, subject } = verified.unwrap();
    const access = await this.agents.findActive(provider, subject);
    if (access.isNone()) return Err(new AuthenticationFailedError('AGENT_UNAVAILABLE'));
    return Ok(await this.issuer.issue(access.unwrap().agentId));
  }
}

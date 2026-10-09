import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { SessionRevocationReason } from '../domain/agent-session.js';
import type { AgentSessionRepository } from '../domain/agent-session.repository.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err } from '../../shared/kernel/result.js';
import type { SessionTokens } from './ports/session-tokens.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';

export interface RevokeAgentSessionCommand {
  /** The tenant the request was resolved to (ADR-0030); in single mode the default one. */
  readonly tenantId: TenantId;
  /** The refresh token of the session, the current one or a retired one. Never logged, never recorded. */
  readonly refreshToken: string;
}

const MAX_ROUNDS = 3;

/**
 * ADR-0040: ends the session of a refresh token (the logout of the panel). Idempotent and silent about what it did not find, as RFC 7009 asks of a revocation: a token that is
 * unknown, malformed or of a session that is already over answers Ok and records nothing, so the endpoint cannot be used to learn which tokens exist. A retired token revokes too:
 * a BFF that lost the answer of its last refresh still holds the previous one and must be able to log out. The agent is the actor: it ended its own session.
 */
export class RevokeAgentSession {
  constructor(
    private readonly sessions: AgentSessionRepository,
    private readonly tokens: SessionTokens,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RevokeAgentSessionCommand): Promise<Result<void, ConcurrencyError>> {
    const hash = this.tokens.hashOf(command.refreshToken);
    if (hash === undefined) return Ok(undefined);
    for (let round = 1; round <= MAX_ROUNDS; round += 1) {
      const found = await this.sessions.findByTokenHash(hash);
      if (found.isNone()) return Ok(undefined);
      const session = found.unwrap();
      const ctx = this.contexts.create({ actor: { type: 'AGENT', tenantId: command.tenantId, agentId: session.agentId, platformAdmin: false, memberships: [], teamIds: [] } });
      // Expiry is a state, not an event (ADR-0040): a session that ran out of time (idle or absolute) is over already, so there is nothing to end and nothing to record.
      if (session.verdictFor(hash, ctx.now) === 'EXPIRED') return Ok(undefined);
      session.revoke(SessionRevocationReason.LOGOUT, ctx);
      const saved = await this.sessions.save(session);
      if (saved.isOk()) return saved;
    }
    return Err(new ConcurrencyError('AgentSession', 'revocation'));
  }
}

import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { LinkedIdentity } from '../domain/agent.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import { CurrentSessionUnknownError } from '../domain/agent-profile.errors.js';
import type { CurrentSessionIdentityCannotBeUnlinkedError, LastIdentityCannotBeUnlinkedError, SelfOnlyOperationError } from '../domain/agent-profile.errors.js';
import { SessionRevocationReason } from '../domain/agent-session.js';
import type { AgentSessionRepository } from '../domain/agent-session.repository.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError, IdentityNotLinkedError } from '../domain/identity.errors.js';
import type { PersonalAccessTokenNotAllowedError } from '../domain/personal-access-token.errors.js';
import type { AgentProfilePolicy } from './agent-profile.policy.js';
import { loadAgent } from './load-agent.js';
import type { AgentSignIns } from './ports/agent-sign-ins.js';

export interface UnlinkOwnIdentityCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  /** The provider (slug) whose identity goes: the subject is never shown to the agent, so it is never what the caller names. */
  readonly provider: string;
  /**
   * The identity the current panel session was opened with (ADR-0040): the access token names the agent only, so the caller supplies it. `null`: the token names no
   * session (issued before the `sid` claim), and nothing is unlinked (fails closed: any identity could be the current one).
   */
  readonly currentSession: LinkedIdentity | null;
  readonly correlationId?: string;
}

export type UnlinkOwnIdentityError =
  | SelfOnlyOperationError | PersonalAccessTokenNotAllowedError | AgentNotFoundError | IdentityNotLinkedError | CurrentSessionIdentityCannotBeUnlinkedError | LastIdentityCannotBeUnlinkedError | CurrentSessionUnknownError
  | ConcurrencyError | IdentityAlreadyLinkedError;

/**
 * ADR-0102 §4.5: the agent unlinks one of its identities, never the current session's, never the last one and never the last one at an active (enabled) provider. The
 * panel sessions opened with the unlinked identity are revoked in the same unit of work (ADR-0046 §12), each with its event, as `AGENT_UNAVAILABLE`: the agent no
 * longer holds that identity. Its last sign-in (§4.2) is forgotten in that unit of work too. Because the agent always keeps an identity at an enabled provider, a tenant admin can still sign in, so the lockout guard of
 * ADR-0046 §11 cannot be tripped here.
 */
export class UnlinkOwnIdentity {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentProfilePolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly sessions: AgentSessionRepository,
    private readonly providers: Pick<AgentIdentityProviderRepository, 'findEnabled'>,
    /** §4.2: the last sign-in of an identity goes with it. */
    private readonly signIns: Pick<AgentSignIns, 'forget'>,
  ) {}

  async execute(command: UnlinkOwnIdentityCommand): Promise<Result<void, UnlinkOwnIdentityError>> {
    const allowed = this.policy.ownIdentities(command.actor, command.agentId);
    if (allowed.isErr()) return allowed;
    const current = command.currentSession;
    if (current === null) return Err(new CurrentSessionUnknownError());
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, UnlinkOwnIdentityError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      const agent = loaded.unwrap();
      const activeProviders = new Set((await this.providers.findEnabled()).map((provider) => provider.slug));
      const unlinked = agent.unlinkOwnIdentity(command.provider, { current, activeProviders }, ctx);
      if (unlinked.isErr()) return unlinked;
      const saved = await this.agents.save(agent);
      if (saved.isErr()) return saved;
      const removed = unlinked.unwrap();
      await this.signIns.forget(agent.id, removed); // in the same unit of work: an unlink that rolls back forgets nothing
      for (const session of await this.sessions.findActiveByAgent(agent.id)) {
        const { provider, subject } = session.toSnapshot();
        if (!removed.some((identity) => identity.provider === provider && identity.subject === subject)) continue;
        session.revoke(SessionRevocationReason.AGENT_UNAVAILABLE, ctx);
        const revoked = await this.sessions.save(session); // a concurrent refresh is a write conflict: the unit of work runs again (as DeactivateAgent)
        if (revoked.isErr()) return revoked;
      }
      return Ok(undefined);
    });
  }
}

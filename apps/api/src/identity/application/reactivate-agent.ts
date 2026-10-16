import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError, InsufficientRoleError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import { loadAgent } from './load-agent.js';

export interface ReactivateAgentCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  readonly correlationId?: string;
}

/**
 * `IdentityAlreadyLinkedError` is in the store's contract and cannot happen here: an identity is unique across EVERY agent of the tenant, active or not (the unique index of
 * the agents, pinned by the repository contract), so while an agent is deactivated nobody else can be linked to its identities and its reactivation never meets a second
 * holder. Should a store ever answer it, the reactivation writes nothing and the caller gets the 409 IDENTITY_ALREADY_LINKED.
 */
export type ReactivateAgentError = InsufficientRoleError | SelfAdministrationNotAllowedError | AgentNotFoundError | IdentityAlreadyLinkedError | ConcurrencyError;

/**
 * The way back from offboarding (product-owner decision of 2026-10-16): the tenant admin, who deactivates (ADR-0026), reactivates. Idempotent. Access returns through the
 * identities still linked to the agent and its roles are the ones it kept; the panel sessions the deactivation revoked stay revoked (the agent signs in again) and the teams
 * it left are not rejoined. A sign-in never does this on its own (ADR-0046 §13): only this use case revives an agent. Nobody reactivates themselves.
 */
export class ReactivateAgent {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ReactivateAgentCommand): Promise<Result<void, ReactivateAgentError>> {
    const allowed = this.policy.check(command.actor, 'REACTIVATE_AGENT', command.agentId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ReactivateAgentError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      const agent = loaded.unwrap();
      const done = agent.reactivate(ctx);
      if (done.isErr()) return done;
      if (agent.peekEvents().length === 0) return Ok(undefined);
      return this.agents.save(agent);
    });
  }
}

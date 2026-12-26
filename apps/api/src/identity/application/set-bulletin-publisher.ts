import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError, InsufficientRoleError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import { loadAgent } from './load-agent.js';

export interface SetBulletinPublisherCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  readonly bulletinPublisher: boolean;
  readonly correlationId?: string;
}

export type SetBulletinPublisherError =
  | InsufficientRoleError | SelfAdministrationNotAllowedError | AgentNotFoundError | IdentityAlreadyLinkedError | ConcurrencyError;

/** ADR-0173 §9: grants or revokes the role Publicador (idempotent). The organization's administrator only, never on oneself (who may publish already). */
export class SetBulletinPublisher {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: SetBulletinPublisherCommand): Promise<Result<void, SetBulletinPublisherError>> {
    const allowed = this.policy.check(command.actor, command.bulletinPublisher ? 'GRANT_BULLETIN_PUBLISHER' : 'REVOKE_BULLETIN_PUBLISHER', command.agentId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, SetBulletinPublisherError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      const agent = loaded.unwrap();
      const changed = command.bulletinPublisher ? agent.grantBulletinPublisher(ctx) : agent.revokeBulletinPublisher(ctx);
      if (changed.isErr()) return changed;
      return this.agents.save(agent);
    });
  }
}

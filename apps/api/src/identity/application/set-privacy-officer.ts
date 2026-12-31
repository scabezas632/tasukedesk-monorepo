import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError, InsufficientRoleError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import { loadAgent } from './load-agent.js';

export interface SetPrivacyOfficerCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  readonly privacyOfficer: boolean;
  readonly correlationId?: string;
}

export type SetPrivacyOfficerError =
  | InsufficientRoleError | SelfAdministrationNotAllowedError | AgentNotFoundError | IdentityAlreadyLinkedError | ConcurrencyError;

/**
 * ADR-0191 §2: grants or revokes the permission «Responsable de privacidad» (idempotent). The organization's administrator only, never on oneself: whoever
 * administers the organization does not reach the personal data of its customers alone.
 */
export class SetPrivacyOfficer {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: SetPrivacyOfficerCommand): Promise<Result<void, SetPrivacyOfficerError>> {
    const allowed = this.policy.check(command.actor, command.privacyOfficer ? 'GRANT_PRIVACY_OFFICER' : 'REVOKE_PRIVACY_OFFICER', command.agentId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, SetPrivacyOfficerError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      const agent = loaded.unwrap();
      const changed = command.privacyOfficer ? agent.grantPrivacyOfficer(ctx) : agent.revokePrivacyOfficer(ctx);
      if (changed.isErr()) return changed;
      return this.agents.save(agent);
    });
  }
}

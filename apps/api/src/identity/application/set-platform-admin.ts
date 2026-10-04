import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError, InsufficientRoleError, LastPlatformAdminError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import { loadAgent } from './load-agent.js';
import { ensureNotLastPlatformAdmin } from './protect-last-platform-admin.js';

export interface SetPlatformAdminCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  readonly platformAdmin: boolean;
  readonly correlationId?: string;
}

export type SetPlatformAdminError =
  | InsufficientRoleError | SelfAdministrationNotAllowedError | AgentNotFoundError | LastPlatformAdminError | IdentityAlreadyLinkedError | ConcurrencyError;

/** Grants or revokes the platform admin mark (idempotent). Nobody changes their own mark; the last active admin keeps it. */
export class SetPlatformAdmin {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: SetPlatformAdminCommand): Promise<Result<void, SetPlatformAdminError>> {
    const allowed = this.policy.check(command.actor, 'SET_PLATFORM_ADMIN', command.agentId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, SetPlatformAdminError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      const agent = loaded.unwrap();
      if (!command.platformAdmin) {
        const protectedAdmin = await ensureNotLastPlatformAdmin(this.agents, agent);
        if (protectedAdmin.isErr()) return protectedAdmin;
      }
      const changed = command.platformAdmin ? agent.grantPlatformAdmin(ctx) : agent.revokePlatformAdmin(ctx);
      if (changed.isErr()) return changed;
      return this.agents.save(agent);
    });
  }
}

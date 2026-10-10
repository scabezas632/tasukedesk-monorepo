import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { Agent } from '../domain/agent.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { IdentityAlreadyLinkedError } from '../domain/identity.errors.js';
import type { InvalidAgentDataError } from '../domain/identity.errors.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';

/** The `SYSTEM` actor of the events the bootstrap records. */
export const BOOTSTRAP_ACTOR_REASON = 'bootstrap-admin';

export interface BootstrapPlatformAdminCommand {
  /**
   * The tenant the admin is created in (ADR-0030). The bootstrap never runs from a request: the boot seeder passes
   * the tenant it runs inside (`tenants.run`), the default one in single mode.
   */
  readonly tenantId: TenantId;
  readonly provider: string;
  /** Personal data: it only reaches the aggregate, never events or logs. */
  readonly subject: string;
  readonly displayName: string;
  readonly email?: string | undefined;
}

export type BootstrapOutcome =
  | { readonly kind: 'CREATED'; readonly agentId: string }
  /** An active platform admin exists: nothing to do. */
  | { readonly kind: 'ALREADY_PRESENT' }
  /** The configured identity belongs to another agent: it is never taken over; an operator has to decide. */
  | { readonly kind: 'IDENTITY_TAKEN' };

export type BootstrapPlatformAdminError = InvalidAgentDataError | ConcurrencyError;

/**
 * ADR-0017: the first PLATFORM_ADMIN comes from deployment configuration, not from the API. It runs on every
 * boot and is idempotent: it creates the admin only while no ACTIVE platform admin exists. Replicas booting at
 * once cannot create two: the admin set is locked inside the transaction, so the loser re-runs and gets
 * `ALREADY_PRESENT` (the unique identity index additionally covers two instances configured with the same identity).
 * It bypasses `AgentAdministrationPolicy` on purpose (there is no admin yet to authorize it): the actor is SYSTEM.
 */
export class BootstrapPlatformAdmin {
  constructor(
    private readonly agents: AgentRepository,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  execute(command: BootstrapPlatformAdminCommand): Promise<Result<BootstrapOutcome, BootstrapPlatformAdminError>> {
    return this.unitOfWork.run(async (): Promise<Result<BootstrapOutcome, BootstrapPlatformAdminError>> => {
      await this.agents.lockPlatformAdminSet(); // two instances booting at once: the loser re-runs and sees the winner
      if ((await this.agents.countActivePlatformAdmins()) > 0) return Ok({ kind: 'ALREADY_PRESENT' });
      const ctx = this.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: BOOTSTRAP_ACTOR_REASON } });
      const created = Agent.register({ displayName: command.displayName, email: command.email, platformAdmin: true }, ctx);
      if (created.isErr()) return created;
      const agent = created.unwrap();
      const linked = agent.linkIdentity({ provider: command.provider, subject: command.subject }, ctx);
      if (linked.isErr()) {
        const error = linked.unwrapErr();
        return error instanceof IdentityAlreadyLinkedError ? Ok({ kind: 'IDENTITY_TAKEN' }) : Err(error);
      }
      const saved = await this.agents.save(agent);
      if (saved.isErr()) {
        const error = saved.unwrapErr();
        return error instanceof IdentityAlreadyLinkedError ? Ok({ kind: 'IDENTITY_TAKEN' }) : Err(error);
      }
      return Ok({ kind: 'CREATED', agentId: agent.id });
    });
  }
}

import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError, InsufficientRoleError, LastSigningInTenantAdminError, LastTenantAdminError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import { loadAgent } from './load-agent.js';
import { ensureAdminsCanStillSignIn, ensureNotLastTenantAdmin } from './protect-last-tenant-admin.js';

export interface SetTenantAdminCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  readonly tenantAdmin: boolean;
  readonly correlationId?: string;
}

export type SetTenantAdminError =
  | InsufficientRoleError | SelfAdministrationNotAllowedError | AgentNotFoundError | LastTenantAdminError | LastSigningInTenantAdminError | IdentityAlreadyLinkedError | ConcurrencyError;

/** Grants or revokes the tenant admin mark (idempotent). Nobody changes their own mark; the last active admin keeps it, and so does the last one who can sign in (ADR-0046 §11). */
export class SetTenantAdmin {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    /** The enabled providers of the organization: the remaining admins must still be able to sign in through one (ADR-0046 §11). */
    private readonly providers: Pick<AgentIdentityProviderRepository, 'findEnabled'>,
  ) {}

  async execute(command: SetTenantAdminCommand): Promise<Result<void, SetTenantAdminError>> {
    const allowed = this.policy.check(command.actor, 'SET_TENANT_ADMIN', command.agentId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, SetTenantAdminError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      const agent = loaded.unwrap();
      if (!command.tenantAdmin) {
        const protectedAdmin = await ensureNotLastTenantAdmin(this.agents, agent);
        if (protectedAdmin.isErr()) return protectedAdmin;
        const signIn = await ensureAdminsCanStillSignIn(this.agents, this.providers, agent, []); // no longer an admin: it is no way in any more
        if (signIn.isErr()) return signIn;
      }
      const changed = command.tenantAdmin ? agent.grantTenantAdmin(ctx) : agent.revokeTenantAdmin(ctx);
      if (changed.isErr()) return changed;
      return this.agents.save(agent);
    });
  }
}

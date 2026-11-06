import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { managesDisplayName } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import { DisplayNameManagedByProviderError } from '../domain/agent-profile.errors.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError, InsufficientRoleError, InvalidAgentDataError } from '../domain/identity.errors.js';
import type { AgentProfilePolicy } from './agent-profile.policy.js';
import { loadAgent } from './load-agent.js';

export interface RenameAgentCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  readonly displayName: string;
  readonly correlationId?: string;
}

export type RenameAgentError = InsufficientRoleError | AgentNotFoundError | DisplayNameManagedByProviderError | InvalidAgentDataError | ConcurrencyError | IdentityAlreadyLinkedError;

/**
 * ADR-0102 §3.3: a TENANT_ADMIN corrects the name of an agent whose identities are all at untrusted providers (Google personal accounts). While the agent holds an
 * identity at a provider that manages the name (Google Workspace, OIDC, the bridge; any of the organization's that is not deleted, enabled or not), that provider
 * owns it and the rename is refused. An identity whose provider was deleted manages nothing: it can never sign in again.
 */
export class RenameAgent {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentProfilePolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly providers: Pick<AgentIdentityProviderRepository, 'list'>,
  ) {}

  async execute(command: RenameAgentCommand): Promise<Result<void, RenameAgentError>> {
    const allowed = this.policy.administerProfile(command.actor);
    if (allowed.isErr()) return allowed;
    const admin = allowed.unwrap();
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, RenameAgentError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      const agent = loaded.unwrap();
      const managing = new Set((await this.providers.list()).filter((provider) => managesDisplayName(provider.kind)).map((provider) => provider.slug));
      if (agent.toSnapshot().identities.some((identity) => managing.has(identity.provider))) return Err(new DisplayNameManagedByProviderError());
      const renamed = agent.rename(command.displayName, { renamedBy: admin.agentId }, ctx);
      if (renamed.isErr()) return renamed;
      const saved = await this.agents.save(agent);
      if (saved.isErr()) return saved;
      return Ok(undefined);
    });
  }
}

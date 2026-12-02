import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { LinkedIdentity } from '../domain/agent.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import type { SelfOnlyOperationError } from '../domain/agent-profile.errors.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { InvalidAgentDataError } from '../domain/identity.errors.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError } from '../domain/identity.errors.js';
import type { PersonalAccessTokenNotAllowedError } from '../domain/personal-access-token.errors.js';
import type { AgentProfilePolicy } from './agent-profile.policy.js';
import { loadAgent } from './load-agent.js';

export interface LinkOwnIdentityCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  /** An identity a provider of the organization VERIFIED in the link flow (ADR-0046 §3 with `selectAccount`): never one the caller typed. */
  readonly identity: LinkedIdentity;
  readonly correlationId?: string;
}

export type LinkOwnIdentityError = SelfOnlyOperationError | PersonalAccessTokenNotAllowedError | AgentNotFoundError | InvalidAgentDataError | IdentityAlreadyLinkedError | ConcurrencyError;

/**
 * ADR-0102 §4.4: the last step of linking another account, once its provider verified it: the identity joins the agent of the session. ADR-0026 allows it (it widens
 * no privilege). The provider must be active in the organization; an identity another agent holds is refused by the repository (`IdentityAlreadyLinkedError`).
 */
export class LinkOwnIdentity {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentProfilePolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly providers: Pick<AgentIdentityProviderRepository, 'findBySlug'>,
  ) {}

  async execute(command: LinkOwnIdentityCommand): Promise<Result<void, LinkOwnIdentityError>> {
    const allowed = this.policy.ownIdentities(command.actor, command.agentId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, LinkOwnIdentityError>> => {
      const provider = await this.providers.findBySlug(command.identity.provider);
      if (provider.isNone() || !provider.unwrap().isUsable()) return Err(new InvalidAgentDataError('provider'));
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      const agent = loaded.unwrap();
      const linked = agent.linkIdentity(command.identity, ctx);
      if (linked.isErr()) return linked;
      const saved = await this.agents.save(agent);
      if (saved.isErr()) return saved;
      return Ok(undefined);
    });
  }
}

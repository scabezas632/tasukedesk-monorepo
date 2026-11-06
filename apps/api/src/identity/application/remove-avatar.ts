import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isAvatarRemovalReason } from '../domain/agent-avatar.js';
import type { AgentAvatar, AvatarRemovalReason } from '../domain/agent-avatar.js';
import type { SelfOnlyOperationError } from '../domain/agent-profile.errors.js';
import type { Agent } from '../domain/agent.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { InvalidAgentDataError } from '../domain/identity.errors.js';
import type { AgentNotFoundError, IdentityAlreadyLinkedError, InsufficientRoleError } from '../domain/identity.errors.js';
import { discardAvatarBytes } from './agent-avatar-bytes.js';
import type { AgentProfilePolicy } from './agent-profile.policy.js';
import { loadAgent } from './load-agent.js';
import type { AgentAvatarStore } from './ports/agent-avatars.js';

type RemovalError = AgentNotFoundError | ConcurrencyError | IdentityAlreadyLinkedError;

/** Shared by both use cases: removes the image in one unit of work, then deletes its bytes (§9.3, best effort). */
async function removeAvatar(
  deps: { agents: AgentRepository; unitOfWork: UnitOfWork; avatars: AgentAvatarStore; logger: AppLogger },
  agentId: string,
  ctx: DomainContext,
  remove: (agent: Agent, ctx: DomainContext) => ReturnType<Agent['removeAvatar']>,
): Promise<Result<{ readonly removed: boolean }, RemovalError>> {
  let removed: AgentAvatar | undefined;
  let owner = '';
  const result = await deps.unitOfWork.run(async (): Promise<Result<void, RemovalError>> => {
    const loaded = await loadAgent(deps.agents, agentId);
    if (loaded.isErr()) return loaded;
    const agent = loaded.unwrap();
    const taken = remove(agent, ctx).unwrap(); // Result<_, never>
    if (taken.isNone()) return Ok(undefined); // nothing to remove: nothing is written
    const saved = await deps.agents.save(agent);
    if (saved.isErr()) return saved;
    [removed, owner] = [taken.unwrap(), agent.id];
    return Ok(undefined);
  });
  if (result.isErr()) return result;
  if (removed !== undefined) await discardAvatarBytes(deps.avatars, deps.logger, { tenantId: ctx.tenantId, agentId: owner, version: removed.version });
  return Ok({ removed: removed !== undefined });
}

export interface RemoveOwnAvatarCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  readonly correlationId?: string;
}

export type RemoveOwnAvatarError = SelfOnlyOperationError | RemovalError;

/** ADR-0102 §2.6: the agent goes back to its initials. */
export class RemoveOwnAvatar {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentProfilePolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly avatars: AgentAvatarStore,
    private readonly logger: AppLogger,
  ) {}

  async execute(command: RemoveOwnAvatarCommand): Promise<Result<{ readonly removed: boolean }, RemoveOwnAvatarError>> {
    const allowed = this.policy.ownProfile(command.actor, command.agentId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return removeAvatar({ agents: this.agents, unitOfWork: this.unitOfWork, avatars: this.avatars, logger: this.logger }, command.agentId, ctx, (agent, c) => agent.removeAvatar(c));
  }
}

export interface RemoveAgentAvatarCommand {
  readonly actor: ActorRef;
  readonly agentId: string;
  /** One of `AVATAR_REMOVAL_REASONS`: the caller's text until checked. */
  readonly reason: string;
  readonly correlationId?: string;
}

export type RemoveAgentAvatarError = InsufficientRoleError | InvalidAgentDataError | RemovalError;

/** ADR-0102 §2.10: a TENANT_ADMIN removes (never replaces) another agent's image, with a reason that goes into the audit. */
export class RemoveAgentAvatar {
  constructor(
    private readonly agents: AgentRepository,
    private readonly policy: AgentProfilePolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly avatars: AgentAvatarStore,
    private readonly logger: AppLogger,
  ) {}

  async execute(command: RemoveAgentAvatarCommand): Promise<Result<{ readonly removed: boolean }, RemoveAgentAvatarError>> {
    const allowed = this.policy.administerProfile(command.actor);
    if (allowed.isErr()) return allowed;
    if (!isAvatarRemovalReason(command.reason)) return Err(new InvalidAgentDataError('reason'));
    const byAdmin: { removedBy: string; reason: AvatarRemovalReason } = { removedBy: allowed.unwrap().agentId, reason: command.reason };
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return removeAvatar({ agents: this.agents, unitOfWork: this.unitOfWork, avatars: this.avatars, logger: this.logger }, command.agentId, ctx, (agent, c) => agent.removeAvatar(c, byAdmin));
  }
}

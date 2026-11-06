import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AvatarSize } from '../domain/agent-avatar.js';
import { AgentAvatarNotFoundError } from '../domain/agent-profile.errors.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { avatarKeyOf } from './ports/agent-avatars.js';
import type { AgentAvatarStore } from './ports/agent-avatars.js';

export interface GetAgentAvatarQuery {
  readonly actor: ActorRef;
  /** The caller's text (a path). */
  readonly agentId: string;
  readonly size: AvatarSize;
  /** The version the URL carries (`v`): only the current one is served, so a cached URL is never another image. */
  readonly version: number;
}

/**
 * ADR-0102 §2.5: one variant of an agent's current image, for any agent of the same organization (the request runs in its tenant, so another organization's agent is
 * not found). The key is built from the stored avatar, its storage id included. No image, another version, a customer or a service: the same not found.
 */
export class GetAgentAvatar {
  constructor(
    private readonly agents: Pick<AgentRepository, 'findById'>,
    private readonly store: AgentAvatarStore,
  ) {}

  async execute(query: GetAgentAvatarQuery): Promise<Result<Uint8Array, AgentAvatarNotFoundError>> {
    if (query.actor.type !== 'AGENT') return Err(new AgentAvatarNotFoundError());
    const agentId = canonicalUuid(query.agentId);
    if (agentId === undefined) return Err(new AgentAvatarNotFoundError());
    const found = await this.agents.findById(agentId);
    const avatar = found.isSome() ? found.unwrap().toSnapshot().avatar : null;
    if (avatar === null || avatar.version !== query.version) return Err(new AgentAvatarNotFoundError());
    const bytes = await this.store.open(avatarKeyOf(query.actor.tenantId, agentId, avatar), query.size);
    return bytes.isSome() ? Ok(bytes.unwrap()) : Err(new AgentAvatarNotFoundError());
  }
}

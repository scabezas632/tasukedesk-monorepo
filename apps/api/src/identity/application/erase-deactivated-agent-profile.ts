import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { AgentAvatar } from '../domain/agent-avatar.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { IdentityAlreadyLinkedError } from '../domain/identity.errors.js';
import type { AgentAvatarBytes } from './agent-avatar-bytes.js';
import { avatarKeyOf } from './ports/agent-avatars.js';
import { loadAgent } from './load-agent.js';

export interface EraseDeactivatedAgentProfileCommand {
  readonly tenantId: TenantId;
  readonly agentId: string;
  readonly correlationId?: string;
  /** The `identity.agent-deactivated` event this erasure follows. */
  readonly causationId?: string;
}

const REASON = 'agent-deactivated';

/**
 * ADR-0102 §9.2: once an agent is deactivated, the system erases its image (the bytes included) and its preferences, recorded as the events of the agent so the
 * audit keeps it. Idempotent: an agent already erased, active again or gone changes nothing. The bytes are deleted after the commit; a store that fails leaves
 * them to the orphan sweep.
 */
export class EraseDeactivatedAgentProfile {
  constructor(
    private readonly agents: AgentRepository,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly bytes: AgentAvatarBytes,
  ) {}

  async execute(command: EraseDeactivatedAgentProfileCommand): Promise<Result<{ readonly erased: boolean }, ConcurrencyError | IdentityAlreadyLinkedError>> {
    const ctx = this.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: REASON }, correlationId: command.correlationId, causationId: command.causationId });
    let removed: { readonly agentId: string; readonly avatar: AgentAvatar } | undefined;
    let erased = false;
    const result = await this.unitOfWork.run(async (): Promise<Result<void, ConcurrencyError | IdentityAlreadyLinkedError>> => {
      [removed, erased] = [undefined, false];
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return Ok(undefined); // gone: nothing of it is left to erase
      const agent = loaded.unwrap();
      const taken = agent.eraseProfile(ctx).unwrap(); // Result<_, never>
      if (agent.peekEvents().length === 0) return Ok(undefined);
      const saved = await this.agents.save(agent);
      if (saved.isErr()) return saved;
      [removed, erased] = [taken.isSome() ? { agentId: agent.id, avatar: taken.unwrap() } : undefined, true];
      return Ok(undefined);
    });
    if (result.isErr()) return result;
    if (removed !== undefined) await this.bytes.discard(avatarKeyOf(command.tenantId, removed.agentId, removed.avatar));
    return Ok({ erased });
  }
}

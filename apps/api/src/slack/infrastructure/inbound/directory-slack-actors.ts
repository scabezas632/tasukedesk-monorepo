import type { ActorRefAssembler, AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import type { AgentRepository } from '../../../identity/domain/agent.repository.js';
import { outsideThePanel } from '../../../shared/kernel/actor-ref.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { SlackUserDirectory } from '../../application/slack-user-directory.js';
import type { SlackActors } from './slack-inbound-ports.js';

/**
 * `SlackActors` as the agent guard builds an actor (ADR-0054 §5, golden rule 9): the Slack user's e-mail maps to an agent id (`SlackUserDirectory`, cached),
 * and the agent itself is read NOW, so a deactivated one or one whose teams changed acts as what it is today, never as the cache remembers it. The roles and
 * teams come from Tasuke Desk (the identity and products contexts), never from Slack. Never as the privacy officer (`outsideThePanel`).
 */
export class DirectorySlackActors implements SlackActors {
  constructor(
    private readonly users: Pick<SlackUserDirectory, 'agentIdOf'>,
    private readonly agents: Pick<AgentRepository, 'findById'>,
    private readonly assembler: Pick<ActorRefAssembler, 'forAgent'>,
    private readonly tenantId: () => TenantId,
  ) {}

  async actorOf(slackUserId: string): Promise<AgentActorRef | undefined> {
    const tenantId = this.tenantId();
    const agentId = await this.users.agentIdOf(tenantId, slackUserId);
    if (agentId === null) return undefined;
    const agent = await this.agents.findById(agentId);
    if (agent.isNone()) return undefined;
    const actor = await this.assembler.forAgent(agent.unwrap(), tenantId);
    return actor.isSome() ? outsideThePanel(actor.unwrap()) : undefined;
  }
}

import type { AgentActors } from '../../shared/application/agent-actors.js';
import { outsideThePanel } from '../../shared/kernel/actor-ref.js';
import { None } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ActorRefAssembler, AgentActorRef } from '../application/actor-ref.assembler.js';
import type { AgentRepository } from '../domain/agent.repository.js';

/**
 * `AgentActors` as the agent guard builds an actor (golden rule 9): the agent is read NOW and the assembler adds the teams it belongs to today, so work done
 * later on its behalf acts as what the agent is when it runs: a deactivated one acts as nobody. The same shape as the Slack actors (`DirectorySlackActors`).
 * Never as the privacy officer (`outsideThePanel`).
 */
export class RepositoryAgentActors implements AgentActors {
  constructor(
    private readonly agents: Pick<AgentRepository, 'findById'>,
    private readonly assembler: Pick<ActorRefAssembler, 'forAgent'>,
  ) {}

  async actorOf(tenantId: TenantId, agentId: string): Promise<Option<AgentActorRef>> {
    const id = canonicalUuid(agentId);
    if (id === undefined) return None;
    const agent = await this.agents.findById(id);
    if (agent.isNone()) return None;
    return (await this.assembler.forAgent(agent.unwrap(), tenantId)).map(outsideThePanel);
  }
}

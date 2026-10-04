import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { Agent } from '../domain/agent.js';
import type { ActiveAgentAccess } from './ports/agent-by-identity.query.js';
import type { TeamMembershipReader } from './ports/team-membership.reader.js';

export type AgentActorRef = Extract<ActorRef, { type: 'AGENT' }>;

/**
 * Builds the AGENT `ActorRef` the guards hand to use cases (ADR-0017, golden rule 9). The platform mark and the
 * product roles come from the identity context and the team ids from the products context, never from a token.
 * The result carries ids and roles only: no name, e-mail or subject (golden rule 7).
 *
 * `None` means "not an active agent". Unknown and inactive agents are deliberately indistinguishable, so
 * authentication failures leak nothing about who exists.
 */
export class ActorRefAssembler {
  constructor(private readonly teams: TeamMembershipReader) {}

  forAgent(agent: Agent): Promise<Option<AgentActorRef>> {
    const { id, active, platformAdmin, memberships } = agent.toSnapshot();
    return active ? this.assemble({ agentId: id, platformAdmin, memberships }) : Promise.resolve(None);
  }

  /** For the guards: the identity query already returns only ACTIVE agents. */
  forActiveAccess(access: ActiveAgentAccess): Promise<Option<AgentActorRef>> {
    return this.assemble(access);
  }

  private async assemble(access: ActiveAgentAccess): Promise<Option<AgentActorRef>> {
    const teamIds = await this.teams.teamIdsOf(access.agentId);
    return Some({ type: 'AGENT', agentId: access.agentId, platformAdmin: access.platformAdmin, memberships: [...access.memberships], teamIds: [...teamIds] });
  }
}

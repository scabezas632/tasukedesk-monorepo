import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { Agent } from '../domain/agent.js';
import type { ActiveAgentAccess } from './ports/agent-by-identity.query.js';
import type { TeamMembershipReader } from './ports/team-membership.reader.js';

export type AgentActorRef = Extract<ActorRef, { type: 'AGENT' }>;

/**
 * Builds the AGENT `ActorRef` the guards hand to use cases (ADR-0017, golden rule 9). The platform mark and the
 * product roles come from the identity context and the team ids from the products context, never from a token.
 * The result carries ids and roles only: no name, e-mail or subject (golden rule 7). The tenant is the one the guard resolved for the request (ADR-0030).
 *
 * `None` means "not an active agent". Unknown and inactive agents are deliberately indistinguishable, so
 * authentication failures leak nothing about who exists.
 */
export class ActorRefAssembler {
  constructor(private readonly teams: TeamMembershipReader) {}

  forAgent(agent: Agent, tenantId: TenantId): Promise<Option<AgentActorRef>> {
    const { id, active, tenantAdmin, memberships, knowledgeMemberships, bulletinPublisher, privacyOfficer } = agent.toSnapshot();
    return active ? this.assemble({ agentId: id, tenantAdmin, memberships, knowledgeMemberships, bulletinPublisher, privacyOfficer }, tenantId) : Promise.resolve(None);
  }

  /**
   * ADR-0131 §1: the agent behind a personal access token. The same actor the panel gets, loaded now (products, roles and teams are never in the token), except that it
   * is never the administrator of the organization nor «Publicador» (ADR-0173 §9) nor «Responsable de privacidad» (ADR-0191 §2), whatever the agent is, and it carries the credential marker so the policies of ADR-0131 §5 can refuse it.
   */
  async forPersonalAccessToken(agent: Agent, tenantId: TenantId): Promise<Option<AgentActorRef>> {
    const { id, active, memberships, knowledgeMemberships } = agent.toSnapshot();
    if (!active) return None;
    const actor = await this.assemble({ agentId: id, tenantAdmin: false, memberships, knowledgeMemberships }, tenantId);
    return actor.map((assembled): AgentActorRef => ({ ...assembled, credential: 'PERSONAL_ACCESS_TOKEN' }));
  }

  /** For the guards: the identity query already returns only ACTIVE agents. */
  forActiveAccess(access: ActiveAgentAccess, tenantId: TenantId): Promise<Option<AgentActorRef>> {
    return this.assemble(access, tenantId);
  }

  private async assemble(access: ActiveAgentAccess, tenantId: TenantId): Promise<Option<AgentActorRef>> {
    const teamIds = await this.teams.teamIdsOf(access.agentId);
    const knowledgeMemberships = access.knowledgeMemberships ?? [];
    return Some({
      type: 'AGENT',
      tenantId,
      agentId: access.agentId,
      tenantAdmin: access.tenantAdmin,
      memberships: [...access.memberships],
      ...(knowledgeMemberships.length === 0 ? {} : { knowledgeMemberships: [...knowledgeMemberships] }), // absent: no role in Dojo
      ...(access.bulletinPublisher === true ? { bulletinPublisher: true } : {}), // absent: not held
      ...(access.privacyOfficer === true ? { privacyOfficer: true } : {}), // absent: not held
      teamIds: [...teamIds],
    });
  }
}

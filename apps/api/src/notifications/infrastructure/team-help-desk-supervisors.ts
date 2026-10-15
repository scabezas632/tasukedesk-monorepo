import type { EscalationTeamDirectory } from '../../escalations/application/ports/escalation-team.directory.js';
import type { AgentProductAccessQuery } from '../../products/application/ports/agent-product-access.query.js';
import { hasAtLeast, ProductRole } from '../../shared/kernel/actor-ref.js';
import type { HelpDeskSupervisorDirectory } from '../application/ports/help-desk-supervisor.directory.js';

/**
 * Implements `HelpDeskSupervisorDirectory` (ADR-0058 §5) over the products' teams (the same directory the escalations read: a team, its product and its
 * members, who are the active ones) and the roles identity holds (golden rule 9: never a claim of a token). A team of another product answers nobody. One
 * role lookup per member: a help desk is a handful of people.
 */
export class TeamHelpDeskSupervisors implements HelpDeskSupervisorDirectory {
  constructor(
    private readonly teams: EscalationTeamDirectory,
    private readonly access: AgentProductAccessQuery,
  ) {}

  async supervisorsOf(teamId: string, productId: string): Promise<readonly string[]> {
    const found = await this.teams.find(teamId);
    if (found.isNone() || found.unwrap().productId !== productId) return [];
    const supervisors: string[] = [];
    for (const agentId of found.unwrap().memberIds) {
      const role = await this.access.roleIn(agentId, productId);
      if (role.isSome() && hasAtLeast(role.unwrap(), ProductRole.SUPERVISOR)) supervisors.push(agentId);
    }
    return supervisors;
  }
}

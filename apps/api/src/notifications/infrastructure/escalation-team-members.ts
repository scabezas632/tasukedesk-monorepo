import type { EscalationTeamDirectory } from '../../escalations/application/ports/escalation-team.directory.js';
import type { TeamMemberDirectory } from '../application/ports/team-member.directory.js';

/**
 * Implements `TeamMemberDirectory` (ADR-0154 §2) over the directory the escalation notices already read to tell a team (ADR-0055): the members of a team are its
 * active ones, so no other lookup is needed. A team that does not exist answers nobody.
 */
export class EscalationTeamMembers implements TeamMemberDirectory {
  constructor(private readonly teams: EscalationTeamDirectory) {}

  async activeMembersOf(teamId: string): Promise<readonly string[]> {
    const found = await this.teams.find(teamId);
    return found.isNone() ? [] : found.unwrap().memberIds;
  }
}

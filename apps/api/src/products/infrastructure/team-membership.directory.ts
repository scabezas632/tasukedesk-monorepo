import type { TeamMembershipReader } from '../../identity/application/ports/team-membership.reader.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TeamRepository } from '../domain/team.repository.js';

/** Adapter of identity's `TeamMembershipReader` over the products repository: `ActorRef.teamIds` come from here (ADR-0017). */
export class TeamMembershipDirectory implements TeamMembershipReader {
  constructor(private readonly teams: TeamRepository) {}

  teamIdsOf(agentId: string): Promise<readonly string[]> {
    const id = canonicalUuid(agentId);
    if (id === undefined) return Promise.resolve([]); // not an id: in no team, and the store (BSON UUIDs) would throw on it
    return this.teams.findIdsByMember(id);
  }
}

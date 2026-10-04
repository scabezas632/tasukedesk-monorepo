import type { TeamMembershipReader } from '../application/ports/team-membership.reader.js';

/**
 * Placeholder binding of `TeamMembershipReader`: nobody belongs to a team yet, because the products context
 * (teams) is built in slice 5, which replaces this class in `IdentityModule`. Until then an `ActorRef` has no
 * `teamIds`, so nothing that depends on team membership (replying to customers, golden rule 1) can be authorized.
 */
export class EmptyTeamMembershipReader implements TeamMembershipReader {
  teamIdsOf(): Promise<readonly string[]> {
    return Promise.resolve([]);
  }
}

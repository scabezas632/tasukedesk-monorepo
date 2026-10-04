/**
 * Which teams an agent belongs to. Teams live in the products context (ADR-0017, aggregate `Team`), which does
 * not exist yet: until slice 5 provides the real reader, the identity module binds `EmptyTeamMembershipReader`.
 */
export interface TeamMembershipReader {
  teamIdsOf(agentId: string): Promise<readonly string[]>;
}

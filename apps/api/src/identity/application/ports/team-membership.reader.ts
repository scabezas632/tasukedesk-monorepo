/**
 * Which teams an agent belongs to. Teams live in the products context (ADR-0017, aggregate `Team`), which implements
 * this port (`TeamMembershipDirectory`); the identity module binds it to `ActorRefAssembler`.
 */
export interface TeamMembershipReader {
  teamIdsOf(agentId: string): Promise<readonly string[]>;
}

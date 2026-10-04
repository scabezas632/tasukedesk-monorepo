/**
 * Which teams an agent belongs to. Teams live in the products context (ADR-0017, aggregate `Team`), which implements
 * this port (`TeamMembershipDirectory`); the identity module binds it to `ActorRefAssembler`.
 *
 * Contract: an id in any letter case is the same agent; a value that is not an id, or an agent in no team, answers `[]`
 * (never an error: the caller cannot tell them apart and need not). Faults of the store propagate. The answer is read
 * live on every authenticated request and is NOT cached: `ActorRef.teamIds` decide who may reply to a customer (golden
 * rule 1), so a member removed from a team must lose that power on the next request, not when a cache entry expires.
 */
export interface TeamMembershipReader {
  teamIdsOf(agentId: string): Promise<readonly string[]>;
}

/**
 * What the notifications context asks of the teams of another context to tell a whole team (ADR-0154 §2): the ids of its ACTIVE members (agents leave every team
 * when they are deactivated or lose their role in the product), read when the notice is made (golden rule 9). Empty for a team that does not exist or has none.
 * Implemented in this context's infrastructure over the same reader the escalation notices use (`EscalationTeamDirectory`).
 */
export interface TeamMemberDirectory {
  activeMembersOf(teamId: string): Promise<readonly string[]>;
}

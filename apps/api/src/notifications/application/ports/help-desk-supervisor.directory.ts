/**
 * What the notifications context asks of the teams and roles of other contexts for the SLA notices (ADR-0058 §5, ADR-0025): the members of a team who hold
 * `SUPERVISOR` or above in its product, read when the notice is made (roles and memberships come from Tasuke Desk, golden rule 9). Empty for a team that does
 * not exist or has none. Implemented in this context's infrastructure over the products' teams and the identity's roles.
 */
export interface HelpDeskSupervisorDirectory {
  supervisorsOf(teamId: string, productId: string): Promise<readonly string[]>;
}

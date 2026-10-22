/**
 * Asked of the products context by the import (ADR-0078 §3): whether the team, which the mapping file named for a group of the source help desk, is a team of
 * the product, so that the ticket's owner team always belongs to its product. False for an unknown team or product and for a value that is not an id.
 */
export interface ProductTeamDirectory {
  isTeamOf(productId: string, teamId: string): Promise<boolean>;
}

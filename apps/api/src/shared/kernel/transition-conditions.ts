/** The conditions of an edge on who moves the ticket, as a product's workflow keeps them (ADR-0017, ADR-0027). */
export interface WhoMayMove {
  readonly minimumRole: string | null;
  readonly assigneeOnly: boolean;
  readonly teamIds: readonly string[];
}

/**
 * An edge any actor without a role, an assignment or a team may take (ADR-0084 §3): the only ones an AUTOMATION or an INTEGRATION moves through. Ticketing asks it
 * of the edge a ticket is about to take, and products of every edge of a version, to say where the status action of a rule works (ADR-0144 §3).
 */
export const asksNothingOfWhoMoves = (conditions: WhoMayMove): boolean => conditions.minimumRole === null && !conditions.assigneeOnly && conditions.teamIds.length === 0;

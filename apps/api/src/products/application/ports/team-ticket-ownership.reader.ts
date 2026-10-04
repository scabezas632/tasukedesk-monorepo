/**
 * Whether a team owns tickets (`ownerTeamId`, ADR-0025). A help desk that does cannot change level, or its tickets would
 * have an owner that is no longer level 1.
 *
 * Tickets do not exist yet: until slice 7 (the ticketing context) provides the real reader, the products module binds
 * `NoTicketsYetOwnershipReader`, which answers false. Slice 7 replaces that binding; nothing else changes.
 */
export interface TeamTicketOwnershipReader {
  ownsTickets(teamId: string): Promise<boolean>;
}

/**
 * Whether a team owns tickets (`ownerTeamId`, ADR-0025). A help desk that does cannot change level, or its tickets would
 * have an owner that is no longer level 1.
 *
 * The ticketing context implements it (`TicketTeamOwnershipReader`, bound through its `TicketStoreModule`): products never
 * reads tickets itself.
 */
export interface TeamTicketOwnershipReader {
  ownsTickets(teamId: string): Promise<boolean>;
}

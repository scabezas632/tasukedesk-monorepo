import type { TeamTicketOwnershipReader } from '../application/ports/team-ticket-ownership.reader.js';

/**
 * Placeholder binding of `TeamTicketOwnershipReader`: tickets do not exist yet, so no team owns any. Slice 7 (the
 * ticketing context) replaces this class in `ProductsModule` with a reader of `tickets.ownerTeamId`; until then
 * `ChangeTeamLevel` never answers `TeamOwnsTicketsError`.
 */
export class NoTicketsYetOwnershipReader implements TeamTicketOwnershipReader {
  ownsTickets(): Promise<boolean> {
    return Promise.resolve(false);
  }
}

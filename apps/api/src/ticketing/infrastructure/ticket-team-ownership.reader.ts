import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TeamTicketOwnershipReader } from '../../products/application/ports/team-ticket-ownership.reader.js';
import type { TicketDoc } from './persistence/ticket.schema.js';

/**
 * Implements the products port `TeamTicketOwnershipReader` (ADR-0025): whether a team is the `ownerTeamId` of any ticket of the tenant of the context. A
 * help desk that owns tickets cannot change level, or its tickets would have an owner that is no longer level 1. One indexed read
 * (by owner team: the first key of the index of the list of tickets by team), however many tickets there are.
 */
export class TicketTeamOwnershipReader implements TeamTicketOwnershipReader {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async ownsTickets(teamId: string): Promise<boolean> {
    const id = canonicalUuid(teamId);
    if (id === undefined) return false; // not an id: it owns nothing, and BSON UUIDs would throw on it
    return (await this.tickets.findOne({ ownerTeamId: toBinary(id) }, { projection: { _id: 1 } })) !== null;
  }
}

import type { Model } from 'mongoose';
import { toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TeamTicketOwnershipReader } from '../../products/application/ports/team-ticket-ownership.reader.js';
import type { TicketDoc } from './persistence/ticket.schema.js';

/**
 * Implements the products port `TeamTicketOwnershipReader` (ADR-0025): whether a team is the `ownerTeamId` of any ticket. A
 * help desk that owns tickets cannot change level, or its tickets would have an owner that is no longer level 1. One indexed read
 * (the filter repeats the partial index by owner team), however many tickets there are.
 */
export class TicketTeamOwnershipReader implements TeamTicketOwnershipReader {
  constructor(private readonly tickets: Model<TicketDoc>) {}

  async ownsTickets(teamId: string): Promise<boolean> {
    const id = canonicalUuid(teamId);
    if (id === undefined) return false; // not an id: it owns nothing, and BSON UUIDs would throw on it
    return (await this.tickets.exists({ ownerTeamId: { $eq: toBinary(id), $type: 'binData' } })) !== null;
  }
}

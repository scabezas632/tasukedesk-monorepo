import type { ResolutionTicket, ResolutionTicketsReader } from '../../../analytics/application/ports/resolution-tickets.reader.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { TicketStateType } from '../../domain/ticket-vocabulary.js';
import type { TicketDoc } from './ticket.schema.js';

const PROJECTION = { state: 1, tagIds: 1, topicId: 1, 'sla.suspended': 1, 'sla.resolution.breachedAt': 1, 'sla.resolution.metAt': 1 } as const;

const toTicket = ({ state, tagIds, topicId, sla }: TicketDoc): ResolutionTicket => ({
  discarded: state === TicketStateType.DISCARDED,
  tagIds: (tagIds ?? []).map(fromBinary),
  topicId: topicId ? fromBinary(topicId) : null,
  resolutionClock: sla ? { breachedAt: sla.resolution.breachedAt ?? null, metAt: sla.resolution.metAt ?? null, suspended: sla.suspended ?? false } : null,
});

/** Implements the analytics port `ResolutionTicketsReader` (ADR-0165) over `tickets`, by id, projecting ids and SLA instants alone. */
export class MongoResolutionTicketsReader implements ResolutionTicketsReader {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async ticketsOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, ResolutionTicket>> {
    const ids = ticketIds.flatMap((ticketId) => canonicalUuid(ticketId) ?? []);
    if (ids.length === 0) return new Map();
    const docs = await this.tickets.find({ _id: { $in: ids.map(toBinary) } }, { projection: PROJECTION });
    return new Map(docs.map((doc) => [fromBinary(doc._id), toTicket(doc)]));
  }
}

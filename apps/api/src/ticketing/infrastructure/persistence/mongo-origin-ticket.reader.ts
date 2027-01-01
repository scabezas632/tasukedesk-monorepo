import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { OriginTicket, OriginTicketReader } from '../../application/ports/origin-ticket.reader.js';
import type { TicketSource } from '../../domain/ticket-vocabulary.js';
import type { TicketDependencyDoc } from './ticket-dependency.schema.js';
import type { TicketDoc } from './ticket.schema.js';

/** What is read of the ticket a request came from: its customer's name and company, never their address (golden rule 7, ADR-0147 §3). */
export const ORIGIN_TICKET_PROJECTION = { source: 1, productId: 1, contactId: 1, 'contact.pii.displayName': 1, 'contact.companyId': 1, frozenAt: 1 } as const;

/**
 * ADR-0147 §2: the tickets a page of internal requests came from. At most three queries whatever the size of the page: the dependencies (the unique index on the
 * dependent ticket), the links of the tickets without one, and the origins; the last two by `_id`.
 */
export class MongoOriginTicketReader implements OriginTicketReader {
  constructor(
    private readonly tickets: TenantScopedCollection<TicketDoc>,
    private readonly dependencies: TenantScopedCollection<TicketDependencyDoc>,
  ) {}

  async originsOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, OriginTicket>> {
    if (ticketIds.length === 0) return new Map();
    const dependencies = await this.dependencies.driver.find({ dependentTicketId: { $in: ticketIds.map(toBinary) } }, { projection: { dependentTicketId: 1, originTicketId: 1 } });
    const originIdOf = new Map(dependencies.map((doc) => [fromBinary(doc.dependentTicketId), fromBinary(doc.originTicketId)]));
    const unlinked = ticketIds.filter((id) => !originIdOf.has(id));
    if (unlinked.length > 0) {
      const linked = await this.tickets.driver.find({ _id: { $in: unlinked.map(toBinary) } }, { projection: { 'origin.ticketId': 1 } });
      for (const doc of linked) if (doc.origin != null) originIdOf.set(fromBinary(doc._id), fromBinary(doc.origin.ticketId));
    }
    if (originIdOf.size === 0) return new Map();
    const docs = await this.tickets.driver.find({ _id: { $in: [...new Set(originIdOf.values())].map(toBinary) } }, { projection: ORIGIN_TICKET_PROJECTION });
    const origins = new Map(docs.map((doc) => [fromBinary(doc._id), originOf(doc)]));
    return new Map([...originIdOf].flatMap(([id, originId]) => {
      const origin = origins.get(originId);
      return origin === undefined ? [] : [[id, origin] as const];
    }));
  }
}

const originOf = (doc: TicketDoc): OriginTicket => ({
  ticketId: fromBinary(doc._id),
  source: doc.source as TicketSource,
  productId: doc.productId === null ? null : fromBinary(doc.productId),
  contact: { contactId: fromBinary(doc.contactId), displayName: doc.contact.pii.displayName, companyId: doc.contact.companyId === null ? null : fromBinary(doc.contact.companyId) },
  ...(doc.frozenAt instanceof Date ? { frozenAt: doc.frozenAt } : {}),
});

import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { TicketRelationDoc } from '../../../ticketing/infrastructure/persistence/ticket-relation.schema.js';
import type { RelatedTicketsReader } from '../../application/ports/related-tickets.reader.js';

/**
 * Implements `RelatedTicketsReader` over ticketing's `ticket_relations` (ADR-0076 §1), like `MongoEscalationTicketReader` does the other way: the pair of each
 * relation of the ticket, from either side (the pair index serves `a`, its own index `b`), projecting the pair only. Asked inside a transaction, it reads what
 * that transaction sees.
 */
export class MongoRelatedTicketsReader implements RelatedTicketsReader {
  constructor(private readonly relations: TenantScopedCollection<TicketRelationDoc>) {}

  async relatedTicketIdsOf(ticketId: string, relatedBy?: Date): Promise<readonly string[]> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return [];
    const binary = toBinary(id);
    const docs = await this.relations.find(
      { $or: [{ a: binary }, { b: binary }], ...(relatedBy === undefined ? {} : { relatedAt: { $lte: relatedBy } }) },
      { projection: { a: 1, b: 1 }, sort: { relatedAt: 1, _id: 1 } },
    );
    return docs.map((doc) => {
      const [a, b] = [fromBinary(doc.a), fromBinary(doc.b)];
      return a === id ? b : a;
    });
  }
}

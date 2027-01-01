import { isFrozenData } from '../../../shared/kernel/frozen-data.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { TriageQueueCriteria, TriageQueueReader, TriageTicketRow } from '../../application/ports/triage-queue.reader.js';
import type { TicketPriority, TicketSource } from '../../domain/ticket-vocabulary.js';
import { TicketStateType } from '../../domain/ticket-vocabulary.js';
import type { TicketDoc } from './ticket.schema.js';

/** The queue (ADR-0018): the tickets in triage. It repeats the filter of the partial index that serves it, or the planner could not prove the index covers the query. */
export const TRIAGE_QUEUE_FILTER = { state: TicketStateType.PENDING_TRIAGE } as const;
/** The `triage` order of the inbox: URGENT first, then the longest wait (the oldest last activity), the id making it total. */
export const TRIAGE_QUEUE_SORT = { priorityRank: 1, lastMessageAt: 1, _id: 1 } as const;
/** Only what a row is made of: never the address of the requester, nor the rest of the document. */
const PROJECTION = { number: 1, priority: 1, source: 1, contactId: 1, 'contact.companyId': 1, 'contact.pii.displayName': 1, createdAt: 1, lastMessageAt: 1, messageCount: 1, 'pii.subject': 1, 'pii.excerpt': 1, frozenAt: 1, erasedAt: 1 } as const;

const rowOf = (doc: TicketDoc): TriageTicketRow => ({
  id: fromBinary(doc._id),
  number: doc.number,
  priority: doc.priority as TicketPriority,
  source: doc.source as TicketSource,
  contact: { contactId: fromBinary(doc.contactId), displayName: doc.contact.pii.displayName, companyId: doc.contact.companyId === null ? null : fromBinary(doc.contact.companyId) },
  createdAt: doc.createdAt,
  lastMessageAt: doc.lastMessageAt,
  messageCount: doc.messageCount,
  subject: doc.pii?.subject ?? null,
  excerpt: doc.pii?.excerpt ?? '',
  ...(isFrozenData(doc) ? { frozenAt: doc.frozenAt as Date } : {}), // ADR-0191 §5
});

/** Every query is the tenant's: the TenantScopedCollection adds the tenant of the context (ADR-0030), the first key of the queue's index. */
export class MongoTriageQueueReader implements TriageQueueReader {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async page(criteria: TriageQueueCriteria): Promise<readonly TriageTicketRow[]> {
    let filter: Record<string, unknown> = { ...TRIAGE_QUEUE_FILTER };
    if (criteria.after !== undefined) {
      const id = canonicalUuid(criteria.after.id);
      if (id === undefined) return []; // the BSON conversion would throw on it
      const { createdAt: at, priorityRank: rank } = criteria.after;
      filter = { ...filter, $or: [{ priorityRank: { $gt: rank } }, { priorityRank: rank, $or: [{ lastMessageAt: { $gt: at } }, { lastMessageAt: at, _id: { $gt: toBinary(id) } }] }] };
    }
    // The driver's collection: Mongoose cannot compare a BSON UUID with `$gt`, and the keyset needs it on `_id`.
    const docs = await this.tickets.driver.find(filter, { projection: PROJECTION, sort: TRIAGE_QUEUE_SORT, limit: criteria.limit });
    return docs.map(rowOf);
  }

  count(): Promise<number> {
    return this.tickets.driver.countDocuments({ ...TRIAGE_QUEUE_FILTER });
  }
}

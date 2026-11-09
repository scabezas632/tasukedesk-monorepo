import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ImportedTicketReader, ImportedTicketRow, ImportedTicketsQuery } from '../../application/ports/imported-ticket.reader.js';
import { TicketStateType } from '../../domain/ticket-vocabulary.js';
import type { TicketDoc } from './ticket.schema.js';

/** Only what a row is made of: never the contact, the subject or the rest of the document. */
const PROJECTION = { number: 1, externalId: 1 } as const;

/**
 * ADR-0106 §1-§2: a page of the organization's imported tickets a new pass could modify, by `_id` (UUIDv7, the order of creation: nothing a re-sync writes
 * moves it). An operator's one-off pass over the tickets: it walks the `_id` index once in all, page after page, rather than adding an index to every ticket.
 */
export class MongoImportedTicketReader implements ImportedTicketReader {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async modifiablePage(query: ImportedTicketsQuery): Promise<readonly ImportedTicketRow[]> {
    const afterId = query.afterId === undefined ? undefined : canonicalUuid(query.afterId);
    if (query.afterId !== undefined && afterId === undefined) return []; // the BSON conversion would throw on it
    const prefix = `${query.system.toLowerCase()}:`;
    const filter = {
      importedFrom: query.system,
      externalId: { $regex: `^${RegExp.escape(prefix)}` },
      state: TicketStateType.PRODUCT,
      statusCategory: { $ne: StatusCategory.CLOSED },
      ...(afterId === undefined ? {} : { _id: { $gt: toBinary(afterId) } }),
    };
    // The driver's collection: Mongoose cannot compare a BSON UUID with `$gt`, and the keyset needs it on `_id`.
    const docs = await this.tickets.driver.find(filter, { projection: PROJECTION, sort: { _id: 1 }, limit: query.limit });
    return docs.flatMap((doc) => (typeof doc.externalId === 'string' && doc.externalId.startsWith(prefix) ? [{ id: fromBinary(doc._id), number: doc.number, sourceId: doc.externalId.slice(prefix.length) }] : []));
  }
}

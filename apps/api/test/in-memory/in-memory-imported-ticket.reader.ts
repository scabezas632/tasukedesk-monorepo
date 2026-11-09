import type { ImportedTicketReader, ImportedTicketRow, ImportedTicketsQuery } from '../../src/ticketing/application/ports/imported-ticket.reader.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import type { InMemoryTicketRepository } from './in-memory-ticket.repository.js';

/** Same contract as the Mongo reader, over the rows of the in-memory ticket repository. */
export class InMemoryImportedTicketReader implements ImportedTicketReader {
  constructor(private readonly source: Pick<InMemoryTicketRepository, 'snapshots'>) {}

  modifiablePage(query: ImportedTicketsQuery): Promise<readonly ImportedTicketRow[]> {
    const afterId = query.afterId === undefined ? undefined : canonicalUuid(query.afterId);
    if (query.afterId !== undefined && afterId === undefined) return Promise.resolve([]);
    const prefix = `${query.system.toLowerCase()}:`;
    const rows = this.source
      .snapshots()
      .filter((s) => s.importedFrom === query.system && s.externalId?.startsWith(prefix) === true && s.state.type === 'PRODUCT' && s.state.statusCategory !== 'CLOSED')
      .filter((s) => afterId === undefined || s.id > afterId)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .slice(0, query.limit)
      .map((s) => ({ id: s.id, number: s.number, sourceId: (s.externalId as string).slice(prefix.length) }));
    return Promise.resolve(rows);
  }
}

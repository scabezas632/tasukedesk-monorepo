import { isFrozenData } from '../../src/shared/kernel/frozen-data.js';
import type { TriageQueueCriteria, TriageQueueReader, TriageTicketRow } from '../../src/ticketing/application/ports/triage-queue.reader.js';
import type { TicketSnapshot } from '../../src/ticketing/domain/ticket.js';
import { PRIORITY_RANK } from '../../src/ticketing/domain/ticket-vocabulary.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import type { InMemoryTicketRepository } from './in-memory-ticket.repository.js';

const rowOf = (s: TicketSnapshot): TriageTicketRow => ({
  id: s.id,
  number: s.number,
  priority: s.priority,
  source: s.source,
  contact: { contactId: s.contactId, displayName: s.contact.displayName, companyId: s.contact.companyId },
  createdAt: s.createdAt,
  lastMessageAt: s.lastMessageAt,
  messageCount: s.messageCount,
  subject: s.subject,
  excerpt: s.excerpt,
  ...(isFrozenData(s) ? { frozenAt: s.frozenAt as Date } : {}),
});

/** The `triage` order: rank, then last activity, then id, all ascending. */
const compare = (a: TicketSnapshot, b: TicketSnapshot): number =>
  PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.lastMessageAt.getTime() - b.lastMessageAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Same contract as the Mongo reader, over the rows of the in-memory ticket repository. */
export class InMemoryTriageQueueReader implements TriageQueueReader {
  constructor(private readonly source: Pick<InMemoryTicketRepository, 'snapshots'>) {}

  page(criteria: TriageQueueCriteria): Promise<readonly TriageTicketRow[]> {
    const after = criteria.after;
    const afterId = after === undefined ? undefined : canonicalUuid(after.id);
    if (after !== undefined && afterId === undefined) return Promise.resolve([]);
    const rows = this.queue()
      .filter((s) => {
        if (after === undefined || afterId === undefined) return true;
        const rank = PRIORITY_RANK[s.priority];
        if (rank !== after.priorityRank) return rank > after.priorityRank;
        const at = s.lastMessageAt.getTime() - after.createdAt.getTime();
        return at !== 0 ? at > 0 : s.id > afterId;
      })
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map(rowOf));
  }

  count(): Promise<number> {
    return Promise.resolve(this.queue().length);
  }

  private queue(): TicketSnapshot[] {
    return this.source.snapshots().filter((s) => s.state.type === 'PENDING_TRIAGE').sort(compare);
  }
}

import type { ContactTicketListCriteria, CustomerTicketRow, TicketListCriteria, TicketListReader, TicketListRow } from '../../src/ticketing/application/ports/ticket-list.reader.js';
import { canSeeInScope } from '../../src/ticketing/application/ticket-visibility.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import type { TicketSnapshot } from '../../src/ticketing/domain/ticket.js';
import { PRIORITY_RANK } from '../../src/ticketing/domain/ticket-vocabulary.js';
import type { InMemoryTicketRepository } from './in-memory-ticket.repository.js';

const rowOf = (snapshot: TicketSnapshot): TicketListRow => {
  const { state } = snapshot;
  if (state.type === 'PENDING_TRIAGE' || snapshot.productId === null || snapshot.ownerTeamId === null) throw new Error('A list shows tickets of a product only');
  const place = state.type === 'PRODUCT' ? state : state.previous; // a discarded ticket is listed with the place it had
  return {
    id: snapshot.id,
    number: snapshot.number,
    productId: snapshot.productId,
    ownerTeamId: snapshot.ownerTeamId,
    assigneeId: snapshot.assigneeId,
    statusId: place.statusId,
    statusCategory: place.statusCategory,
    priority: snapshot.priority,
    topicId: snapshot.topicId,
    source: snapshot.source,
    contact: { contactId: snapshot.contactId, displayName: snapshot.contact.displayName, companyId: snapshot.contact.companyId },
    createdAt: snapshot.createdAt,
    lastMessageAt: snapshot.lastMessageAt,
    messageCount: snapshot.messageCount,
    subject: snapshot.subject,
    excerpt: snapshot.excerpt,
    discard: state.type === 'DISCARDED' ? { reason: state.reason, discardedAt: state.discardedAt } : null,
  };
};

const customerRowOf = (snapshot: TicketSnapshot): CustomerTicketRow => ({
  id: snapshot.id,
  number: snapshot.number,
  createdAt: snapshot.createdAt,
  origin: snapshot.origin === null ? null : { kind: snapshot.origin.kind, ticketId: snapshot.origin.ticketId },
});

/**
 * The same contract as the Mongo list reader, over the rows of the in-memory ticket repository: the scope and the filters decide which
 * tickets are rows at all (nothing is built and then dropped), the order is `(createdAt, id)` newest first and a value that is not an id
 * as a filter answers nothing, like the store that would throw on it.
 */
export class InMemoryTicketListReader implements TicketListReader {
  constructor(private readonly tickets: InMemoryTicketRepository) {}

  page(criteria: TicketListCriteria): Promise<readonly TicketListRow[]> {
    const [product, team, topic] = [
      criteria.productId === undefined ? undefined : canonicalUuid(criteria.productId),
      criteria.ownerTeamId === undefined ? undefined : canonicalUuid(criteria.ownerTeamId),
      criteria.topicId === undefined ? undefined : canonicalUuid(criteria.topicId),
    ];
    const assignee = criteria.assignee === undefined || criteria.assignee === 'UNASSIGNED' ? criteria.assignee : canonicalUuid(criteria.assignee.agentId);
    if ((criteria.productId !== undefined && product === undefined) || (criteria.ownerTeamId !== undefined && team === undefined) || (criteria.topicId !== undefined && topic === undefined) || (assignee === undefined && criteria.assignee !== undefined)) return Promise.resolve([]);
    const { after } = criteria;
    if (after !== undefined && canonicalUuid(after.id) === undefined) return Promise.resolve([]); // a cursor whose id is not an id answers nothing, like the store
    const sort = criteria.sort ?? 'newest';
    const wanted = criteria.discarded === true ? 'DISCARDED' : 'PRODUCT';
    const placeOf = (s: TicketSnapshot) => (s.state.type === 'PRODUCT' ? s.state : s.state.type === 'DISCARDED' ? s.state.previous : undefined);
    const time = (s: { readonly createdAt: Date }): number => s.createdAt.getTime();
    // The keyset of each sort: the tickets that come AFTER the cursor in the order of the list.
    const newestFirst = (a: TicketSnapshot, b: TicketSnapshot): number => time(b) - time(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
    const afterCursor = (s: TicketSnapshot): boolean => {
      if (after === undefined) return true;
      const [at, id] = [time(after), after.id];
      if (sort === 'oldest') return time(s) > at || (time(s) === at && s.id > id);
      const newer = time(s) < at || (time(s) === at && s.id < id);
      if (sort === 'newest') return newer;
      const [rank, last] = [PRIORITY_RANK[s.priority], after.priorityRank ?? -1];
      return rank > last || (rank === last && newer);
    };
    const order = (a: TicketSnapshot, b: TicketSnapshot): number => {
      if (sort === 'oldest') return time(a) - time(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      if (sort === 'priority') return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || newestFirst(a, b);
      return newestFirst(a, b);
    };
    const rows = this.tickets
      .snapshots()
      .filter((s) => s.state.type === wanted && canSeeInScope(criteria.scope, s))
      .filter((s) => product === undefined || s.productId === product)
      .filter((s) => team === undefined || s.ownerTeamId === team)
      .filter((s) => criteria.statusCategory === undefined || placeOf(s)?.statusCategory === criteria.statusCategory)
      .filter((s) => assignee === undefined || (assignee === 'UNASSIGNED' ? s.assigneeId === null : s.assigneeId === assignee))
      .filter((s) => criteria.number === undefined || s.number === criteria.number)
      .filter((s) => criteria.priority === undefined || s.priority === criteria.priority)
      .filter((s) => topic === undefined || s.topicId === topic)
      .filter(afterCursor)
      .sort(order)
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map(rowOf));
  }

  /** The customer's pages: the contact and the product decide which tickets are rows at all, and a value that is not an id answers nothing, like the store. */
  pageOfContact(criteria: ContactTicketListCriteria): Promise<readonly CustomerTicketRow[]> {
    const [contact, product] = [canonicalUuid(criteria.contactId), canonicalUuid(criteria.productId)];
    const { after } = criteria;
    if (contact === undefined || product === undefined || (after !== undefined && canonicalUuid(after.id) === undefined)) return Promise.resolve([]);
    const rows = this.tickets
      .snapshots()
      .filter((s) => s.state.type === 'PRODUCT' && s.contactId === contact && s.productId === product)
      .filter((s) => after === undefined || s.createdAt.getTime() < after.createdAt.getTime() || (s.createdAt.getTime() === after.createdAt.getTime() && s.id < after.id))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map(customerRowOf));
  }
}

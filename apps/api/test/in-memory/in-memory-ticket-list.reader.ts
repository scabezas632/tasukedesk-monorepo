import type { ContactTicketListCriteria, CustomerTicketRow, TicketListCriteria, TicketListReader, TicketListRow } from '../../src/ticketing/application/ports/ticket-list.reader.js';
import { canSeeInScope } from '../../src/ticketing/application/ticket-visibility.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import type { TicketSnapshot } from '../../src/ticketing/domain/ticket.js';
import type { InMemoryTicketRepository } from './in-memory-ticket.repository.js';

const rowOf = (snapshot: TicketSnapshot): TicketListRow => {
  if (snapshot.state.type !== 'PRODUCT' || snapshot.productId === null || snapshot.ownerTeamId === null) throw new Error('A list shows product tickets in a workflow only');
  return {
    id: snapshot.id,
    number: snapshot.number,
    productId: snapshot.productId,
    ownerTeamId: snapshot.ownerTeamId,
    assigneeId: snapshot.assigneeId,
    statusId: snapshot.state.statusId,
    statusCategory: snapshot.state.statusCategory,
    priority: snapshot.priority,
    topicId: snapshot.topicId,
    source: snapshot.source,
    contact: { contactId: snapshot.contactId, displayName: snapshot.contact.displayName, companyId: snapshot.contact.companyId },
    createdAt: snapshot.createdAt,
    lastMessageAt: snapshot.lastMessageAt,
    messageCount: snapshot.messageCount,
    subject: snapshot.subject,
    excerpt: snapshot.excerpt,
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
    const [product, team] = [criteria.productId === undefined ? undefined : canonicalUuid(criteria.productId), criteria.ownerTeamId === undefined ? undefined : canonicalUuid(criteria.ownerTeamId)];
    const assignee = criteria.assignee === undefined || criteria.assignee === 'UNASSIGNED' ? criteria.assignee : canonicalUuid(criteria.assignee.agentId);
    if ((criteria.productId !== undefined && product === undefined) || (criteria.ownerTeamId !== undefined && team === undefined) || assignee === undefined && criteria.assignee !== undefined) return Promise.resolve([]);
    const { after } = criteria;
    if (after !== undefined && canonicalUuid(after.id) === undefined) return Promise.resolve([]); // a cursor whose id is not an id answers nothing, like the store
    const rows = this.tickets
      .snapshots()
      .filter((s) => s.state.type === 'PRODUCT' && canSeeInScope(criteria.scope, s))
      .filter((s) => product === undefined || s.productId === product)
      .filter((s) => team === undefined || s.ownerTeamId === team)
      .filter((s) => criteria.statusCategory === undefined || (s.state.type === 'PRODUCT' && s.state.statusCategory === criteria.statusCategory))
      .filter((s) => assignee === undefined || (assignee === 'UNASSIGNED' ? s.assigneeId === null : s.assigneeId === assignee))
      .filter((s) => after === undefined || s.createdAt.getTime() < after.createdAt.getTime() || (s.createdAt.getTime() === after.createdAt.getTime() && s.id < after.id))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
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

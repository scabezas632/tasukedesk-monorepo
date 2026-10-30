import type { CompanyTicketPosition, TicketCompanyTagsState, TicketCompanyTagsStore } from '../../src/ticketing/application/ports/ticket-company-tags.store.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import type { InMemoryTicketRepository } from './in-memory-ticket.repository.js';

/** Same contract as the Mongo store (ADR-0091 §4), over the tickets of the in-memory repository and the read field it keeps beside them. */
export class InMemoryTicketCompanyTagsStore implements TicketCompanyTagsStore {
  /** How many writes each ticket got: the Mongo store's revision, which tests read to tell a write from none. */
  readonly writes = new Map<string, number>();

  constructor(private readonly tickets: InMemoryTicketRepository) {}

  stateOf(ticketId: string): Promise<Option<TicketCompanyTagsState>> {
    const id = canonicalUuid(ticketId);
    const ticket = this.tickets.snapshots().find((snapshot) => snapshot.id === id);
    if (id === undefined || ticket === undefined) return Promise.resolve(None);
    return Promise.resolve(Some({ productId: ticket.productId, companyId: ticket.contact.companyId, companyTagIds: this.tickets.companyTagIdsOf(id) }));
  }

  ticketsOf(productId: string, companyId: string, limit: number, after?: CompanyTicketPosition): Promise<readonly CompanyTicketPosition[]> {
    const [product, company] = [canonicalUuid(productId), canonicalUuid(companyId)];
    if (product === undefined || company === undefined || (after !== undefined && canonicalUuid(after.id) === undefined)) return Promise.resolve([]); // not ids: nothing, like the store
    const newer = (a: CompanyTicketPosition, b: CompanyTicketPosition): number => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
    return Promise.resolve(
      this.tickets
        .snapshots()
        .filter((ticket) => ticket.productId === product && ticket.contact.companyId === company)
        .map((ticket) => ({ id: ticket.id, createdAt: ticket.createdAt }))
        .filter((position) => after === undefined || newer(after, position) < 0) // what comes after the position, newest first
        .sort(newer)
        .slice(0, limit),
    );
  }

  write(ticketIds: readonly string[], where: { readonly productId: string | null; readonly companyId: string | null }, tagIds: readonly string[]): Promise<number> {
    const ids = new Set(ticketIds.map((id) => canonicalUuid(id)));
    let written = 0;
    for (const ticket of this.tickets.snapshots()) {
      if (!ids.has(ticket.id) || ticket.productId !== where.productId || ticket.contact.companyId !== where.companyId) continue;
      this.tickets.setCompanyTagIds(ticket.id, tagIds);
      this.writes.set(ticket.id, (this.writes.get(ticket.id) ?? 0) + 1);
      written += 1;
    }
    return Promise.resolve(written);
  }
}

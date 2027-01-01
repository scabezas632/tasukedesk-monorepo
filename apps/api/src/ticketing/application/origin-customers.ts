import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { ERASED_PERSON } from '../../shared/kernel/erased-person.js';
import { isWithheldFrom } from '../../shared/kernel/frozen-data.js';
import { TicketSource } from '../domain/ticket-vocabulary.js';
import type { OriginTicket, OriginTicketReader } from './ports/origin-ticket.reader.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

/** ADR-0147 §3: the customer an internal request is about. Never their address; `contactId` only for whoever may open their page, else `null`. */
export interface OriginCustomerView {
  readonly displayName: string;
  readonly companyId: string | null;
  readonly contactId: string | null;
}

/** How many tickets a request of a request is followed through before giving up (ADR-0147 §2): it bounds the queries of a page, whatever the data says. */
export const MAX_ORIGIN_STEPS = 10;

/**
 * ADR-0147: who the internal requests of a page are about. The requester an `INTERNAL` ticket keeps is the agent who opened it (ADR-0110 §2), which says nothing to
 * the product that works it, so an agent's views also name the customer of the ticket it came from: the first one up the chain that is not a request itself. Read
 * on every request and never stored, so the ticket's own contact (the author of its messages, its SLA policy, its filters) stays what it is.
 *
 * Whoever reads the request reads the name and the company, as a specialist does (ADR-0055 §6). The id of the contact, which links to their page, is only for an
 * agent with a role in the product of that ticket: the one who may read that page already (ADR-0057 §3).
 */
export class OriginCustomers {
  constructor(
    private readonly origins: OriginTicketReader,
    private readonly access: TicketAccessPolicy,
  ) {}

  /** The customer of each of these tickets, by ticket id; `undefined` for one that is no internal request, or whose customer is not found, was erased (ADR-0191 §4) or has their data frozen (§5). Asks nothing without requests. */
  async viewerFor(actor: ActorRef, tickets: ReadonlyArray<{ readonly id: string; readonly source: TicketSource }>): Promise<(ticketId: string) => OriginCustomerView | undefined> {
    const found = new Map<string, OriginTicket>();
    /** Where each request is up its chain: the ticket whose origin is asked next. */
    let pending = new Map(tickets.filter((ticket) => ticket.source === TicketSource.INTERNAL).map((ticket) => [ticket.id, ticket.id]));
    for (let step = 0; step < MAX_ORIGIN_STEPS && pending.size > 0; step += 1) {
      const origins = await this.origins.originsOf([...new Set(pending.values())]);
      const next = new Map<string, string>();
      for (const [requestId, at] of pending) {
        const origin = origins.get(at);
        if (origin === undefined) continue; // it came from no ticket the store knows: nobody to name
        if (origin.source === TicketSource.INTERNAL) next.set(requestId, origin.ticketId);
        else found.set(requestId, origin);
      }
      pending = next;
    }
    const readable = new Set(this.access.listScopeOf(actor)?.wholeProductIds ?? []);
    return (ticketId) => {
      const origin = found.get(ticketId);
      if (origin === undefined) return undefined;
      const { contactId, displayName, companyId } = origin.contact;
      if (contactId === ERASED_PERSON.id || isWithheldFrom(actor, origin)) return undefined;
      return { displayName, companyId, contactId: origin.productId !== null && readable.has(origin.productId) ? contactId : null };
    };
  }
}

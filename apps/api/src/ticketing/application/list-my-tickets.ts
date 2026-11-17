import { isGroupContact } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidTicketQueryError, TicketListNotAllowedError } from '../domain/ticketing.errors.js';
import { TicketOriginKind } from '../domain/ticket-vocabulary.js';
import { pageOf } from './list-tickets.js';
import { customerStatusCategoryOf } from './customer-status-category.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { CustomerTicketRow, TicketListReader } from './ports/ticket-list.reader.js';
import { encodeTicketCursor } from './ticket-cursor.js';

export interface ListMyTicketsQuery {
  /** A customer: the token their product signed. Nobody else has "my tickets" (the agents have `ListTickets`). */
  readonly actor: ActorRef;
  /** Tickets per page, from 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

/** A customer's page: their own tickets in the product of their token, as the customer reads a ticket, without messages. */
export interface MyTicketPage {
  readonly items: readonly CustomerTicketRow[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

export type ListMyTicketsError = TicketListNotAllowedError | InvalidTicketQueryError;

/**
 * "Mis tickets" (ADR-0035 section 6): a customer lists their own tickets, newest first, a page at a time, with the pages of the agents' list (`pageOf`). Their scope
 * is the contact AND the product of their token, both from the actor and both in the query (a company scope does not widen it, a cursor of one's own cannot); a
 * discarded ticket is in no list (ADR-0024), nor an internal request (ADR-0110 §2, in the query of the reader). Nothing they typed but the size of the page and the cursor reaches the store. A row is what the customer reads of a
 * ticket, without its messages (ADR-0034 section 6): the id, the number, when it was opened and where it came from by the id of the ticket; no status (conflict C14
 * is open), assignee, team, counter or last activity. It has no filters: the filters are the agents', and a status category would reveal what the view hides.
 * An agent, a service and the system have no "my tickets" (golden rule 9: the policy is here, and the route only authenticates). It writes nothing.
 */
export class ListMyTickets {
  constructor(
    private readonly reader: TicketListReader,
    /** The statuses only the escalations move a ticket into, which the customer reads as OPEN (ADR-0053 §7). */
    private readonly statuses: Pick<StatusDirectory, 'escalationStatusIdsOf'>,
  ) {}

  async execute(query: ListMyTicketsQuery): Promise<Result<MyTicketPage, ListMyTicketsError>> {
    const { actor } = query;
    // ADR-0116 §9: «Mis consultas» of a group's widget (the tickets of every member product) is not built yet; until it is, its customer lists none.
    if (actor.type !== 'CONTACT' || isGroupContact(actor)) return Err(new TicketListNotAllowedError());
    const paged = pageOf(query);
    if (paged.isErr()) return paged;
    const { limit, after } = paged.unwrap();
    const rows = await this.reader.pageOfContact({ contactId: actor.contactId, productId: actor.productId, ...(after === undefined ? {} : { after }), limit: limit + 1 });
    const escalationStatusIds = rows.length === 0 ? [] : await this.statuses.escalationStatusIdsOf(actor.productId);
    // The status id is read for the label rule only (ADR-0053 §7): the row the customer reads never carries it. The solved date goes with the SOLVED label only (ADR-0107 §15).
    // ADR-0115 §4: the link of a triage ticket to the ticket of an inactive product it answered is the agents' alone, so the customer reads no origin for it.
    const items: CustomerTicketRow[] = rows.slice(0, limit).map(({ statusId, statusCategory, solvedAt, origin, ...row }) => {
      const category = customerStatusCategoryOf(statusCategory, statusId, escalationStatusIds);
      return { ...row, origin: origin === null || origin.kind === TicketOriginKind.INACTIVE_PRODUCT_REPLY ? null : { kind: origin.kind, ticketId: origin.ticketId }, statusCategory: category, ...(category === StatusCategory.SOLVED && solvedAt !== undefined ? { solvedAt } : {}) };
    });
    const last = items[items.length - 1];
    return Ok({ items, nextCursor: rows.length > limit && last !== undefined ? encodeTicketCursor({ createdAt: last.createdAt, id: last.id }) : null });
  }
}

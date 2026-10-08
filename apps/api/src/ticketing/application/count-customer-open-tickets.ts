import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { CustomerCompanyLinkNotAllowedError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import { loadTicket } from './load-ticket.js';
import type { TicketListReader } from './ports/ticket-list.reader.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface CountCustomerOpenTicketsQuery {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
}

export type CountCustomerOpenTicketsError = TicketNotFoundError | CustomerCompanyLinkNotAllowedError;

/**
 * How many OTHER open tickets the customer of a ticket has in its product (ADR-0041): what the link dialog of the panel shows before it asks the admin whether to update them too. The
 * rule of who asks is the rule of linking (the PRODUCT_ADMIN of the product), and the count only covers tickets the actor may see: the scope is part of the query, not a filter on its rows.
 * A count and nothing else leaves: no id, no number, no word of those tickets. It writes nothing.
 */
export class CountCustomerOpenTickets {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly list: TicketListReader,
    private readonly access: TicketAccessPolicy,
  ) {}

  async execute(query: CountCustomerOpenTicketsQuery): Promise<Result<{ count: number }, CountCustomerOpenTicketsError>> {
    const loaded = await loadTicket(this.tickets, query.ticketId);
    if (loaded.isErr()) return loaded;
    const ticket = loaded.unwrap();
    if (this.access.viewerOf(query.actor, ticket).isNone()) return Err(new TicketNotFoundError());
    const scope = this.access.listScopeOf(query.actor);
    if (!this.access.canLinkCustomerCompany(query.actor, ticket) || scope === undefined) return Err(new CustomerCompanyLinkNotAllowedError());
    return Ok({ count: await this.list.countOpenOfContact({ scope, contactId: ticket.contactId, productId: ticket.productId as string, excludeTicketId: ticket.id }) });
  }
}

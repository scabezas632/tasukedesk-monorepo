import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TicketListNotAllowedError } from '../domain/ticketing.errors.js';
import type { TicketListItem } from './list-tickets.js';
import type { OriginCustomers } from './origin-customers.js';
import type { TicketListReader } from './ports/ticket-list.reader.js';
import { ticketListItemsOf } from './ticket-list-items.js';
import type { TicketListFilters } from './ticket-list-filters.js';
import type { TicketSlaReadout } from './ticket-sla-readout.js';

export interface ListTicketsByIdsQuery {
  readonly actor: ActorRef;
  /** At most a page of them: the caller cuts it. */
  readonly ticketIds: readonly string[];
}

/**
 * ADR-0192 §6: the rows of the tickets another context names (the ones behind a figure of a report), as the list shows them and in the order asked. The scope is the
 * one of `ListTickets` and it is part of the query: naming a ticket shows nothing the agent could not list, and one they may not see is left out.
 */
export class ListTicketsByIds {
  constructor(
    private readonly deps: {
      readonly reader: Pick<TicketListReader, 'rowsByIds'>;
      readonly filters: Pick<TicketListFilters, 'scopeOf'>;
      readonly sla: TicketSlaReadout;
      readonly originCustomers?: OriginCustomers;
    },
  ) {}

  async execute({ actor, ticketIds }: ListTicketsByIdsQuery): Promise<Result<readonly TicketListItem[], TicketListNotAllowedError>> {
    const granted = this.deps.filters.scopeOf(actor);
    if (granted.isErr()) return Err(granted.unwrapErr());
    const rows = await this.deps.reader.rowsByIds({ scope: granted.unwrap().scope }, ticketIds);
    return Ok(await ticketListItemsOf(this.deps, actor, rows));
  }
}

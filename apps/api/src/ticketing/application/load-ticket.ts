import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { StatusDirectory } from './ports/status.directory.js';

/** Any spelling of a valid id finds the ticket; a value that is not an id never reaches the store, which would throw on it. */
export async function loadTicket(tickets: TicketRepository, ticketId: string): Promise<Result<Ticket, TicketNotFoundError>> {
  const id = canonicalUuid(ticketId);
  const found = id === undefined ? undefined : await tickets.findById(id);
  return found?.isSome() === true ? Ok(found.unwrap()) : Err(new TicketNotFoundError());
}

/**
 * Whether what the customer writes on the ticket opens another one that continues it: a CLOSED ticket takes nothing (ADR-0035 §2), and nobody reads what is
 * written on one whose data are frozen (ADR-0191 §5).
 */
export const continuesElsewhere = (ticket: Ticket, category: StatusCategory | undefined): boolean => category === StatusCategory.CLOSED || ticket.frozen;

/**
 * The category of the status a ticket is in (golden rule 5: the rules work on categories, never names), or `undefined` for a
 * ticket that is in a system state and has no status. A product ticket always has one: a status its product does not know is a
 * bug of ours, not an outcome, and it surfaces as one.
 */
export async function categoryOfTicket(statuses: StatusDirectory, ticket: Ticket): Promise<StatusCategory | undefined> {
  const state = ticket.ticketState;
  if (state.type !== 'PRODUCT' || ticket.productId === null) return undefined;
  const category = await statuses.categoryOf(ticket.productId, state.statusId);
  if (category.isNone()) throw new Error(`The ticket ${ticket.id} is in a status its product does not have`);
  return category.unwrap();
}

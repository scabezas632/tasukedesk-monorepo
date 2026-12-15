import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';

/** No chain of follow-ups is this long: a longer one is a loop in the data, which is a fault and never a conversation without an end. */
const MAX_CHAIN = 1000;

/** The last ticket of the chain of follow-ups that starts at `first` (itself when it has none, ADR-0035 §2): each ticket has at most one follow-up, which the store's key guarantees. */
export async function lastOfChain(tickets: Pick<TicketRepository, 'findFollowUpOf'>, first: Ticket): Promise<Ticket> {
  let current = first;
  for (let hops = 0; hops < MAX_CHAIN; hops += 1) {
    const next = await tickets.findFollowUpOf(current.id);
    if (next.isNone()) return current;
    current = next.unwrap();
  }
  throw new Error(`The follow-up chain that starts at the ticket ${first.id} is longer than ${MAX_CHAIN}: it loops`);
}

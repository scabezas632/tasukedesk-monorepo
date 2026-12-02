import { expectOk } from '../support/result.js';
import { Ticket } from '../../src/ticketing/domain/ticket.js';
import type { TicketRepository } from '../../src/ticketing/domain/ticket.repository.js';

/**
 * ADR-0135 §5: how a ticket's first-response clock is left. Nothing in the system starts a ticket this way yet (the product switch comes later), so tests store one:
 * `NONE` has no clock, `SUSPENDED` has it suspended on its own.
 */
export type FirstResponseClockState = 'NONE' | 'SUSPENDED';

/** Takes a stored ticket that has its clocks and leaves its first-response clock as `state` says, as a ticket stored that way would come back; saves it. */
export async function leaveFirstResponseClock(tickets: TicketRepository, ticketId: string, state: FirstResponseClockState): Promise<void> {
  const snapshot = (await tickets.findById(ticketId)).unwrap().toSnapshot();
  if (snapshot.sla === null) throw new Error(`The ticket ${ticketId} has no SLA clocks`);
  const sla = state === 'NONE' ? { ...snapshot.sla, firstResponse: null } : { ...snapshot.sla, firstResponseSuspended: true };
  expectOk(await tickets.save(Ticket.fromSnapshot({ ...snapshot, sla })));
}

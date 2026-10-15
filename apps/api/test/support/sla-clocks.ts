import type { DomainContext } from '../../src/shared/kernel/domain-context.js';
import type { TicketRepository } from '../../src/ticketing/domain/ticket.repository.js';
import type { TicketSlaTerms } from '../../src/ticketing/domain/ticket-sla.js';
import { slaOn } from '../fakes/fake-ticketing-ports.js';
import { expectOk } from './result.js';

/** Gives a stored ticket its SLA clocks (ADR-0058), as if its product's SLA had been on when it entered it, and saves it. */
export async function startClocksOf(tickets: TicketRepository, ticketId: string, ctx: DomainContext, terms: TicketSlaTerms = slaOn()): Promise<void> {
  const ticket = (await tickets.findById(ticketId)).unwrap();
  if (!ticket.startSlaClocks(terms, ctx)) throw new Error(`The ticket ${ticketId} could not get clocks`);
  expectOk(await tickets.save(ticket));
}

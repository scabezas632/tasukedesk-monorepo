import type { ActorRef } from '../../src/shared/kernel/actor-ref.js';
import { Ticket } from '../../src/ticketing/domain/ticket.js';
import type { TicketRepository } from '../../src/ticketing/domain/ticket.repository.js';
import { expectOk } from './result.js';

export const FROZEN_AT = new Date('2027-01-09T12:00:00.000Z');

/** The same agent, who also attends the privacy requests of the organization (ADR-0191 §2). */
export const officer = (actor: ActorRef): ActorRef => {
  if (actor.type !== 'AGENT') throw new Error('Only an agent attends the privacy requests');
  return { ...actor, privacyOfficer: true };
};

/** Freezes the data of a stored ticket, as a test arranges it (ADR-0191 §5). */
export const freezeTicket = async (tickets: TicketRepository, ticketId: string): Promise<void> => {
  const ticket = (await tickets.findById(ticketId)).unwrap();
  expectOk(await tickets.save(Ticket.fromSnapshot({ ...ticket.toSnapshot(), frozenAt: FROZEN_AT })));
};

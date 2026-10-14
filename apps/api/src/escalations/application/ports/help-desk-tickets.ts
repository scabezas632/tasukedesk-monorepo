import type { ActorRef } from '../../../shared/kernel/actor-ref.js';

/**
 * What «Mis derivaciones» asks of ticketing (ADR-0056 §5): the ids of the tickets assigned to the agent that can still have an open escalation (any category
 * but `SOLVED` and `CLOSED`: golden rule 6 keeps a ticket with an open escalation out of them). Ticketing decides what the agent sees.
 */
export interface HelpDeskTickets {
  openAssignedTo(actor: Extract<ActorRef, { type: 'AGENT' }>): Promise<readonly string[]>;
}

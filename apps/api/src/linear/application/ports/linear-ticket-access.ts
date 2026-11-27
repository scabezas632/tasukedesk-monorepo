import type { ActorRef } from '../../../shared/kernel/actor-ref.js';

/**
 * What an agent may do with a ticket, as the ticketing context decides it (golden rule 9: from Tasuke's roles and teams, never a token's claims). `WORKS`: they
 * may work it (its help desk, a product agent, its assignee, a specialist of an escalation it passed through). `READS`: they only read it (a VIEWER of its
 * product, ADR-0121 §5). `NONE`: they may not see it, or it does not exist (the same answer, so nobody learns which tickets exist).
 */
export type LinearTicketAccessLevel = 'WORKS' | 'READS' | 'NONE';

/** ADR-0124 §2: who may see a ticket's Linear issue and ask for one. Implemented over the ticketing context's own read policy. */
export interface LinearTicketAccess {
  accessOf(actor: ActorRef, ticketId: string): Promise<LinearTicketAccessLevel>;
}

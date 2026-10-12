import type { ReceiveEmailCommand, ReceiveEmailOutcome } from '../../../ticketing/application/receive-email.js';

export type { ReceiveEmailCommand, ReceiveEmailOutcome };

/** What ticketing answered: what it did with the e-mail, or the code of why it could not take it (an address no contact can have, a conflict). */
export type TicketIntakeAnswer = { readonly kind: 'RECEIVED'; readonly outcome: ReceiveEmailOutcome } | { readonly kind: 'REFUSED'; readonly code: string };

/**
 * The way into ticketing (ADR-0048 §1: the adapter translates each e-mail into ticketing's commands with an identified actor, golden rule 3). Ticketing owns
 * the threading, the sender rule, the contact and the files; the e-mail context reads, filters and routes.
 */
export interface TicketIntake {
  receive(command: ReceiveEmailCommand): Promise<TicketIntakeAnswer>;
}

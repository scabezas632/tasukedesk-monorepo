import type { Option } from '../../../shared/kernel/result.js';

/**
 * The facts of a ticket that a client outside the panel may be told (ADR-0103 §1, ADR-0077 §3): names instead of ids, and of everything a person wrote only
 * the working subject (ADR-0039), with the exact e-mail of the ticket's contact replaced (ADR-0070 §6). Never the e-mail itself, a message, the excerpt of the
 * first message, the subject the customer opened with, an attachment or its name. A name that cannot be found is `null`.
 */
export interface TicketFacts {
  readonly ticketId: string;
  readonly number: string;
  readonly productName: string | null;
  /** The working subject with the contact's e-mail replaced; `null` without one (never the excerpt in its place). */
  readonly subject: string | null;
  readonly contactName: string;
  readonly companyName: string | null;
  /** The status the ticket is in, or the one it had when it was discarded; `null` in triage. */
  readonly statusName: string | null;
  readonly topicName: string | null;
  readonly assigneeName: string | null;
}

/**
 * Application port: the shared reader of ticket facts, on the ticketing side (ADR-0103 §1, «un lector compartido del lado de ticketing y contactos»), so a
 * client of the read-only tools never reads Slack's `TicketDigests`. It decides nothing: whoever asks has already checked, through the ticket's own use
 * cases, that the actor may read the ticket.
 */
export interface TicketFactsReader {
  /** The id of the ticket with that exact number, `None` when no ticket of the organization has it. */
  idOfNumber(number: string): Promise<Option<string>>;
  factsOf(ticketId: string): Promise<Option<TicketFacts>>;
}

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
 * ADR-0128 §3: the ids whose readable names a count by group needs, in one batch: the products (their prefix and name), the statuses and topics (each with the product
 * whose catalog holds it, since a name repeats between products) and the agents.
 */
export interface GroupLabelKeys {
  readonly productIds?: readonly string[];
  readonly statuses?: readonly { readonly productId: string; readonly statusId: string }[];
  readonly topics?: readonly { readonly productId: string; readonly topicId: string }[];
  readonly agentIds?: readonly string[];
}

/** ADR-0128 §3: the names of a batch, by id. An id with no name here (gone, never of the organization, not an id) is simply absent: its label is `null`. Never an e-mail. */
export interface GroupLabels {
  readonly products: ReadonlyMap<string, { readonly prefix: string; readonly name: string }>;
  readonly statuses: ReadonlyMap<string, string>;
  readonly topics: ReadonlyMap<string, string>;
  /** The display name of each agent, the one fact of an agent a client may read (golden rule 7). */
  readonly agents: ReadonlyMap<string, string>;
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
  /** ADR-0128 §3: the names the groups of a count are labelled with, as the rows show them, read once for every id of the batch. */
  labelsOf(keys: GroupLabelKeys): Promise<GroupLabels>;
}

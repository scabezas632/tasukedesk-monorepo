import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/** What a composer writes on (ADR-0080 §5): a ticket (its reply to the customer or its internal notes) or an escalation (its notes). The caller's text. */
export type CannedResponseTarget = { readonly ticketId: string } | { readonly escalationId: string };

/**
 * The ticket a composer writes on, as a quick reply needs it (ADR-0080 §4-§6): its product, its number and topic, and the contact's first name already cut by the
 * ADR-0053 rule. Never the contact's e-mail, phone or full name (golden rule 7), nor the subject (ADR-0039). For an escalation, its origin ticket.
 */
export interface CannedResponseTargetTicket {
  /** The ticket itself (for an escalation, its origin ticket): where the files of a reply are copied (ADR-0080 §7). */
  readonly ticketId: string;
  readonly productId: string;
  readonly ticketNumber: string;
  readonly topicId: string | null;
  readonly contactFirstName: string;
  /**
   * ADR-0118 §13: the text of the ticket's custom field values by key, for its `{{ticket.fields.<key>}}`: `customer`, of the fields the customer sees (a reply to
   * the customer fills only these, golden rule 1); `internal`, of every field but a CONTEXT one the page reported (the notes). A field without value is absent.
   */
  readonly customFields: { readonly customer: Readonly<Record<string, string>>; readonly internal: Readonly<Record<string, string>> };
}

/** What canned-responses asks of the ticketing context about the target of a composer; ticketing implements it. */
export interface CannedResponseTargetDirectory {
  /**
   * `None` for a ticket or an escalation that does not exist, a value that is not an id, a ticket in triage, and a target the actor does not read (the reading rule
   * of the ticket, or of the escalation for an escalation): a quick reply is never offered on what its caller cannot open.
   */
  ticketOf(actor: ActorRef, target: CannedResponseTarget): Promise<Option<CannedResponseTargetTicket>>;
}

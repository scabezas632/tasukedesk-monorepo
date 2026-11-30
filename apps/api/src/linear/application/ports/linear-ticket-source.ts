import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** The first public message of a ticket as it may leave for Linear (ADR-0124 §2, §4). PERSONAL DATA (what a person wrote): never in a log or a span. */
export interface LinearFirstMessage {
  /** Plain text, cut where the customer's quote or signature starts and to the source's length; the contacts' exact e-mails already replaced. */
  readonly text: string;
  /** The text was longer and was cut. */
  readonly truncated: boolean;
  /** The file names of its attachments, in their order: only names ever leave, never a file (golden rule 7). */
  readonly attachmentNames: readonly string[];
}

/**
 * What an issue in Linear is made of (ADR-0124 §2): the ticket's number and subject, its product's name, the requester's display name (never an e-mail or a
 * phone, golden rule 7) and its first public message. PERSONAL DATA in `subject`, `requesterName` and `firstMessage`.
 */
export interface LinearTicketContent {
  readonly ticketId: string;
  /** `null` while the ticket is in triage: no link, no issue. */
  readonly productId: string | null;
  readonly number: string;
  readonly subject: string | null;
  readonly productName: string;
  readonly requesterName: string;
  /** `null` for a ticket without a public message. */
  readonly firstMessage: LinearFirstMessage | null;
  /**
   * The safety net of ADR-0070 §6 for this ticket: replaces the contacts' exact e-mails in any text (they are held by the source, never handed out). The
   * composer runs every text through it, so a display name that is the address itself never reaches Linear. Contacts hold no phone number (ADR-0104 §4), so
   * Tasuke has none to compose or replace; a phone a person writes is not detected (ADR-0070 §6 refuses generic patterns), and the customer's signature, where
   * it usually is, is cut from the first message.
   */
  readonly redact: (text: string) => string;
}

/**
 * What the Linear context reads of a ticket, on the ticketing, contacts and products side (ADR-0124 §2), in the organization of the work in progress. The
 * Linear context never imports their internals: an adapter implements it over their stores and the shared integration texts (ADR-0104 §4).
 */
export interface LinearTicketSource {
  /** `None` when the ticket does not exist in the organization. */
  contentOf(ticketId: string): Promise<Option<LinearTicketContent>>;
}

/** Who wrote a message, as Linear may show it: the requester, an agent, or anybody else (a rule's note, an imported author), whose messages never leave. */
export type LinearMessageAuthor = 'CUSTOMER' | 'AGENT' | 'OTHER';

/** A message whose author may be named in Linear: the requester's or an agent's. Only these are ever composed as comments. */
export type LinearSyncedMessage = LinearTicketMessage & { readonly author: Exclude<LinearMessageAuthor, 'OTHER'> };

/**
 * A message of a ticket as it may leave for Linear as a comment (ADR-0124 §4). PERSONAL DATA in `authorName`, `text` and `attachmentNames`: never in a log or
 * a span. The facts the use case decides on are read from the stored message when the task runs, never from the event.
 */
export interface LinearTicketMessage {
  readonly ticketId: string;
  readonly messageId: string;
  /** The ticket's product now; `null` while it is in triage. */
  readonly productId: string | null;
  readonly visibility: 'PUBLIC' | 'INTERNAL';
  readonly author: LinearMessageAuthor;
  /** The author's display name (an agent's, the requester's, or the agent who wrote as the requester, ADR-0110 §5); empty when there is none. Never an address. */
  readonly authorName: string;
  /**
   * Golden rule 4: a PUBLIC message of an agent counts once it reached the customer (it was SENT: `ReplyDelivered` fired then, and a later bounce or resend
   * does not undo that, so it is read from `sentAt`, not from the status of now); every other message is delivered as it is written.
   */
  readonly delivered: boolean;
  /** The ticket's first public message: the issue's description carries it, or it is older than the issue (ADR-0124 §2). */
  readonly openedTicket: boolean;
  /** A copy of another ticket's message (a move, ADR-0095) or one imported from another help desk (ADR-0078): never a new message of this ticket. */
  readonly copied: boolean;
  /** Plain text (a panel message without its marks, ADR-0087 §9), cut where the customer's quote or signature starts and to the source's length. */
  readonly text: string;
  readonly truncated: boolean;
  /** The file names of its attachments, in their order: only names ever leave, never a file (golden rule 7). */
  readonly attachmentNames: readonly string[];
  /** When the ticket opened: one opened before its product was linked gets no issue of its own (ADR-0124 §2), and the wait for an issue counts from it. */
  readonly ticketOpenedAt: Date;
  /** The ticket's redaction (ADR-0070 §6), as `LinearTicketContent.redact`: the composer runs every text through it. */
  readonly redact: (text: string) => string;
}

/** The messages the Linear context reads of a ticket, on the ticketing side (ADR-0124 §4), in the organization of the work in progress. */
export interface LinearMessageSource {
  /** `None` when the message does not exist in the organization, or is not of that ticket. */
  messageOf(ticketId: string, messageId: string): Promise<Option<LinearTicketMessage>>;
}

/** The panel's address of a ticket (ADR-0124 §2, the link of the description and of the attachment). `undefined` when the installation has no panel address. */
export interface LinearPanelLinks {
  ticketUrl(tenantId: TenantId, ticketId: string, productId: string): Promise<string | undefined>;
}

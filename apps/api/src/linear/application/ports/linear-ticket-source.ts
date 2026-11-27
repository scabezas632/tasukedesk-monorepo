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

/** The panel's address of a ticket (ADR-0124 §2, the link of the description and of the attachment). `undefined` when the installation has no panel address. */
export interface LinearPanelLinks {
  ticketUrl(tenantId: TenantId, ticketId: string, productId: string): Promise<string | undefined>;
}

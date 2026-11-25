import type { Message } from '../../domain/message.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import type { MessageBodyFormat } from '../../../shared/kernel/message-body.js';

/**
 * Where a customer e-mail is cut before it leaves (step 1 of ADR-0104 §4). `QUOTE_OR_SIGNATURE`: at the first of the quoted history and the detected signature,
 * what an assistant reads. `SIGNATURE`: only at the signature, the quote kept, what the Slack mirror shows since ADR-0073 §2.
 */
export type MessageTextCut = 'QUOTE_OR_SIGNATURE' | 'SIGNATURE';

export interface MessageTextOptions {
  readonly cut: MessageTextCut;
  /** ADR-0087 §9: how an inline image of a MARKDOWN body reads (never the image); the plain-text default when absent. */
  readonly image?: (alt: string) => string;
  /** Step 4: the most characters (code points) the text keeps, counted after the e-mail is replaced. No cut when absent. */
  readonly maxLength?: number;
}

/** A text that may leave for an integration. PERSONAL DATA (what a person wrote): never in a log or a span. */
export interface IntegrationText {
  readonly text: string;
  /** The text was longer than `maxLength` and was cut. */
  readonly truncated: boolean;
}

/** What a message's text is taken from (`messageTextSourceOf`): its body, its format and where the customer's quote and signature start. PERSONAL DATA. */
export interface MessageTextSource {
  readonly body: string;
  readonly bodyFormat: MessageBodyFormat;
  readonly quoteStart: number | null;
  readonly signatureStart: number | null;
}

/** The safety net of ADR-0070 §6 for the tickets it was built for: the contacts' exact e-mails, held here and never handed out. */
export interface TicketTextRedaction {
  /** Step 3 alone, for a text that is already plain (a subject, a name, a note, a step, a file name, a TEXT value). */
  readonly redact: (text: string) => string;
  /** The four steps of ADR-0104 §4, in order, on a message's body. */
  readonly messageText: (message: Message, options: MessageTextOptions) => IntegrationText;
  /** The same steps on the parts of a message a view already read, so a caller holding the panel's view never reads the thread again. */
  readonly sourceText: (source: MessageTextSource, options: MessageTextOptions) => IntegrationText;
}

/**
 * ADR-0104 §4, ADR-0070 §6: the reader every integration (Slack, the MCP) takes a person's text of a ticket from, on the ticketing and contacts side, so that
 * no integration context ever holds the customer's e-mail. Both addresses count for each ticket: the one the ticket kept and the one its contact has now.
 */
export interface TicketTexts {
  /** The redaction for the contacts of these tickets; a ticket or a contact that cannot be found adds no address. */
  redactionOf(ticketIds: readonly string[], mark: string): Promise<TicketTextRedaction>;
  /** The same for tickets the caller already read, without reading them again. */
  redactionOfTickets(tickets: readonly TicketSnapshot[], mark: string): Promise<TicketTextRedaction>;
}

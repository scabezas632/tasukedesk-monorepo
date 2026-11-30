import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { DeliveryStatus } from '../domain/message.js';
import type { MessageVisibility } from '../domain/ticket-vocabulary.js';
import { TicketNotFoundError } from '../domain/ticketing.errors.js';
import { CUSTOMER_EMAIL_MARK } from './customer-address-redaction.js';
import type { Message } from '../domain/message.js';
import type { AgentTicketView, AttachmentView, GetTicketQuery, TicketRead } from './get-ticket.js';
import type { TicketTextRedaction, TicketTexts } from './ports/ticket-texts.reader.js';
import { truncatedTo } from './ticket-text.js';

/** One message of the timeline, as an integration may hand it over (ADR-0104 §5). PERSONAL DATA: the text and the file names, never in a log or a span. */
export interface TicketConversationMessage {
  readonly visibility: MessageVisibility;
  /** The kind of author, in the code's vocabulary: never a name (an imported message's included) nor an id. `INTEGRATION`: an integration's note (ADR-0125). */
  readonly authorType: 'CONTACT' | 'AGENT' | 'AUTOMATION' | 'INTEGRATION' | 'IMPORTED';
  readonly at: Date;
  /** The four protections of ADR-0104 §4, in order: only what the customer wrote, plain text, the customer's e-mail replaced, the cut. */
  readonly text: string;
  readonly truncated: boolean;
  /** The names of its files that still have one, plain, redacted and cut, at most `attachmentNames` of them. */
  readonly attachmentNames: readonly string[];
  /** How many more named files the message has than `attachmentNames` shows. */
  readonly moreAttachments: number;
}

export interface TicketConversationView {
  readonly ticketId: string;
  readonly productId: string;
  readonly number: string;
  /** At most `messages` of the kinds that passed, the most recent ones, oldest first. */
  readonly messages: readonly TicketConversationMessage[];
  /** How many earlier messages of the kinds that passed are left out; never a count of a kind that did not pass. */
  readonly earlierMessages: number;
}

/** The caps of ADR-0104 §4-§5, given by the caller (the MCP's are in `@tasuke/contracts`). */
export interface TicketConversationLimits {
  readonly messages: number;
  readonly textLength: number;
  readonly attachmentNames: number;
  readonly attachmentNameLength: number;
}

export interface GetTicketConversationQuery {
  readonly actor: ActorRef;
  readonly ticketId: string;
  /**
   * ADR-0104 §5, steps 2 and 3: which visibilities the caller may hand over for a ticket of this product (its client's permissions and the product's switches).
   * Asked only once the panel's own read let the actor see the ticket (step 1), so a ticket the actor may not read never reveals what its product turned on.
   */
  readonly visibilitiesFor: (productId: string) => Promise<readonly MessageVisibility[]>;
}

export interface GetTicketConversationDeps {
  /**
   * `GetTicket`: the panel's own read, which decides whether the actor may see the ticket and what each message is, with the stored messages it read, the one
   * source of each text (ADR-0104 §4: where a customer's quote and signature start), so the timeline and its texts come from one read and never drift apart.
   */
  readonly tickets: { readWithThread(query: GetTicketQuery): Promise<Result<TicketRead, TicketNotFoundError>> };
  readonly texts: TicketTexts;
  readonly limits: TicketConversationLimits;
}

type ViewMessage = AgentTicketView['messages'][number];

/** Golden rules 2 and 4: a public message is part of the conversation once the customer could read it, so of the agents' replies only the delivered ones. */
const delivered = (message: ViewMessage): boolean => message.visibility !== 'PUBLIC' || message.reply === null || message.reply.status === DeliveryStatus.SENT;

/** Control and format characters (a NUL, a newline, a bidirectional override) become a space: a file name reads as one plain line, never as structure. */
const plainName = (name: string): string => name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/gu, ' ').trim();

/**
 * ADR-0104 §5, the ticketing side of `get_ticket_conversation`: one timeline of the ticket's public messages and internal notes, read as the agent who asks.
 * The panel's own `GetTicket` decides whether the actor may see the ticket (the same policy as the panel, §3; a specialist reads the notes of a ticket of an
 * escalation of their team, ADR-0055 §6); a refusal answers exactly like a ticket nobody has. Then the caller says which visibilities pass its two keys, and the
 * use case keeps only those: the filtering is here, never in an adapter. When none passes the answer is the same "not found", so a caller never learns which
 * check failed. Of the public messages, the agents' replies only once delivered (golden rule 4). Never escalation dialogue: that is another aggregate. It writes
 * nothing and logs nothing of the text.
 */
export class GetTicketConversation {
  constructor(private readonly deps: GetTicketConversationDeps) {}

  async execute(query: GetTicketConversationQuery): Promise<Result<TicketConversationView, TicketNotFoundError>> {
    if (query.actor.type !== 'AGENT') return Err(new TicketNotFoundError());
    const read = await this.deps.tickets.readWithThread({ actor: query.actor, ticketId: query.ticketId });
    if (read.isErr()) return Err(new TicketNotFoundError());
    const { view, thread } = read.unwrap();
    if (view.viewer !== 'AGENT') return Err(new TicketNotFoundError());
    const visibilities = new Set(await query.visibilitiesFor(view.productId));
    if (visibilities.size === 0) return Err(new TicketNotFoundError());

    const { limits } = this.deps;
    const included = view.messages.filter((message) => visibilities.has(message.visibility) && delivered(message));
    // One read of the thread gives the messages, their texts and the count of the earlier ones, so they never drift apart.
    const shown = included.slice(Math.max(0, included.length - limits.messages));
    const stored = new Map(thread.map((message) => [message.id, message]));
    const redaction = await this.deps.texts.redactionOf([view.id], CUSTOMER_EMAIL_MARK);
    const messages = shown.map((message) => this.messageOf(message, stored.get(message.id), redaction));
    return Ok({ ticketId: view.id, productId: view.productId, number: view.number, messages, earlierMessages: included.length - shown.length });
  }

  /** The text from the stored message alone; one the read did not give back (it never happens: the view is built from it) answers no text at all, fail closed. */
  private messageOf(message: ViewMessage, stored: Message | undefined, redaction: TicketTextRedaction): TicketConversationMessage {
    const { limits } = this.deps;
    const { text, truncated } = stored === undefined ? { text: '', truncated: false } : redaction.messageText(stored, { cut: 'QUOTE_OR_SIGNATURE', maxLength: limits.textLength });
    const names = this.attachmentNamesOf(message.attachments, redaction);
    return {
      visibility: message.visibility,
      authorType: message.author.type,
      at: message.createdAt,
      text,
      truncated,
      attachmentNames: names.slice(0, limits.attachmentNames),
      moreAttachments: Math.max(0, names.length - limits.attachmentNames),
    };
  }

  /** ADR-0104 §4: a file name is text a person wrote (ADR-0049): plain, the e-mail replaced, then cut with an ellipsis within the cap. An expired file has none. */
  private attachmentNamesOf(files: readonly AttachmentView[], redaction: TicketTextRedaction): string[] {
    const max = this.deps.limits.attachmentNameLength;
    return files.flatMap((file) => {
      if (file.filename === null) return [];
      const name = redaction.redact(plainName(file.filename));
      if (name === '') return [];
      const cut = truncatedTo(name, max);
      return [cut.truncated ? `${truncatedTo(name, max - 1).text}…` : cut.text];
    });
  }
}

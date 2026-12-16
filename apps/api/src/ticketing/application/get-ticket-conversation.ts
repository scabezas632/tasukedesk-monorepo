import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { DeliveryStatus } from '../domain/message.js';
import type { MessageVisibility } from '../domain/ticket-vocabulary.js';
import { TicketNotFoundError } from '../domain/ticketing.errors.js';
import { CUSTOMER_EMAIL_MARK } from './customer-address-redaction.js';
import type { Message } from '../domain/message.js';
import { plainFileNameOf } from './integration-custom-fields.js';
import type { AgentTicketView, AttachmentView, GetTicketQuery, TicketRead } from './get-ticket.js';
import type { TicketTextRedaction, TicketTexts } from './ports/ticket-texts.reader.js';
import { truncatedTo } from './ticket-text.js';

/** One message of the timeline, as an integration may hand it over (ADR-0104 §5). PERSONAL DATA: the text and the file names, never in a log or a span. */
export interface TicketConversationMessage {
  readonly visibility: MessageVisibility;
  /** The kind of author, in the code's vocabulary: never a name (an imported message's included) nor an id. `INTEGRATION`: an integration's note (ADR-0126). */
  readonly authorType: 'CONTACT' | 'AGENT' | 'AUTOMATION' | 'INTEGRATION' | 'IMPORTED';
  readonly at: Date;
  /** The four protections of ADR-0104 §4, in order: only what the customer wrote, plain text, the customer's e-mail replaced, the cut. */
  readonly text: string;
  readonly truncated: boolean;
  /** The names of its files that still have one, plain, redacted and cut, at most `attachmentNames` of them. */
  readonly attachmentNames: readonly string[];
  /** How many more named files the message has than `attachmentNames` shows. */
  readonly moreAttachments: number;
  /**
   * ADR-0157 §3: the files that still have a name, with what `get_attachment` needs to ask for each (its id), at most `files` of them, their name protected as
   * `attachmentNames`. Present only when the caller said the attachments pass (`filesFor`); absent otherwise, so the answer is the one of before.
   */
  readonly files?: readonly TicketConversationFile[];
}

/** One file of a message for an assistant: PERSONAL DATA in its name. */
export interface TicketConversationFile {
  readonly id: string;
  readonly name: string;
  /** The media type the file is served as. */
  readonly type: string;
  readonly size: number;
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
  /** ADR-0157 §3: the most files a message lists with their ids. */
  readonly files: number;
}

export interface GetTicketConversationQuery {
  readonly actor: ActorRef;
  readonly ticketId: string;
  /**
   * ADR-0104 §5, steps 2 and 3: which visibilities the caller may hand over for a ticket of this product (its client's permissions and the product's switches).
   * Asked only once the panel's own read let the actor see the ticket (step 1), so a ticket the actor may not read never reveals what its product turned on.
   */
  readonly visibilitiesFor: (productId: string) => Promise<readonly MessageVisibility[]>;
  /**
   * ADR-0157 §3: whether the files of the messages that pass (their ids, types and sizes) go with them for a ticket of this product: the client's permission, the
   * product's switch and the token's scope of `attachments`. Asked at the same moment as `visibilitiesFor`; absent: never.
   */
  readonly filesFor?: (productId: string) => Promise<boolean>;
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
export const isDeliveredMessage = (message: ViewMessage): boolean => message.visibility !== 'PUBLIC' || message.reply === null || message.reply.status === DeliveryStatus.SENT;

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

    const withFiles = query.filesFor !== undefined && (await query.filesFor(view.productId));
    const { limits } = this.deps;
    const included = view.messages.filter((message) => visibilities.has(message.visibility) && isDeliveredMessage(message));
    // One read of the thread gives the messages, their texts and the count of the earlier ones, so they never drift apart.
    const shown = included.slice(Math.max(0, included.length - limits.messages));
    const stored = new Map(thread.map((message) => [message.id, message]));
    const redaction = await this.deps.texts.redactionOf([view.id], CUSTOMER_EMAIL_MARK);
    const messages = shown.map((message) => this.messageOf(message, stored.get(message.id), redaction, withFiles));
    return Ok({ ticketId: view.id, productId: view.productId, number: view.number, messages, earlierMessages: included.length - shown.length });
  }

  /** The text from the stored message alone; one the read did not give back (it never happens: the view is built from it) answers no text at all, fail closed. */
  private messageOf(message: ViewMessage, stored: Message | undefined, redaction: TicketTextRedaction, withFiles: boolean): TicketConversationMessage {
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
      ...(withFiles ? { files: this.filesOf(message.attachments, redaction) } : {}),
    };
  }

  /** ADR-0157 §3: the files that still have a name, up to the cap, in the order of the message. */
  private filesOf(files: readonly AttachmentView[], redaction: TicketTextRedaction): TicketConversationFile[] {
    const listed: TicketConversationFile[] = [];
    for (const file of files) {
      const name = this.nameOf(file, redaction);
      if (name !== undefined) listed.push({ id: file.id, name, type: file.contentType, size: file.size });
    }
    return listed.slice(0, this.deps.limits.files);
  }

  private attachmentNamesOf(files: readonly AttachmentView[], redaction: TicketTextRedaction): string[] {
    return files.flatMap((file) => this.nameOf(file, redaction) ?? []);
  }

  private nameOf(file: AttachmentView, redaction: TicketTextRedaction): string | undefined {
    return protectedFileName(file.filename, redaction, this.deps.limits.attachmentNameLength);
  }
}

/**
 * ADR-0104 §4: a file name is text a person wrote (ADR-0049): plain, the e-mail replaced, then cut with an ellipsis within the cap (`maxLength`, in characters).
 * An expired file (no name) or one whose name is empty once plain has none. Shared with `get_attachment`, so both name a file the same way.
 */
export function protectedFileName(filename: string | null, redaction: TicketTextRedaction, maxLength: number): string | undefined {
  if (filename === null) return undefined;
  const name = redaction.redact(plainFileNameOf(filename));
  if (name === '') return undefined;
  const cut = truncatedTo(name, maxLength);
  return cut.truncated ? `${truncatedTo(name, maxLength - 1).text}…` : cut.text;
}

import type { ProductRepository } from '../../products/domain/product.repository.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { AgentDirectory } from '../../ticketing/application/ports/agent.directory.js';
import type { TicketTexts } from '../../ticketing/application/ports/ticket-texts.reader.js';
import type { AttachmentRepository } from '../../ticketing/domain/attachment.repository.js';
import type { Message } from '../../ticketing/domain/message.js';
import type { MessageRepository } from '../../ticketing/domain/message.repository.js';
import type { TicketRepository } from '../../ticketing/domain/ticket.repository.js';
import { MessageVisibility } from '../../ticketing/domain/ticket-vocabulary.js';
import { LINEAR_COPY } from '../application/linear-copy.js';
import type { LinearFirstMessage, LinearMessageAuthor, LinearMessageSource, LinearTicketContent, LinearTicketMessage, LinearTicketSource } from '../application/ports/linear-ticket-source.js';
import type { TicketSnapshot } from '../../ticketing/domain/ticket.js';

/** What replaces the contacts' exact e-mails in what Tasuke sends to Linear (Spanish, as the issue's own words; Slack says the same). */
const EMAIL_MARK = '[correo del cliente]';
/** The most characters (code points) of a message an issue or a comment carries: the request, not a whole thread of quoted mail. */
const MESSAGE_TEXT_MAX = 4000;

export interface TicketingLinearTicketSourceDeps {
  readonly tickets: Pick<TicketRepository, 'findById'>;
  readonly messages: Pick<MessageRepository, 'findByTicket' | 'findById'>;
  readonly attachments: Pick<AttachmentRepository, 'findByIds'>;
  readonly products: Pick<ProductRepository, 'findById'>;
  /** ADR-0104 §4: the shared integration texts, which hold the contacts' e-mails and replace them. */
  readonly texts: TicketTexts;
  /** The display names of the agents who write messages (never their e-mail). */
  readonly agents: AgentDirectory;
}

/**
 * `LinearTicketSource` over the stores of the ticketing and products contexts, in the organization of the work in progress (ADR-0124 §2), as the Slack and
 * MCP adapters read them. The requester is their display name only (golden rule 7); the first PUBLIC message is cut where the customer's quote or signature
 * starts and to `MESSAGE_TEXT_MAX`, with the contacts' exact e-mails replaced (ADR-0104 §4) by the same redaction the composer applies to every text; its
 * files are named only, an expired one (no name left) not at all. A ticket whose data are frozen has nothing to send (ADR-0191 §5).
 */
export class TicketingLinearTicketSource implements LinearTicketSource, LinearMessageSource {
  constructor(private readonly deps: TicketingLinearTicketSourceDeps) {}

  async contentOf(ticketId: string): Promise<Option<LinearTicketContent>> {
    const found = await this.deps.tickets.findById(ticketId);
    if (found.isNone() || found.unwrap().frozen) return None;
    const ticket = found.unwrap().toSnapshot();
    const redaction = await this.deps.texts.redactionOfTickets([ticket], EMAIL_MARK);
    const product = ticket.productId === null ? undefined : await this.deps.products.findById(ticket.productId);
    const first = await this.firstPublicMessageOf(ticket.id);
    let firstMessage: LinearFirstMessage | null = null;
    if (first !== undefined) {
      const { text, truncated } = redaction.messageText(first, { cut: 'QUOTE_OR_SIGNATURE', maxLength: MESSAGE_TEXT_MAX });
      firstMessage = { text, truncated, attachmentNames: await this.fileNamesOf(first) };
    }
    return Some({
      ticketId: ticket.id,
      productId: ticket.productId,
      number: ticket.number,
      subject: ticket.subject,
      productName: product !== undefined && product.isSome() ? product.unwrap().name : '',
      requesterName: ticket.contact.displayName,
      firstMessage,
      redact: redaction.redact,
    });
  }

  /**
   * ADR-0124 §4: a message of the ticket as a comment may carry it, read now from the stores: its author by display name (golden rule 7), whether a reply
   * reached the customer (golden rule 4: SENT), whether it opened the ticket or is a copy (a move) or an import, and its text cut and redacted as the first
   * message's, a panel message as its plain text with each inline image as a label (ADR-0087 §9).
   */
  async messageOf(ticketId: string, messageId: string): Promise<Option<LinearTicketMessage>> {
    const found = await this.deps.messages.findById(messageId);
    if (found.isNone()) return None;
    const message = found.unwrap();
    const stored = message.toSnapshot();
    if (stored.ticketId !== ticketId) return None;
    const foundTicket = await this.deps.tickets.findById(ticketId);
    if (foundTicket.isNone() || foundTicket.unwrap().frozen) return None;
    const ticket = foundTicket.unwrap().toSnapshot();
    const redaction = await this.deps.texts.redactionOfTickets([ticket], EMAIL_MARK);
    const { text, truncated } = redaction.messageText(message, { cut: 'QUOTE_OR_SIGNATURE', image: LINEAR_COPY.image, maxLength: MESSAGE_TEXT_MAX });
    const first = await this.firstPublicMessageOf(ticketId);
    const author: LinearMessageAuthor = stored.author.type === 'CONTACT' ? 'CUSTOMER' : stored.author.type === 'AGENT' ? 'AGENT' : 'OTHER';
    return Some({
      ticketId,
      messageId: message.id,
      productId: ticket.productId,
      visibility: stored.visibility,
      author,
      authorName: await this.authorNameOf(message, ticket),
      delivered: stored.reply === null || stored.reply.sentAt !== null,
      openedTicket: first?.id === message.id,
      copied: message.copiedFrom !== undefined || message.externalId !== undefined,
      text,
      truncated,
      attachmentNames: await this.fileNamesOf(message),
      ticketOpenedAt: ticket.createdAt,
      redact: redaction.redact,
    });
  }

  /** An agent's name, the requester's as the ticket keeps it (or the agent who wrote as the requester, ADR-0110 §5); empty for anybody else. */
  private async authorNameOf(message: Message, ticket: TicketSnapshot): Promise<string> {
    const { author } = message.toSnapshot();
    const agentId = author.type === 'AGENT' ? author.id : author.type === 'CONTACT' ? message.writtenByAgentId : undefined;
    if (agentId !== undefined) {
      const name = await this.deps.agents.displayNameOf(agentId);
      if (name.isSome()) return name.unwrap();
    }
    return author.type === 'CONTACT' && author.id === ticket.contactId ? ticket.contact.displayName : '';
  }

  private async firstPublicMessageOf(ticketId: string): Promise<Message | undefined> {
    const messages = await this.deps.messages.findByTicket(ticketId, { visibility: MessageVisibility.PUBLIC });
    return [...messages].sort((a, b) => a.toSnapshot().createdAt.getTime() - b.toSnapshot().createdAt.getTime())[0];
  }

  private async fileNamesOf(message: Message): Promise<string[]> {
    const ids = message.attachmentIds;
    if (ids.length === 0) return [];
    const files = new Map((await this.deps.attachments.findByIds(ids)).map((file) => [file.id, file.toSnapshot().filename] as const));
    return ids.map((id) => files.get(id)).filter((name): name is string => typeof name === 'string');
  }
}

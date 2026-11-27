import type { ProductRepository } from '../../products/domain/product.repository.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { TicketTexts } from '../../ticketing/application/ports/ticket-texts.reader.js';
import type { AttachmentRepository } from '../../ticketing/domain/attachment.repository.js';
import type { Message } from '../../ticketing/domain/message.js';
import type { MessageRepository } from '../../ticketing/domain/message.repository.js';
import type { TicketRepository } from '../../ticketing/domain/ticket.repository.js';
import { MessageVisibility } from '../../ticketing/domain/ticket-vocabulary.js';
import type { LinearFirstMessage, LinearTicketContent, LinearTicketSource } from '../application/ports/linear-ticket-source.js';

/** What replaces the contacts' exact e-mails in what Tasuke sends to Linear (Spanish, as the issue's own words; Slack says the same). */
const EMAIL_MARK = '[correo del cliente]';
/** The most characters (code points) of the first message an issue carries: the request, not a whole thread of quoted mail. */
const FIRST_MESSAGE_MAX = 4000;

export interface TicketingLinearTicketSourceDeps {
  readonly tickets: Pick<TicketRepository, 'findById'>;
  readonly messages: Pick<MessageRepository, 'findByTicket'>;
  readonly attachments: Pick<AttachmentRepository, 'findByIds'>;
  readonly products: Pick<ProductRepository, 'findById'>;
  /** ADR-0104 §4: the shared integration texts, which hold the contacts' e-mails and replace them. */
  readonly texts: TicketTexts;
}

/**
 * `LinearTicketSource` over the stores of the ticketing and products contexts, in the organization of the work in progress (ADR-0124 §2), as the Slack and
 * MCP adapters read them. The requester is their display name only (golden rule 7); the first PUBLIC message is cut where the customer's quote or signature
 * starts and to `FIRST_MESSAGE_MAX`, with the contacts' exact e-mails replaced (ADR-0104 §4) by the same redaction the composer applies to every text; its
 * files are named only, an expired one (no name left) not at all.
 */
export class TicketingLinearTicketSource implements LinearTicketSource {
  constructor(private readonly deps: TicketingLinearTicketSourceDeps) {}

  async contentOf(ticketId: string): Promise<Option<LinearTicketContent>> {
    const found = await this.deps.tickets.findById(ticketId);
    if (found.isNone()) return None;
    const ticket = found.unwrap().toSnapshot();
    const redaction = await this.deps.texts.redactionOfTickets([ticket], EMAIL_MARK);
    const product = ticket.productId === null ? undefined : await this.deps.products.findById(ticket.productId);
    const first = await this.firstPublicMessageOf(ticket.id);
    let firstMessage: LinearFirstMessage | null = null;
    if (first !== undefined) {
      const { text, truncated } = redaction.messageText(first, { cut: 'QUOTE_OR_SIGNATURE', maxLength: FIRST_MESSAGE_MAX });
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

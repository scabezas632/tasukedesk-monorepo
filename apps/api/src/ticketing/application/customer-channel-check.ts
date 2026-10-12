import type { EmailConversationRepository } from '../domain/email-conversation.repository.js';
import { TicketSource } from '../domain/ticket-vocabulary.js';
import type { MailboxModeGate } from './ports/mailbox-mode.gate.js';

/** What the check reads of a ticket. */
export interface ChannelTicket {
  readonly id: string;
  readonly source: TicketSource;
  readonly productId: string | null;
}

/**
 * Whether anything may be sent to the customer of a ticket (decision of 2026-10-12, golden rule 1): not for an e-mail ticket of a READ_ONLY («shadow»)
 * mailbox, the one its mail came through or the one of its product. `ReplyToCustomer` and `ResendReply` refuse on it, `DeliverReply` fails a reply that was
 * already waiting, and every other customer-facing send of an e-mail ticket must ask it too: the acknowledgement of ADR-0050 and the notice of ADR-0035 (SP-5)
 * hook here. Internal work (notes, triage) never asks.
 */
export class CustomerChannelCheck {
  constructor(
    private readonly gate: MailboxModeGate,
    private readonly conversations: EmailConversationRepository,
  ) {}

  async isReadOnly(ticket: ChannelTicket): Promise<boolean> {
    if (ticket.source !== TicketSource.EMAIL) return false;
    const conversation = await this.conversations.findByTicket(ticket.id);
    const mailboxIds = conversation.isSome() ? conversation.unwrap().toSnapshot().threads.map((thread) => thread.mailboxId) : [];
    return this.gate.anyReadOnly({ productId: ticket.productId, mailboxIds });
  }
}

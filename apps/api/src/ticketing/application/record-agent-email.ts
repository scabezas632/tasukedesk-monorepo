import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { normalizedAddress } from '../domain/email-conversation.js';
import type { EmailConversationRepository } from '../domain/email-conversation.repository.js';
import { Message } from '../domain/message.js';
import type { EmailDetailsInput } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketSource, TicketStateType } from '../domain/ticket-vocabulary.js';
import { TicketNotModifiableError } from '../domain/ticketing.errors.js';
import type { EmailAlreadyReceivedError, InvalidMessageDataError, InvalidMessageMarkdownError, TicketAlreadyExistsError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { ReceivedFiles } from './add-customer-message.js';
import { categoryOfTicket, continuesElsewhere, loadTicket } from './load-ticket.js';
import type { InternalSenderDirectory } from './ports/internal-sender.directory.js';
import type { StatusDirectory } from './ports/status.directory.js';
import { lastOfChain } from './ticket-chain.js';

export interface RecordAgentEmailCommand {
  /** The active agent whose e-mail it is, as the directory of internal senders knows them: authenticated by the e-mail adapter (SPF or DKIM aligned), never by a token. */
  readonly actor: Extract<ActorRef, { type: 'AGENT' }>;
  /** The ticket the e-mail threads to. */
  readonly ticketId: string;
  readonly body: string;
  /** The facts of the e-mail (`Message-ID`, quote, signature, ...): it makes the message idempotent like any received e-mail. */
  readonly email: EmailDetailsInput;
  /** PERSONAL DATA: the sender as `From` says it. */
  readonly from: { readonly address: string; readonly displayName: string | null };
  /** The other recipients of the e-mail (`To` and `Cc`, without the sender and the organization's mailboxes). PERSONAL DATA. */
  readonly recipients: readonly string[];
  /** The files the e-mail brought, stored already, linked to the message in its unit of work; `joinConversation` says whether its recipients join the ticket's conversation. */
  readonly received: (options: { readonly joinConversation: boolean }) => ReceivedFiles;
  readonly correlationId?: string;
}

/** `REPLY`: stored as a delivered public reply of the agent; `NOTE`: stored as an internal note of the agent. `ticketId` is the ticket that took it (the follow-up of a CLOSED one). */
export interface RecordedAgentEmail {
  readonly kind: 'REPLY' | 'NOTE';
  readonly ticketId: string;
  readonly messageId: string;
}

export type RecordAgentEmailError =
  | TicketNotFoundError
  | TicketNotModifiableError
  | InvalidMessageDataError
  | InvalidMessageMarkdownError
  | TicketAlreadyExistsError // the ticket's save, as `Ticket` repositories answer
  | ConcurrencyError
  | EmailAlreadyReceivedError;

export interface RecordAgentEmailDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly conversations: EmailConversationRepository;
  readonly statuses: StatusDirectory;
  /** Who is an active agent of the organization: an agent in the conversation is not the customer (golden rule 2). */
  readonly internalSenders: InternalSenderDirectory;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

const MAX_SENDER_NAME = 120;

/**
 * ADR-0150: records what an ACTIVE AGENT already did from their own mailbox, in the thread of a ticket (ADR-0048 §4). It records and never sends: nothing here reaches
 * the outbound customer port or schedules a delivery (golden rule 1), which is why it is a path of its own, apart from `ReplyToCustomer` and `AddInternalNote`. Those
 * decide what an agent may ask Tasuke to do from the panel, Slack or the API; with an e-mail the agent has acted already, so the access policy of the panel
 * (`TicketAccessPolicy.workerOf`) does not apply, and an agent of another help desk, a specialist or one of no product is stored as the author all the same.
 * The decision is made here (golden rule 9), by the rules of §1-§4:
 * - The ticket that takes it: the ticket itself; for a CLOSED one, the last of its chain of follow-ups when that one is neither CLOSED nor discarded (ADR-0035 §2);
 *   otherwise `TicketNotModifiableError` and the adapter quarantines the e-mail. A DISCARDED ticket takes nothing.
 * - A PUBLIC reply, stored already `SENT`, when the customer received the e-mail (the ticket's contact, or an address already in the ticket's e-mail conversation,
 *   is among its recipients; an address of an active agent never counts as the customer, so a participant who is an agent does not, golden rule 2) on a ticket of a product that is not an internal request; its recipients join the conversation. It records `ReplyDelivered` and the
 *   effects of a delivered reply follow from that event (golden rule 4), so this does not count the message on the ticket: `Ticket.replyDelivered` does, once.
 * - Otherwise an INTERNAL note, counted on the ticket as any note is, whose recipients do not join the conversation; always the case on a ticket in triage
 *   (ADR-0051) and on an internal request (ADR-0110).
 * A `Message-ID` received before answers `EmailAlreadyReceivedError` and writes nothing.
 */
export class RecordAgentEmail {
  constructor(private readonly deps: RecordAgentEmailDeps) {}

  execute(command: RecordAgentEmailCommand): Promise<Result<RecordedAgentEmail, RecordAgentEmailError>> {
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<RecordedAgentEmail, RecordAgentEmailError>> => {
      const loaded = await loadTicket(this.deps.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const taking = await this.takingTicket(loaded.unwrap());
      if (taking.isErr()) return taking;
      const { ticket, category } = taking.unwrap();
      const reply = await this.isReply(ticket, command.recipients);
      const files = command.received({ joinConversation: reply }); // a reply's recipients join the conversation; a note's never do
      const attachmentIds = [...files.attachmentIds];

      if (reply && ticket.productId !== null) {
        const contact = normalizedAddress(ticket.toSnapshot().contact.email);
        const deliveredCc = [...new Set(command.recipients.map(normalizedAddress))].filter((address) => address !== '' && address !== contact);
        const stored = Message.agentEmailReply({ ticketId: ticket.id, productId: ticket.productId, agentId: command.actor.agentId, body: command.body, email: command.email, attachmentIds, senderName: senderNameOf(command.from), deliveredCc }, ctx);
        if (stored.isErr()) return stored;
        // The ticket is not touched here: `ApplyReplyDeliveredEffects` runs on `ReplyDelivered` and counts the message, sets the first response and moves the status once (ADR-0150 §2).
        const saved = await this.deps.messages.saveReceived(stored.unwrap());
        if (saved.isErr()) return saved;
        await files.link({ messageId: stored.unwrap().id, ticketId: ticket.id });
        return Ok({ kind: 'REPLY', ticketId: ticket.id, messageId: stored.unwrap().id });
      }

      const note = Message.internalNote({ ticketId: ticket.id, productId: ticket.productId, agentId: command.actor.agentId, body: command.body, bodyFormat: 'PLAIN', attachmentIds, email: command.email }, ctx);
      if (note.isErr()) return note;
      const accepted = ticket.acceptMessage(category, ctx); // a note announces itself; the ticket only counts it
      if (accepted.isErr()) return accepted;
      const savedTicket = await this.deps.tickets.save(ticket);
      if (savedTicket.isErr()) return savedTicket;
      const saved = await this.deps.messages.saveReceived(note.unwrap());
      if (saved.isErr()) return saved;
      await files.link({ messageId: note.unwrap().id, ticketId: ticket.id });
      return Ok({ kind: 'NOTE', ticketId: ticket.id, messageId: note.unwrap().id });
    });
  }

  /** ADR-0150 §4: the ticket takes it, or the last of the chain of follow-ups of a CLOSED or frozen one does; a DISCARDED ticket, or a chain without an open end, takes nothing. */
  private async takingTicket(ticket: Ticket): Promise<Result<{ ticket: Ticket; category: StatusCategory | undefined }, TicketNotModifiableError>> {
    if (ticket.ticketState.type === TicketStateType.DISCARDED) return Err(new TicketNotModifiableError('DISCARDED'));
    const category = await categoryOfTicket(this.deps.statuses, ticket);
    if (!continuesElsewhere(ticket, category)) return Ok({ ticket, category });
    const last = await lastOfChain(this.deps.tickets, ticket);
    if (last.ticketState.type === TicketStateType.DISCARDED) return Err(new TicketNotModifiableError('DISCARDED'));
    const lastCategory = await categoryOfTicket(this.deps.statuses, last);
    return continuesElsewhere(last, lastCategory) ? Err(new TicketNotModifiableError(last.frozen ? 'FROZEN' : 'CLOSED')) : Ok({ ticket: last, category: lastCategory });
  }

  /**
   * ADR-0150 §1, §4: a public reply needs a channel with the customer (a product's ticket that is not an internal request) and a customer who received the e-mail: the
   * ticket's contact (the requester, even when they are an agent) or a participant of the conversation who is not an active agent.
   */
  private async isReply(ticket: Ticket, recipients: readonly string[]): Promise<boolean> {
    if (ticket.productId === null || ticket.source === TicketSource.INTERNAL) return false;
    const contact = normalizedAddress(ticket.toSnapshot().contact.email);
    const addresses = recipients.map(normalizedAddress);
    if (addresses.includes(contact)) return true;
    const conversation = await this.deps.conversations.findByTicket(ticket.id);
    if (conversation.isNone()) return false;
    for (const address of addresses) {
      // An agent copied on a customer e-mail takes part in the conversation, but is not the customer: an e-mail only to them never reaches the customer.
      if (conversation.unwrap().hasParticipant(address) && (await this.deps.internalSenders.activeAgentByEmail(address)).isNone()) return true;
    }
    return false;
  }
}

/** The name the reply shows for its sender: the display name of `From`, else the local part of its address. */
function senderNameOf(from: { readonly address: string; readonly displayName: string | null }): string {
  const named = [...(from.displayName ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim()].slice(0, MAX_SENDER_NAME).join('');
  return named !== '' ? named : (from.address.trim().split('@')[0] ?? '');
}

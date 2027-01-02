import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { MailsOfTicket, TicketMailMessage, TicketMails } from '../../application/ports/ticket-mails.js';
import type { EmailConversationDoc } from './email-conversation.schema.js';
import type { MessageDoc } from './message.schema.js';
import type { SystemNoticeDoc } from './mongo-system-notice.log.js';
import type { TicketDoc } from './ticket.schema.js';

export interface TicketMailCollections {
  readonly tickets: TenantScopedCollection<TicketDoc>;
  readonly messages: TenantScopedCollection<MessageDoc>;
  readonly conversations: TenantScopedCollection<EmailConversationDoc>;
  readonly notices: TenantScopedCollection<SystemNoticeDoc>;
}

export class MongoTicketMails implements TicketMails {
  constructor(private readonly stored: TicketMailCollections) {}

  async of(ticketIds: readonly string[]): Promise<readonly MailsOfTicket[]> {
    if (ticketIds.length === 0) return [];
    const ids = { $in: ticketIds.map(toBinary) };
    const [tickets, conversations, messages, notices] = await Promise.all([
      this.stored.tickets.driver.find({ _id: ids }, { projection: { productId: 1 } }),
      this.stored.conversations.driver.find({ _id: ids }, { projection: { threads: 1 } }),
      this.stored.messages.driver.find({ ticketId: ids }, { projection: { ticketId: 1, 'email.messageId': 1, 'reply.status': 1, knownMessageIds: 1, copiedFrom: 1 }, sort: { createdAt: -1, _id: -1 } }),
      this.stored.notices.driver.find({ ticketId: ids }, { projection: { ticketId: 1 } }),
    ]);
    const byMail = await this.copiedFromMail(messages);
    const threads = new Map(conversations.map((one) => [fromBinary(one._id), one.threads.map(({ mailboxId, threadId }) => ({ mailboxId: fromBinary(mailboxId), threadId }))]));
    return tickets.map((ticket) => {
      const ticketId = fromBinary(ticket._id);
      const ofTicket = (doc: { ticketId: Binary }): boolean => fromBinary(doc.ticketId) === ticketId;
      return {
        ticketId,
        productId: ticket.productId === null || ticket.productId === undefined ? null : fromBinary(ticket.productId),
        threads: threads.get(ticketId) ?? [],
        messages: messages.filter(ofTicket).map((doc): TicketMailMessage => {
          const mailId = doc.email?.messageId ?? null;
          const copied = doc.copiedFrom !== undefined && byMail.has(fromBinary(doc.copiedFrom.messageId));
          return { id: fromBinary(doc._id), mailId, reply: doc.reply !== null && doc.reply !== undefined, mailUnknown: mailId === null && ((doc.knownMessageIds?.length ?? 0) > 0 || copied) };
        }),
        noticeIds: notices.filter(ofTicket).map((notice) => fromBinary(notice._id)),
      };
    });
  }

  async threadsOfOtherTickets(mailboxId: string, threadIds: readonly string[], ticketId: string): Promise<readonly string[]> {
    if (threadIds.length === 0) return [];
    const mailbox = toBinary(mailboxId);
    const others = await this.stored.conversations.driver.find(
      { threads: { $elemMatch: { mailboxId: mailbox, threadId: { $in: [...threadIds] } } }, _id: { $ne: toBinary(ticketId) } },
      { projection: { threads: 1 } },
    );
    const found = new Set(others.flatMap(({ threads }) => threads.filter((thread) => fromBinary(thread.mailboxId) === mailboxId).map(({ threadId }) => threadId)));
    return threadIds.filter((threadId) => found.has(threadId));
  }

  async mailsOfOtherTickets(mailIds: readonly string[], ticketId: string): Promise<readonly string[]> {
    if (mailIds.length === 0) return [];
    const ofOthers = { ticketId: { $ne: toBinary(ticketId) } };
    // Two searches, each served by its partial index (`$type` repeats the filter of the first): in one `$or` neither is, as in `findByEmailMessageId`. An imported message is known by
    // the mails it was in the other system, and not by one of its own.
    const received = await this.stored.messages.driver.find({ 'email.messageId': { $in: [...mailIds], $type: 'string' }, ...ofOthers }, { projection: { 'email.messageId': 1 } });
    const imported = await this.stored.messages.driver.find({ knownMessageIds: { $in: [...mailIds] }, ...ofOthers }, { projection: { knownMessageIds: 1 } });
    const theirs = new Set([...received.flatMap(({ email }) => (email === undefined ? [] : [email.messageId])), ...imported.flatMap(({ knownMessageIds = [] }) => knownMessageIds)]);
    return mailIds.filter((mailId) => theirs.has(mailId));
  }

  /** The messages these are copies of that have a `Message-ID`. */
  private async copiedFromMail(messages: readonly MessageDoc[]): Promise<ReadonlySet<string>> {
    const sources = messages.flatMap(({ copiedFrom, email }) => (copiedFrom === undefined || email !== undefined ? [] : [copiedFrom.messageId]));
    if (sources.length === 0) return new Set();
    const found = await this.stored.messages.driver.find({ _id: { $in: sources }, 'email.messageId': { $type: 'string' } }, { projection: { _id: 1 } });
    return new Set(found.map(({ _id }) => fromBinary(_id)));
  }
}

import { MCP_OAUTH_CLIENT_IDS } from '@tasuke/contracts/mcp-client-ids';
import type { McpOAuthClientId } from '@tasuke/contracts/mcp-client-ids';

/** A stored client id that is not a known OAuth client (a retired one) reads as no mark: the agent's view must still validate (ADR-0156 §11). */
const knownClientOf = (stored: string | null | undefined): McpOAuthClientId | undefined => MCP_OAUTH_CLIENT_IDS.find((client) => client === stored);
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { Message } from '../../domain/message.js';
import type { BounceCode, DeliveryStatus, LinkMark, MessageAuthor, RejectedAttachmentReason, ReplyFailureReason, TableMark } from '../../domain/message.js';
import { EmailAlreadyReceivedError } from '../../domain/ticketing.errors.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import { Err } from '../../../shared/kernel/result.js';
import type { MessageRepository } from '../../domain/message.repository.js';
import { quotedMessagesField } from '../../domain/quoted-messages.js';
import { MessageVisibility } from '../../domain/ticket-vocabulary.js';
import type { LinkMarkDoc, MessageDoc, TableMarkDoc } from './message.schema.js';
import type { TicketDoc } from './ticket.schema.js';

/** What an imported author without a name reads as (its name cleared with the personal data): the neutral mark the panel shows for a missing name. */
export const IMPORTED_AUTHOR_WITHOUT_NAME = '—';

/**
 * ADR-0078 §4: an imported author is a name kept with the personal data; every other author is a contact, an agent, a rule (ADR-0085 §3) or an integration
 * (ADR-0126 §3: its connection) by id.
 */
const authorOf = (doc: MessageDoc): MessageAuthor =>
  doc.author.type === 'IMPORTED' || doc.author.id === undefined
    ? { type: 'IMPORTED', displayName: doc.pii.authorName === undefined || doc.pii.authorName === '' ? IMPORTED_AUTHOR_WITHOUT_NAME : doc.pii.authorName }
    : { type: doc.author.type as 'CONTACT' | 'AGENT' | 'AUTOMATION' | 'INTEGRATION', id: fromBinary(doc.author.id) };

/**
 * ADR-0087 §9: the body of a stored message (`MessageDoc.pii`): the markdown of a `MARKDOWN` one, apart from the search form `pii.body` holds; a `PLAIN` one is
 * `pii.body` itself. A `MARKDOWN` message stored before its search form has its markdown in `pii.body` and no `pii.markdown`.
 */
const bodyOf = (doc: MessageDoc): string => (doc.bodyFormat === 'MARKDOWN' && typeof doc.pii.markdown === 'string' ? doc.pii.markdown : doc.pii.body);

/** What `MessageDoc.pii` holds of a body: the search form in `body`, which the text indexes read, and the markdown of a `MARKDOWN` body in `markdown`. */
const bodyFieldsOf = (message: Message): { body: string; markdown?: string } =>
  message.bodyFormat === 'MARKDOWN' ? { body: message.searchText(), markdown: message.toSnapshot().body } : { body: message.toSnapshot().body };

const toAggregate = (doc: MessageDoc): Message =>
  Message.fromSnapshot(
    {
      id: fromBinary(doc._id),
      version: doc.version,
      ticketId: fromBinary(doc.ticketId),
      visibility: doc.visibility as MessageVisibility,
      author: authorOf(doc),
      body: bodyOf(doc),
      bodyFormat: doc.bodyFormat === 'MARKDOWN' ? 'MARKDOWN' : 'PLAIN', // absent before ADR-0087: plain, never migrated
      createdAt: doc.createdAt,
      reply:
        doc.reply === null || doc.reply === undefined
          ? null
          : {
              productId: fromBinary(doc.reply.productId),
              status: doc.reply.status as DeliveryStatus,
              sendAt: doc.reply.sendAt,
              sentAt: doc.reply.sentAt ?? null,
              failureReason: (doc.reply.failureReason ?? null) as ReplyFailureReason | null,
              effectsAppliedAt: doc.reply.effectsAppliedAt ?? null,
              channelWaitSince: doc.reply.channelWaitSince ?? null,
              channelWarnedAt: doc.reply.channelWarnedAt ?? null,
              signature: doc.pii.signature ?? null,
              senderName: doc.pii.senderName ?? '',
              awaitCustomerReply: doc.reply.awaitCustomerReply === true,
              sendNumber: doc.reply.sendNumber ?? 1,
              deliveryDelayedAt: doc.reply.deliveryDelayedAt ?? null,
              bounceCode: (doc.reply.bounceCode ?? null) as BounceCode | null,
              ...replyMarksOf(doc),
              ...(doc.reply.heldBy === null || doc.reply.heldBy === undefined ? {} : { heldBy: { commonReplyId: fromBinary(doc.reply.heldBy.commonReplyId), until: doc.reply.heldBy.until } }),
            },
      attachmentIds: (doc.attachmentIds ?? []).map(fromBinary),
      ...(doc.email === undefined || doc.email === null
        ? {}
        : {
            email: {
              messageId: doc.email.messageId,
              senderAuthenticated: doc.email.senderAuthenticated,
              quoteStart: doc.email.quoteStart ?? null,
              truncated: doc.email.truncated,
              rejectedAttachments: (doc.pii.rejectedAttachments ?? []).map((file) => ({ filename: file.filename, size: file.size, reason: file.reason as RejectedAttachmentReason })),
              signatureStart: doc.email.signatureStart ?? null, // none before ADR-0073
              inlineImages: (doc.email.inlineImages ?? []).map((marker) => ({ start: marker.start, length: marker.length, attachmentId: fromBinary(marker.attachmentId) })),
              ...quotedMessagesField((doc.email.quotedMessages ?? []).map(({ start, length, textStart, depth, author, date }) => ({ start, length, textStart, depth, author: spanOf(author), date: spanOf(date) })), doc.email.forwardsQuoted), // none before ADR-0167
            },
          }),
      ...(typeof doc.externalId === 'string' ? { externalId: doc.externalId } : {}),
      ...(doc.knownMessageIds === undefined || doc.knownMessageIds === null || doc.knownMessageIds.length === 0 ? {} : { knownMessageIds: [...doc.knownMessageIds] }),
      ...(typeof doc.importVersion === 'number' ? { importVersion: doc.importVersion } : {}), // absent before ADR-0106: the first, never migrated
      ...(doc.writtenByAgentId === undefined || doc.writtenByAgentId === null ? {} : { writtenByAgentId: fromBinary(doc.writtenByAgentId) }), // absent before ADR-0110: unsigned
      ...(knownClientOf(doc.viaMcpClient) === undefined ? {} : { viaMcpClient: knownClientOf(doc.viaMcpClient) as McpOAuthClientId }), // absent before ADR-0156: a note by hand
      ...(doc.copiedFrom === undefined || doc.copiedFrom === null ? {} : { copiedFrom: { ticketId: fromBinary(doc.copiedFrom.ticketId), messageId: fromBinary(doc.copiedFrom.messageId) } }), // absent before ADR-0095: written here
      ...linksOf(doc.pii.links ?? []), // absent before ADR-0108: none, never migrated
      ...tablesOf(doc.pii.tables ?? []), // absent before ADR-0137: none, never migrated
    },
    doc.bodyFormat === 'MARKDOWN' && typeof doc.pii.markdown === 'string' ? { searchText: doc.pii.body } : {}, // none before its search form: derived when saved
  );

/**
 * ADR-0141 §3, §5: the copy changes (under `pii`), the conversation mark and the copy a delivered reply left with (under `pii`) of a stored reply, and the request for the
 * missing fields it makes (ADR-0145 §8), as fields of its snapshot; none on a reply stored before them.
 */
const replyMarksOf = (doc: MessageDoc): { copyChange?: { add: string[]; remove: string[] }; includeConversation?: boolean; fieldRequestId?: string; deliveredCc?: string[]; fromAgentEmail?: true; viaMcpClient?: McpOAuthClientId } => {
  const add = doc.pii.copyAdd ?? [];
  const remove = doc.pii.copyRemove ?? [];
  const deliveredCc = doc.pii.deliveredCc ?? undefined;
  return {
    ...(add.length > 0 || remove.length > 0 ? { copyChange: { add: [...add], remove: [...remove] } } : {}),
    ...(doc.reply?.includeConversation === true ? { includeConversation: true } : {}),
    ...(doc.reply?.fieldRequestId === undefined || doc.reply.fieldRequestId === null ? {} : { fieldRequestId: fromBinary(doc.reply.fieldRequestId) }),
    ...(deliveredCc === undefined ? {} : { deliveredCc: [...deliveredCc] }),
    ...(doc.reply?.fromAgentEmail === true ? { fromAgentEmail: true as const } : {}), // ADR-0150: none before it
    ...(knownClientOf(doc.reply?.viaMcpClient) === undefined ? {} : { viaMcpClient: knownClientOf(doc.reply?.viaMcpClient) as McpOAuthClientId }), // ADR-0153: none before it
  };
};

/** ADR-0108: the stored link marks as the field of a snapshot, none when the list is empty. */
const linksOf = (links: readonly LinkMarkDoc[]): { links?: LinkMark[] } =>
  links.length === 0 ? {} : { links: links.map((link) => ({ start: link.start, length: link.length, hiddenStart: link.hiddenStart, hiddenLength: link.hiddenLength, href: link.href })) };

/** ADR-0137: the stored table marks as the field of a snapshot, none when the list is empty. */
const spanOf = (span: { start: number; length: number } | null | undefined): { start: number; length: number } | null => (span === null || span === undefined ? null : { start: span.start, length: span.length });
const tablesOf = (tables: readonly TableMarkDoc[]): { tables?: TableMark[] } => (tables.length === 0 ? {} : { tables: tables.map((table) => ({ start: table.start, length: table.length })) });

export class MongoMessageRepository implements MessageRepository {
  constructor(
    private readonly messages: TenantScopedCollection<MessageDoc>,
    private readonly writer: AggregateWriter,
    /**
     * ADR-0104 §6: the tickets, read for the product a NEW message is stamped with (`MessageDoc.productId`). Without them no message is stamped, which a search
     * restricted to some products reads as unknown (fail closed); the app always passes them.
     */
    private readonly tickets?: TenantScopedCollection<TicketDoc>,
  ) {}

  save(message: Message): Promise<Result<void, ConcurrencyError>> {
    // ADR-0104 §6: only an insert is stamped. A later save is a `$set` without the field, so it keeps what the message has (and what a classification gave it).
    if (message.version !== 0 || this.tickets === undefined) return this.write(message, undefined);
    const tickets = this.tickets;
    return this.writer.atomically(async () => {
      // In the unit of work of the save: a new ticket saved just before its first message is read as that unit of work wrote it.
      const ticket = await tickets.findOne({ _id: toBinary(message.ticketId) }, { projection: { productId: 1 } });
      return this.write(message, ticket?.productId ?? undefined);
    });
  }

  private write(message: Message, productId: MessageDoc['productId']): Promise<Result<void, ConcurrencyError>> {
    const s = message.toSnapshot();
    const document = {
      _id: toBinary(s.id),
      ticketId: toBinary(s.ticketId),
      ...(productId === undefined ? {} : { productId }),
      visibility: s.visibility,
      bodyFormat: s.bodyFormat,
      author: s.author.type === 'IMPORTED' ? { type: s.author.type } : { type: s.author.type, id: toBinary(s.author.id) },
      createdAt: s.createdAt,
      reply:
        s.reply === null
          ? null
          : { productId: toBinary(s.reply.productId), status: s.reply.status, sendAt: s.reply.sendAt, sentAt: s.reply.sentAt, failureReason: s.reply.failureReason, effectsAppliedAt: s.reply.effectsAppliedAt, channelWaitSince: s.reply.channelWaitSince, channelWarnedAt: s.reply.channelWarnedAt, awaitCustomerReply: s.reply.awaitCustomerReply, sendNumber: s.reply.sendNumber, deliveryDelayedAt: s.reply.deliveryDelayedAt, bounceCode: s.reply.bounceCode, heldBy: s.reply.heldBy === undefined ? null : { commonReplyId: toBinary(s.reply.heldBy.commonReplyId), until: s.reply.heldBy.until }, includeConversation: s.reply.includeConversation === true, ...(s.reply.fieldRequestId === undefined ? {} : { fieldRequestId: toBinary(s.reply.fieldRequestId) }), ...(s.reply.fromAgentEmail === true ? { fromAgentEmail: true } : {}), ...(s.reply.viaMcpClient === undefined ? {} : { viaMcpClient: s.reply.viaMcpClient }) },
      // The write is a $set: an undone reply writes its empty list, or the ids it let go would stay; any other message without files has no field, as always.
      ...(s.attachmentIds.length === 0 && s.reply?.status !== 'CANCELLED' ? {} : { attachmentIds: s.attachmentIds.map(toBinary) }),
      ...(s.email === undefined
        ? {}
        : {
            email: {
              messageId: s.email.messageId,
              senderAuthenticated: s.email.senderAuthenticated,
              quoteStart: s.email.quoteStart,
              truncated: s.email.truncated,
              ...(s.email.signatureStart === null ? {} : { signatureStart: s.email.signatureStart }),
              ...(s.email.inlineImages.length === 0 ? {} : { inlineImages: s.email.inlineImages.map((marker) => ({ start: marker.start, length: marker.length, attachmentId: toBinary(marker.attachmentId) })) }),
              ...(s.email.quotedMessages === undefined ? {} : { quotedMessages: s.email.quotedMessages.map(({ author, date, ...offsets }) => ({ ...offsets, ...(author === null ? {} : { author }), ...(date === null ? {} : { date }) })) }),
              ...(s.email.forwardsQuoted === true ? { forwardsQuoted: true } : {}),
            },
          }),
      pii: {
        ...bodyFieldsOf(message),
        ...(s.reply === null ? {} : { signature: s.reply.signature, senderName: s.reply.senderName }),
        ...(s.reply?.copyChange === undefined ? {} : { copyAdd: [...s.reply.copyChange.add], copyRemove: [...s.reply.copyChange.remove] }),
        ...(s.reply?.deliveredCc === undefined ? {} : { deliveredCc: [...s.reply.deliveredCc] }),
        ...(s.email === undefined || s.email.rejectedAttachments.length === 0 ? {} : { rejectedAttachments: s.email.rejectedAttachments.map((file) => ({ ...file })) }),
        ...(s.author.type === 'IMPORTED' ? { authorName: s.author.displayName } : {}),
        ...(s.links === undefined || s.links.length === 0 ? {} : { links: s.links.map((link) => ({ start: link.start, length: link.length, hiddenStart: link.hiddenStart, hiddenLength: link.hiddenLength, href: link.href })) }),
        ...(s.tables === undefined || s.tables.length === 0 ? {} : { tables: s.tables.map((table) => ({ start: table.start, length: table.length })) }),
      },
      ...(s.externalId === undefined ? {} : { externalId: s.externalId }),
      ...(s.knownMessageIds === undefined || s.knownMessageIds.length === 0 ? {} : { knownMessageIds: [...s.knownMessageIds] }),
      ...(s.importVersion === undefined ? {} : { importVersion: s.importVersion }),
      ...(s.writtenByAgentId === undefined ? {} : { writtenByAgentId: toBinary(s.writtenByAgentId) }),
      ...(s.viaMcpClient === undefined ? {} : { viaMcpClient: s.viaMcpClient }),
      ...(s.copiedFrom === undefined ? {} : { copiedFrom: { ticketId: toBinary(s.copiedFrom.ticketId), messageId: toBinary(s.copiedFrom.messageId) } }),
    };
    return this.writer.saveAggregate(this.messages, message, { aggregateType: 'Message', document });
  }

  async saveReceived(message: Message): Promise<Result<void, ConcurrencyError | EmailAlreadyReceivedError>> {
    try {
      return await this.save(message);
    } catch (error) {
      // The store already aborted the transaction: the caller answers the e-mail as a replay, in a new one.
      if (isDuplicateKeyOn(error, 'tenantId', 'email.messageId')) return Err(new EmailAlreadyReceivedError());
      throw error;
    }
  }

  async findByEmailMessageId(messageIds: readonly string[]): Promise<Option<Message>> {
    if (messageIds.length === 0) return None;
    // Two searches, each served by its partial index: the unique `email.messageId` one, whose type the filter repeats, and the `knownMessageIds` one (ADR-0078 §7). Joined
    // in one `$or` neither serves it, and every e-mail received would read all the messages of the organization. One after the other: a transaction takes no two at once.
    const received = await this.messages.find({ 'email.messageId': { $in: [...messageIds], $type: 'string' } });
    const imported = await this.messages.find({ knownMessageIds: { $in: [...messageIds] } });
    const docs = [...received, ...imported];
    for (const messageId of messageIds) {
      const doc = docs.find((candidate) => candidate.email?.messageId === messageId || (candidate.knownMessageIds ?? []).includes(messageId));
      if (doc !== undefined) return Some(toAggregate(doc));
    }
    return None;
  }

  async findById(messageId: string): Promise<Option<Message>> {
    const id = canonicalUuid(messageId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.messages.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async hasPublicAgentMessage(ticketId: string): Promise<boolean> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return false; // BSON UUIDs would throw on it
    // The tenant and the ticket are the prefix of the thread's index, so this reads the messages of one ticket only. An IMPORTED author is an agent of the
    // help desk the ticket came from who matched nobody here (ADR-0078 §4): a public comment of theirs answered the ticket there.
    return (await this.messages.findOne({ ticketId: toBinary(id), visibility: MessageVisibility.PUBLIC, 'author.type': { $in: ['AGENT', 'IMPORTED'] } }, { projection: { _id: 1 } })) !== null;
  }

  async findCustomerVisibleByTicket(ticketId: string): Promise<readonly Message[]> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return []; // BSON UUIDs would throw on it
    // A message that is not a reply has `reply: null`; a reply is visible once SENT. `null` also matches a document stored before replies existed.
    const docs = await this.messages.find({ ticketId: toBinary(id), visibility: MessageVisibility.PUBLIC, 'reply.status': { $in: [null, 'SENT'] } }, { sort: { createdAt: 1, _id: 1 } });
    return docs.map(toAggregate);
  }

  async findByTicket(ticketId: string, options: { readonly visibility?: MessageVisibility } = {}): Promise<readonly Message[]> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return []; // BSON UUIDs would throw on it
    const docs = await this.messages.find({ ticketId: toBinary(id), ...(options.visibility === undefined ? {} : { visibility: options.visibility }) }, { sort: { createdAt: 1, _id: 1 } });
    return docs.map(toAggregate);
  }
}

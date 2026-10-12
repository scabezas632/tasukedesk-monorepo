import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { Message } from '../../domain/message.js';
import type { DeliveryStatus, MessageAuthor, ReplyFailureReason } from '../../domain/message.js';
import type { MessageRepository } from '../../domain/message.repository.js';
import { MessageVisibility } from '../../domain/ticket-vocabulary.js';
import type { MessageDoc } from './message.schema.js';

const toAggregate = (doc: MessageDoc): Message =>
  Message.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    ticketId: fromBinary(doc.ticketId),
    visibility: doc.visibility as MessageVisibility,
    author: { type: doc.author.type as MessageAuthor['type'], id: fromBinary(doc.author.id) },
    body: doc.pii.body,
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
          },
    attachmentIds: (doc.attachmentIds ?? []).map(fromBinary),
  });

export class MongoMessageRepository implements MessageRepository {
  constructor(
    private readonly messages: TenantScopedCollection<MessageDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  save(message: Message): Promise<Result<void, ConcurrencyError>> {
    const s = message.toSnapshot();
    const document = {
      _id: toBinary(s.id),
      ticketId: toBinary(s.ticketId),
      visibility: s.visibility,
      author: { type: s.author.type, id: toBinary(s.author.id) },
      createdAt: s.createdAt,
      reply:
        s.reply === null
          ? null
          : { productId: toBinary(s.reply.productId), status: s.reply.status, sendAt: s.reply.sendAt, sentAt: s.reply.sentAt, failureReason: s.reply.failureReason, effectsAppliedAt: s.reply.effectsAppliedAt, channelWaitSince: s.reply.channelWaitSince, channelWarnedAt: s.reply.channelWarnedAt },
      ...(s.attachmentIds.length === 0 ? {} : { attachmentIds: s.attachmentIds.map(toBinary) }),
      pii: s.reply === null ? { body: s.body } : { body: s.body, signature: s.reply.signature, senderName: s.reply.senderName },
    };
    return this.writer.saveAggregate(this.messages, message, { aggregateType: 'Message', document });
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
    // The tenant and the ticket are the prefix of the thread's index, so this reads the messages of one ticket only.
    return (await this.messages.findOne({ ticketId: toBinary(id), visibility: MessageVisibility.PUBLIC, 'author.type': 'AGENT' }, { projection: { _id: 1 } })) !== null;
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

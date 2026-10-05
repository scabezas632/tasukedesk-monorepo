import type { Model } from 'mongoose';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { Message } from '../../domain/message.js';
import type { MessageAuthor } from '../../domain/message.js';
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
  });

export class MongoMessageRepository implements MessageRepository {
  constructor(
    private readonly model: Model<MessageDoc>,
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
      pii: { body: s.body },
    };
    return this.writer.saveAggregate(this.model, message, { aggregateType: 'Message', document });
  }

  async findById(messageId: string): Promise<Option<Message>> {
    const id = canonicalUuid(messageId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.model.findById(toBinary(id)).lean<MessageDoc>().exec();
    return doc === null ? None : Some(toAggregate(doc));
  }

  async hasPublicAgentMessage(ticketId: string): Promise<boolean> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return false; // BSON UUIDs would throw on it
    // The ticket is the prefix of the thread's index, so this reads the messages of one ticket only.
    return (await this.model.exists({ ticketId: toBinary(id), visibility: MessageVisibility.PUBLIC, 'author.type': 'AGENT' })) !== null;
  }

  async findByTicket(ticketId: string, options: { readonly visibility?: MessageVisibility } = {}): Promise<readonly Message[]> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return []; // BSON UUIDs would throw on it
    const docs = await this.model
      .find({ ticketId: toBinary(id), ...(options.visibility === undefined ? {} : { visibility: options.visibility }) })
      .sort({ createdAt: 1, _id: 1 })
      .lean<MessageDoc[]>()
      .exec();
    return docs.map(toAggregate);
  }
}

import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { EmailConversation } from '../../domain/email-conversation.js';
import type { EmailConversationRepository } from '../../domain/email-conversation.repository.js';
import type { EmailConversationDoc } from './email-conversation.schema.js';

/** `EmailConversationRepository` behind the tenant chokepoint. No events: the conversation is bookkeeping of the channel, and its content is personal data. */
export class MongoEmailConversationRepository implements EmailConversationRepository {
  constructor(private readonly conversations: TenantScopedCollection<EmailConversationDoc>) {}

  async findByTicket(ticketId: string): Promise<Option<EmailConversation>> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return None;
    const doc = await this.conversations.findOne({ _id: toBinary(id) });
    if (doc === null) return None;
    return Some(
      EmailConversation.fromSnapshot({
        id: fromBinary(doc._id),
        version: doc.version,
        senderAuthenticated: doc.senderAuthenticated,
        threads: doc.threads.map((thread) => ({ mailboxId: fromBinary(thread.mailboxId), threadId: thread.threadId })),
        participants: [...doc.pii.participants],
        awaitingFirstReply: [...(doc.pii.awaitingFirstReply ?? [])],
      }),
    );
  }

  async save(conversation: EmailConversation): Promise<Result<void, ConcurrencyError>> {
    const s = conversation.toSnapshot();
    const fields = { senderAuthenticated: s.senderAuthenticated, threads: s.threads.map((thread) => ({ mailboxId: toBinary(thread.mailboxId), threadId: thread.threadId })), pii: { participants: [...s.participants], awaitingFirstReply: [...s.awaitingFirstReply] } };
    const stale = Err(new ConcurrencyError('EmailConversation', s.id));
    if (s.version === 0) {
      try {
        await this.conversations.create([{ _id: toBinary(s.id), version: 1, ...fields }]);
      } catch (error) {
        if (isDuplicateKeyOn(error, '_id')) return stale;
        throw error;
      }
      return Ok(undefined);
    }
    const { matchedCount } = await this.conversations.updateOne({ _id: toBinary(s.id), version: s.version }, { $set: { ...fields, version: s.version + 1 } });
    return matchedCount === 0 ? stale : Ok(undefined);
  }
}

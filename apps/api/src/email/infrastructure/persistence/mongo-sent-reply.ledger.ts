import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { SentRecord, SentReplyLedger } from '../outbound/email-reply.channel.js';

export const EMAIL_SENT_REPLIES_COLLECTION = 'email_sent_replies';

/** A reply the mailbox sent (ADR-0048 §9), by its delivery (the reply's message id): the provider's ids and the `Message-ID` it kept. No content. */
export interface SentReplyDoc {
  _id: Binary;
  tenantId: Binary;
  providerMessageId: string;
  threadId: string;
  messageIdHeader: string | null;
}

export const SentReplySchema = new Schema<SentReplyDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    providerMessageId: { type: String, required: true },
    threadId: { type: String, required: true },
    messageIdHeader: { type: String, default: null },
  },
  { collection: EMAIL_SENT_REPLIES_COLLECTION, versionKey: false, timestamps: false },
);

/** `SentReplyLedger` behind the tenant chokepoint: written once per delivery, the moment the provider answered a send. */
export class MongoSentReplyLedger implements SentReplyLedger {
  constructor(private readonly sends: TenantScopedCollection<SentReplyDoc>) {}

  async find(deliveryId: string): Promise<Option<SentRecord>> {
    const id = canonicalUuid(deliveryId);
    if (id === undefined) return None;
    const doc = await this.sends.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some({ providerMessageId: doc.providerMessageId, threadId: doc.threadId, messageIdHeader: doc.messageIdHeader });
  }

  async record(deliveryId: string, sent: SentRecord): Promise<void> {
    await this.sends.updateOne({ _id: toBinary(deliveryId) }, { $set: { providerMessageId: sent.providerMessageId, threadId: sent.threadId, messageIdHeader: sent.messageIdHeader } }, { upsert: true });
  }
}

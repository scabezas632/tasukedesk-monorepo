import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ReplySend, SentReplyLookup } from '../../application/ports/reply-delivery-reports.js';
import type { SentRecord, SentReplyLedger } from '../outbound/email-reply.channel.js';

export const EMAIL_SENT_REPLIES_COLLECTION = 'email_sent_replies';

/**
 * One send of a reply the mailbox sent (ADR-0048 §9, ADR-0061 §3), by its delivery (the reply's message id) and its send number: the provider's ids and
 * the `Message-ID` it kept. One row per send, so the uncertain retry of a resend never finds an earlier send. No content.
 */
export interface SentReplyDoc {
  tenantId: Binary;
  deliveryId: Binary;
  sendNumber: number;
  providerMessageId: string;
  threadId: string;
  messageIdHeader: string | null;
}

export const SentReplySchema = new Schema<SentReplyDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    deliveryId: { type: Schema.Types.UUID, required: true },
    sendNumber: { type: Number, required: true },
    providerMessageId: { type: String, required: true },
    threadId: { type: String, required: true },
    messageIdHeader: { type: String, default: null },
  },
  { collection: EMAIL_SENT_REPLIES_COLLECTION, versionKey: false, timestamps: false },
);
/** One row per send of a delivery. */
SentReplySchema.index({ tenantId: 1, deliveryId: 1, sendNumber: 1 }, { unique: true });
/** ADR-0061 §2: a bounce whose original `Message-ID` Gmail replaced is correlated by the one Gmail kept. */
SentReplySchema.index({ tenantId: 1, messageIdHeader: 1 });

/** `SentReplyLedger` behind the tenant chokepoint: written once per send, the moment the provider answered it. */
export class MongoSentReplyLedger implements SentReplyLedger, SentReplyLookup {
  constructor(private readonly sends: TenantScopedCollection<SentReplyDoc>) {}

  /** ADR-0061 §2: the send whose `Message-ID` the provider kept (it replaced ours), by the `{ tenantId, messageIdHeader }` index. */
  async sendOf(messageIdHeader: string): Promise<Option<ReplySend>> {
    const doc = await this.sends.findOne({ messageIdHeader });
    return doc === null ? None : Some({ deliveryId: fromBinary(doc.deliveryId), sendNumber: doc.sendNumber });
  }

  async find(deliveryId: string, sendNumber: number): Promise<Option<SentRecord>> {
    const id = canonicalUuid(deliveryId);
    if (id === undefined) return None;
    const doc = await this.sends.findOne({ deliveryId: toBinary(id), sendNumber });
    return doc === null ? None : Some({ providerMessageId: doc.providerMessageId, threadId: doc.threadId, messageIdHeader: doc.messageIdHeader });
  }

  async record(deliveryId: string, sendNumber: number, sent: SentRecord): Promise<void> {
    await this.sends.updateOne(
      { deliveryId: toBinary(deliveryId), sendNumber },
      { $set: { providerMessageId: sent.providerMessageId, threadId: sent.threadId, messageIdHeader: sent.messageIdHeader } },
      { upsert: true },
    );
  }
}

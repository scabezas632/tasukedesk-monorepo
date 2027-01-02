import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ReplySend, SentReplyLookup } from '../../application/ports/reply-delivery-reports.js';
import type { SentFor, SentRecord, SentReplyCopies, SentReplyLedger } from '../outbound/email-reply.channel.js';

export const EMAIL_SENT_REPLIES_COLLECTION = 'email_sent_replies';

/**
 * One send of a reply the mailbox sent (ADR-0048 §9, ADR-0061 §3), by its delivery (the reply's message id) and its send number: the provider's ids and
 * the `Message-ID` it kept. One row per send, so the uncertain retry of a resend never finds an earlier send. No content.
 *
 * A row written before the sends were numbered (a legacy row, of a reply or of a system notice) is keyed by `_id = deliveryId` and has neither `deliveryId`
 * nor `sendNumber`: it is the first send of that delivery. Nothing rewrites those rows; the reads below take them as such.
 */
export interface SentReplyDoc {
  /** The server's ObjectId; the delivery's UUID on a legacy row. */
  _id: unknown;
  tenantId: Binary;
  deliveryId: Binary;
  sendNumber: number;
  providerMessageId: string;
  threadId: string;
  messageIdHeader: string | null;
  /** The mailbox that sent it. Absent on a row written before it was recorded. */
  mailboxId?: Binary;
}

export const SentReplySchema = new Schema<SentReplyDoc>(
  {
    // Not cast, so `find` can look a legacy row up by the delivery's UUID.
    _id: { type: Schema.Types.Mixed },
    tenantId: { type: Schema.Types.UUID, required: true },
    deliveryId: { type: Schema.Types.UUID, required: true },
    sendNumber: { type: Number, required: true },
    providerMessageId: { type: String, required: true },
    threadId: { type: String, required: true },
    messageIdHeader: { type: String, default: null },
    mailboxId: { type: Schema.Types.UUID, required: false, default: undefined },
  },
  { collection: EMAIL_SENT_REPLIES_COLLECTION, versionKey: false, timestamps: false },
);
/**
 * One row per send of a delivery. Partial: legacy rows have no `deliveryId`, and as nulls two of them in one organization would break the build. Named, so a
 * non-partial index of the default name a database may already hold never blocks it (IndexOptionsConflict).
 */
export const SENT_REPLY_SEND_UNIQUE_INDEX = 'tenant_delivery_send_unique';
SentReplySchema.index({ tenantId: 1, deliveryId: 1, sendNumber: 1 }, { unique: true, partialFilterExpression: { deliveryId: { $exists: true } }, name: SENT_REPLY_SEND_UNIQUE_INDEX });
/** ADR-0061 §2: a bounce whose original `Message-ID` Gmail replaced is correlated by the one Gmail kept. */
SentReplySchema.index({ tenantId: 1, messageIdHeader: 1 });

const FIRST_SEND = 1;

/** `SentReplyLedger` behind the tenant chokepoint: written once per send, the moment the provider answered it. */
export class MongoSentReplyLedger implements SentReplyLedger, SentReplyLookup, SentReplyCopies {
  constructor(private readonly sends: TenantScopedCollection<SentReplyDoc>) {}

  /** ADR-0061 §2: the send whose `Message-ID` the provider kept (it replaced ours), by the `{ tenantId, messageIdHeader }` index. */
  async sendOf(messageIdHeader: string): Promise<Option<ReplySend>> {
    const doc = await this.sends.findOne({ messageIdHeader });
    if (doc === null) return None;
    const legacy = doc.deliveryId === undefined; // keyed by `_id = deliveryId`: the first send
    return Some({ deliveryId: fromBinary(legacy ? doc._id as Binary : doc.deliveryId), sendNumber: legacy ? FIRST_SEND : doc.sendNumber });
  }

  async find(deliveryId: string, sendNumber: number): Promise<Option<SentRecord>> {
    const id = canonicalUuid(deliveryId);
    if (id === undefined) return None;
    const doc =
      (await this.sends.findOne({ deliveryId: toBinary(id), sendNumber })) ??
      // An uncertain retry of a first send that began before the sends were numbered finds the legacy row.
      (sendNumber === FIRST_SEND ? await this.sends.findOne({ _id: toBinary(id), deliveryId: { $exists: false } }) : null);
    return doc === null ? None : Some({ providerMessageId: doc.providerMessageId, threadId: doc.threadId, messageIdHeader: doc.messageIdHeader });
  }

  async record(deliveryId: string, sendNumber: number, sent: SentRecord, mailboxId: string): Promise<void> {
    await this.sends.updateOne(
      { deliveryId: toBinary(deliveryId), sendNumber },
      { $set: { providerMessageId: sent.providerMessageId, threadId: sent.threadId, messageIdHeader: sent.messageIdHeader, mailboxId: toBinary(mailboxId) } },
      { upsert: true },
    );
  }

  /** The numbered rows by the unique index of the sends, and the legacy ones by `_id`. */
  async sentFor(deliveryIds: readonly string[]): Promise<readonly SentFor[]> {
    if (deliveryIds.length === 0) return [];
    const ids = { $in: deliveryIds.map(toBinary) };
    const [numbered, legacy] = await Promise.all([this.sends.driver.find({ deliveryId: ids }), this.sends.driver.find({ _id: ids, deliveryId: { $exists: false } })]);
    return [...numbered, ...legacy].map((doc) => ({
      deliveryId: fromBinary(doc.deliveryId ?? (doc._id as Binary)),
      mailboxId: doc.mailboxId === undefined ? null : fromBinary(doc.mailboxId),
      providerMessageId: doc.providerMessageId,
      threadId: doc.threadId,
      messageIdHeader: doc.messageIdHeader,
    }));
  }

  /** By the `{ tenantId, messageIdHeader }` index. */
  async deliveriesOf(messageIdHeaders: readonly string[]): Promise<readonly string[]> {
    if (messageIdHeaders.length === 0) return [];
    const docs = await this.sends.driver.find({ messageIdHeader: { $in: [...messageIdHeaders] } });
    return docs.map((doc) => fromBinary(doc.deliveryId ?? (doc._id as Binary)));
  }

  async forget(deliveryIds: readonly string[]): Promise<void> {
    if (deliveryIds.length === 0) return;
    const ids = { $in: deliveryIds.map(toBinary) };
    await this.sends.deleteMany({ deliveryId: ids });
    await this.sends.deleteMany({ _id: ids, deliveryId: { $exists: false } });
  }
}

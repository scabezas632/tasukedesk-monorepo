import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const MESSAGES_COLLECTION = 'messages';

/**
 * RETENTION (Ley 21.719, Phase 4, ADR-0021): the body is what a person typed and may hold anything about them, so it is the
 * only personal field and lives apart under `pii`, where an anonymizer clears it in one place. Everything else is ids, the
 * visibility and an instant. Nothing personal ever reaches an event, a log line or a span. The anonymizer is not built yet; this
 * layout is what it relies on (see its test).
 */
export interface MessageDoc extends VersionedDoc {
  /** ADR-0030: the tenant the message (and its ticket) belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  ticketId: Binary;
  /** `PUBLIC` or `INTERNAL` (golden rule 2). */
  visibility: string;
  author: { type: string; id: Binary };
  createdAt: Date;
  /** The delivery of a reply to the customer (ADR-0008, ADR-0048 §9): ids, a state and instants. `null` for any other message. */
  reply: ReplyDoc | null;
  /** ADR-0049: the files of the message, in order (ids only; what each one is lives in `attachments`). Absent on a message stored before them. */
  attachmentIds?: Binary[];
  /** `signature` and `senderName` belong to a reply only: they may name the agent, so they live with the body. */
  pii: { body: string; signature?: string | null; senderName?: string };
}

export interface ReplyDoc {
  productId: Binary;
  /** `SCHEDULED`, `SENDING`, `SENT`, `FAILED` or `CANCELLED`: the one field cancel and send race on (a conditional update on the version). */
  status: string;
  sendAt: Date;
  sentAt: Date | null;
  failureReason: string | null;
  /** When the effects of the delivery were applied to the ticket (golden rule 4, once per reply); absent on a reply stored before, which is none. */
  effectsAppliedAt?: Date | null;
  /** Since when the reply waits for its channel, and when that was last warned of (ADR-0048 §9). */
  channelWaitSince?: Date | null;
  channelWarnedAt?: Date | null;
}

const AuthorSchema = new Schema<MessageDoc['author']>(
  {
    type: { type: String, required: true },
    id: { type: Schema.Types.UUID, required: true },
  },
  { _id: false },
);

/** Mongoose's `required` refuses an empty string, and a message with files may have no text (ADR-0049 §7): the body must only be there. */
function bodyMissing(this: { body?: unknown }): boolean {
  return typeof this.body !== 'string';
}

const PiiSchema = new Schema<MessageDoc['pii']>(
  {
    body: { type: String, required: bodyMissing },
    signature: { type: String, required: false },
    senderName: { type: String, required: false },
  },
  { _id: false },
);

const ReplySchema = new Schema<ReplyDoc>(
  {
    productId: { type: Schema.Types.UUID, required: true },
    status: { type: String, required: true },
    sendAt: { type: Date, required: true },
    sentAt: { type: Date, required: false, default: null },
    failureReason: { type: String, required: false, default: null },
    effectsAppliedAt: { type: Date, required: false, default: null },
    channelWaitSince: { type: Date, required: false, default: null },
    channelWarnedAt: { type: Date, required: false, default: null },
  },
  { _id: false },
);

export const MessageSchema = new Schema<MessageDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    visibility: { type: String, required: true },
    author: { type: AuthorSchema, required: true },
    createdAt: { type: Date, required: true },
    reply: { type: ReplySchema, required: false, default: null },
    attachmentIds: { type: [Schema.Types.UUID], required: false, default: undefined },
    pii: { type: PiiSchema, required: true },
  },
  { collection: MESSAGES_COLLECTION, versionKey: false, timestamps: false },
);

// The thread of a ticket, in the order it was written: the index serves the filter and the sort (the id breaks a tie of instants). It starts with the
// tenant, like every index of a tenant-scoped collection (ADR-0030).
MessageSchema.index({ tenantId: 1, ticketId: 1, createdAt: 1, _id: 1 });

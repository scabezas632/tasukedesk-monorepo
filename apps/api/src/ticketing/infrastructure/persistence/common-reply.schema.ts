import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const COMMON_REPLIES_COLLECTION = 'common_replies';

/** What became of one ticket: `status` and, by status, the reply's id or the code of the error that left it out. */
export interface CommonReplyTicketDoc {
  ticketId: Binary;
  attachmentIds: Binary[];
  status: 'PENDING' | 'PREPARED' | 'SKIPPED' | 'CANCELLED' | 'SENT' | 'FAILED' | 'MISSING';
  messageId: Binary | null;
  code: string | null;
}

/**
 * One common reply (ADR-0076 §4). A new collection: nothing existing changes shape. The text the agent wrote is the only personal field and lives apart under
 * `pii`, as a message's body does; everything else is ids, closed words and instants.
 */
export interface CommonReplyDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  ownerTeamId: Binary;
  /** The ticket, the escalation or the bulletin the group is of. The ticket a BULLETIN one is written from is `sourceTicketId`. */
  group: { kind: 'RELATED' | 'ESCALATION' | 'BULLETIN'; id: Binary };
  sourceTicketId: Binary;
  authorId: Binary;
  attachmentIds: Binary[];
  tickets: CommonReplyTicketDoc[];
  status: 'PREPARING' | 'RELEASED' | 'CANCELLED' | 'FAILED';
  sendAt: Date | null;
  requestedAt: Date;
  releasedAt: Date | null;
  cancelledAt: Date | null;
  /** Absent on a record written before FAILED existed, which is null. */
  failedAt?: Date | null;
  /** Touched by the claim and the end of the delivery of its replies once released: a write they and the undo conflict on (ADR-0076 §5), never read. */
  claims?: number;
  /** ADR-0087 §1: `MARKDOWN` (the closed subset) or `PLAIN`; absent on a record stored before the format, which is `PLAIN` and never migrated. */
  bodyFormat?: string;
  /** `body` is the text as the agent wrote it, markdown for a MARKDOWN record (no search reads it). */
  pii: { body: string };
}

const TicketSchema = new Schema<CommonReplyTicketDoc>(
  {
    ticketId: { type: Schema.Types.UUID, required: true },
    attachmentIds: { type: [{ type: Schema.Types.UUID }], default: [] },
    status: { type: String, required: true },
    messageId: { type: Schema.Types.UUID, default: null },
    code: { type: String, default: null },
  },
  { _id: false },
);

export const CommonReplySchema = new Schema<CommonReplyDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    ownerTeamId: { type: Schema.Types.UUID, required: true },
    group: new Schema({ kind: { type: String, required: true }, id: { type: Schema.Types.UUID, required: true } }, { _id: false }),
    sourceTicketId: { type: Schema.Types.UUID, required: true },
    authorId: { type: Schema.Types.UUID, required: true },
    attachmentIds: { type: [{ type: Schema.Types.UUID }], default: [] },
    tickets: { type: [TicketSchema], default: [] },
    status: { type: String, required: true },
    sendAt: { type: Date, default: null },
    requestedAt: { type: Date, required: true },
    releasedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    claims: { type: Number, required: false },
    bodyFormat: { type: String, required: false, default: undefined },
    pii: new Schema({ body: { type: String, default: '' } }, { _id: false }), // empty when files go alone (ADR-0049 §7)
  },
  { collection: COMMON_REPLIES_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
// Read by id only (the record of a send, the task that fans it out, the undo): the tenant-scoped `_id` lookup needs no other index (ADR-0030).

// ADR-0072 §8: what the expiry asks when a file goes: which records hold it, as a source or as a ticket's copy.
CommonReplySchema.index({ tenantId: 1, attachmentIds: 1 });
CommonReplySchema.index({ tenantId: 1, 'tickets.attachmentIds': 1 });
// ADR-0095 §2 (REPLY_PENDING): whether a common reply still preparing holds a ticket. Only the records being prepared, a handful at any time.
CommonReplySchema.index({ tenantId: 1, 'tickets.ticketId': 1 }, { partialFilterExpression: { status: 'PREPARING' } });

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
  pii: { body: string };
}

const AuthorSchema = new Schema<MessageDoc['author']>(
  {
    type: { type: String, required: true },
    id: { type: Schema.Types.UUID, required: true },
  },
  { _id: false },
);

const PiiSchema = new Schema<MessageDoc['pii']>({ body: { type: String, required: true } }, { _id: false });

export const MessageSchema = new Schema<MessageDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    visibility: { type: String, required: true },
    author: { type: AuthorSchema, required: true },
    createdAt: { type: Date, required: true },
    pii: { type: PiiSchema, required: true },
  },
  { collection: MESSAGES_COLLECTION, versionKey: false, timestamps: false },
);

// The thread of a ticket, in the order it was written: the index serves the filter and the sort (the id breaks a tie of instants). It starts with the
// tenant, like every index of a tenant-scoped collection (ADR-0030).
MessageSchema.index({ tenantId: 1, ticketId: 1, createdAt: 1, _id: 1 });

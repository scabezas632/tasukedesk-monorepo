import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const TICKET_STATUS_FACTS_COLLECTION = 'ticket_status_facts';

export interface TicketStatusMarkDoc {
  /** The event's `aggregateVersion`: unique within the array, and the order of the marks. */
  version: number;
  at: Date;
  kind: string;
  /** Null for `TRIAGE` and `DISCARDED`. */
  productId: Binary | null;
  statusId: Binary | null;
  /** Null for `TRIAGE`, `DISCARDED` and a status the products read port could not resolve. */
  statusCategory: string | null;
  /** True only for a `MOVED` discard. */
  final: boolean;
}

export interface TicketStatusOriginDoc {
  kind: 'MOVE';
  ticketId: Binary;
}

/**
 * One ticket of the status projection (ADR-0114 §1): its marks and the two instants the report index reads. Ids, categories, versions and instants only: never a
 * status name, a subject or a customer (golden rule 7).
 */
export interface TicketStatusFactDoc {
  /** The ticket id. */
  _id: Binary;
  tenantId: Binary;
  /** The product of the latest mark that has one. */
  productId: Binary | null;
  /** `ticket-imported` was seen (decisions 1 and 7): no marks, ever. */
  excluded: boolean;
  /** From `ticket-opened` with `originKind` `MOVE`. */
  origin: TicketStatusOriginDoc | null;
  /** ADR-0116 §15: from `ticket-opened`; absent on rows stored before groups (read as null). */
  groupId?: Binary | null;
  aliasId?: Binary | null;
  /** In version order, one per version. */
  marks: TicketStatusMarkDoc[];
  /** The entry of the first product status (null while none), for the index of a period. */
  measuredFrom: Date | null;
  /** The instant the measured time ended: the last mark is `CLOSED` or a discard (null while it runs). */
  measuredUntil: Date | null;
}

const MarkSchema = new Schema<TicketStatusMarkDoc>(
  {
    version: { type: Number, required: true },
    at: { type: Date, required: true },
    kind: { type: String, required: true },
    productId: { type: Buffer, default: null },
    statusId: { type: Buffer, default: null },
    statusCategory: { type: String, default: null },
    final: { type: Boolean, required: true },
  },
  { _id: false, minimize: false },
);

const OriginSchema = new Schema<TicketStatusOriginDoc>(
  {
    kind: { type: String, required: true },
    ticketId: { type: Buffer, required: true },
  },
  { _id: false },
);

export const TicketStatusFactSchema = new Schema<TicketStatusFactDoc>(
  {
    _id: { type: Buffer, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Buffer, default: null },
    excluded: { type: Boolean, required: true, default: false },
    origin: { type: OriginSchema, default: null },
    // No default: a row gets them only from an entry, so the live handler writes the same rows as the ADR-0114 backfill.
    groupId: { type: Buffer },
    aliasId: { type: Buffer },
    marks: { type: [MarkSchema], default: [] },
    measuredFrom: { type: Date, default: null },
    measuredUntil: { type: Date, default: null },
  },
  { collection: TICKET_STATUS_FACTS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);

// The tickets of a product that may have been measured in a period (ADR-0114 §4). An excluded (imported) ticket is never in it.
TicketStatusFactSchema.index({ tenantId: 1, productId: 1, measuredFrom: 1 }, { partialFilterExpression: { excluded: false } });

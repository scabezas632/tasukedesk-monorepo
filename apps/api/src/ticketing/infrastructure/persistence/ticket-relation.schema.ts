import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ActorSummary } from '../../../shared/kernel/actor-ref.js';

export const TICKET_RELATIONS_COLLECTION = 'ticket_relations';

/** One related pair of tickets (ADR-0076 §1). A new collection: nothing existing changes shape. */
export interface TicketRelationDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  /** The ordered pair: `a` is the lower ticket id, `b` the higher one. */
  a: Binary;
  b: Binary;
  relatedBy: { type: ActorSummary['type']; id: string };
  relatedAt: Date;
}

export const TicketRelationSchema = new Schema<TicketRelationDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    a: { type: Schema.Types.UUID, required: true },
    b: { type: Schema.Types.UUID, required: true },
    relatedBy: new Schema({ type: { type: String, required: true }, id: { type: String, required: true } }, { _id: false }),
    relatedAt: { type: Date, required: true },
  },
  { collection: TICKET_RELATIONS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030).
// One relation per pair: the pair is ordered, so A-B and B-A are the same key. The only race-free check of two concurrent relates.
export const TICKET_RELATION_PAIR_INDEX_KEY = { tenantId: 1, a: 1, b: 1 } as const;
TicketRelationSchema.index(TICKET_RELATION_PAIR_INDEX_KEY, { unique: true });
// The relations of a ticket, from either side of the pair (the pair index serves the `a` side).
TicketRelationSchema.index({ tenantId: 1, b: 1 });

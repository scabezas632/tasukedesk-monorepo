import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const TICKET_DEPENDENCIES_COLLECTION = 'ticket_dependencies';

/** One dependency of an origin ticket on a ticket of another product (ADR-0110 §3). A new collection: nothing existing changes shape. */
export interface TicketDependencyDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  originTicketId: Binary;
  originProductId: Binary;
  dependentTicketId: Binary;
  dependentProductId: Binary;
  /** The agent who opened the internal request. */
  openedBy: Binary;
  openedAt: Date;
  /** `null` while the dependent ticket is not resolved. */
  resolvedAt: Date | null;
  /** ADR-0154 §8: how the origin ticket ended and since when; absent in the documents stored before it (read as `null`). */
  originEnded?: { state: 'SOLVED' | 'CLOSED' | 'DISCARDED'; at: Date } | null;
}

export const TicketDependencySchema = new Schema<TicketDependencyDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    originTicketId: { type: Schema.Types.UUID, required: true },
    originProductId: { type: Schema.Types.UUID, required: true },
    dependentTicketId: { type: Schema.Types.UUID, required: true },
    dependentProductId: { type: Schema.Types.UUID, required: true },
    openedBy: { type: Schema.Types.UUID, required: true },
    openedAt: { type: Date, required: true },
    resolvedAt: { type: Date, default: null },
    originEnded: { type: new Schema({ state: { type: String, enum: ['SOLVED', 'CLOSED', 'DISCARDED'], required: true }, at: { type: Date, required: true } }, { _id: false }), default: null },
  },
  { collection: TICKET_DEPENDENCIES_COLLECTION, versionKey: false, timestamps: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030).
// One dependency per dependent ticket: an internal request opens its own ticket, and the lifecycle of that ticket finds its dependency by it.
export const TICKET_DEPENDENCY_DEPENDENT_INDEX_KEY = { tenantId: 1, dependentTicketId: 1 } as const;
TicketDependencySchema.index(TICKET_DEPENDENCY_DEPENDENT_INDEX_KEY, { unique: true });
// The dependencies of an origin ticket (its card, the weak block on resolving it).
TicketDependencySchema.index({ tenantId: 1, originTicketId: 1 });

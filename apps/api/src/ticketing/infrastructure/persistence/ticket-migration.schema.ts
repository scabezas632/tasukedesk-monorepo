import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const TICKET_MIGRATIONS_COLLECTION = 'ticket_migrations';
/** ADR-0142 §5: at most one running pass per product. The key is the product (after the tenant); the partial filter keeps it to the running passes. */
export const TICKET_MIGRATION_RUNNING_INDEX_KEY = { tenantId: 1, productId: 1 } as const;
export const TICKET_MIGRATION_RUNNING_INDEX_NAME = 'ticket_migrations_one_running';
/** The newest pass of a product (keyset on `_id`, UUIDv7 is the order of creation): what the panel reads after a pass finished. */
export const TICKET_MIGRATION_PRODUCT_INDEX_KEY = { tenantId: 1, productId: 1, _id: -1 } as const;
export const TICKET_MIGRATION_PRODUCT_INDEX_NAME = 'ticket_migrations_product';

/**
 * One pass of the tickets of a product to the current version of its workflow (ADR-0142 §5). A new collection: nothing existing changes shape. Ids, closed words,
 * counts and instants only; never a ticket's text.
 */
export interface TicketMigrationDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  toVersion: number;
  statusMapping: Array<{ fromStatusId: Binary; toStatusId: Binary }>;
  requestedBy: Binary;
  state: 'RUNNING' | 'COMPLETED' | 'SUPERSEDED';
  /** True while RUNNING: the field the one-running-pass index filters on (as the Zendesk import runs do). */
  active: boolean;
  ticketTotal: number;
  passed: number;
  statusChanged: number;
  refusedTotal: number;
  refused: Array<{ ticketId: Binary; reason: string }>;
  cursor: { workflowVersion: number; ticketId: Binary } | null;
  requestedAt: Date;
  finishedAt: Date | null;
}

export const TicketMigrationSchema = new Schema<TicketMigrationDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    toVersion: { type: Number, required: true },
    statusMapping: [new Schema({ fromStatusId: { type: Schema.Types.UUID, required: true }, toStatusId: { type: Schema.Types.UUID, required: true } }, { _id: false })],
    requestedBy: { type: Schema.Types.UUID, required: true },
    state: { type: String, required: true },
    active: { type: Boolean, required: true },
    ticketTotal: { type: Number, required: true },
    passed: { type: Number, required: true },
    statusChanged: { type: Number, required: true },
    refusedTotal: { type: Number, required: true },
    refused: [new Schema({ ticketId: { type: Schema.Types.UUID, required: true }, reason: { type: String, required: true } }, { _id: false })],
    cursor: { type: new Schema({ workflowVersion: { type: Number, required: true }, ticketId: { type: Schema.Types.UUID, required: true } }, { _id: false }), default: null },
    requestedAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
  },
  { collection: TICKET_MIGRATIONS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
TicketMigrationSchema.index(TICKET_MIGRATION_RUNNING_INDEX_KEY, { unique: true, partialFilterExpression: { active: true }, name: TICKET_MIGRATION_RUNNING_INDEX_NAME });
TicketMigrationSchema.index(TICKET_MIGRATION_PRODUCT_INDEX_KEY, { name: TICKET_MIGRATION_PRODUCT_INDEX_NAME });

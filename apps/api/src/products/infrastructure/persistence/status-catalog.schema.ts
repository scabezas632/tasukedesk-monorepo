import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { STATUS_CATEGORIES } from '../../../shared/kernel/status-category.js';
import { SyncRole } from '../../domain/status-catalog.js';

export const STATUS_CATALOGS_COLLECTION = 'status_catalogs';

export interface StatusDoc {
  id: Binary;
  name: string;
  category: string;
  archived: boolean;
  syncRole: string | null;
}

/**
 * One document per product: `_id` is the product id, so a second catalog for a product cannot exist and no other index is needed. A product id is
 * unique in the installation, and every read also filters by the tenant (ADR-0030): the `_id` index serves it.
 */
export interface StatusCatalogDoc extends VersionedDoc {
  /** ADR-0030: the tenant the document belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  statuses: StatusDoc[];
  defaultNewStatusId: Binary;
}

const StatusSchema = new Schema<StatusDoc>(
  {
    id: { type: Schema.Types.UUID, required: true },
    name: { type: String, required: true },
    category: { type: String, required: true, enum: [...STATUS_CATEGORIES] },
    archived: { type: Boolean, required: true },
    syncRole: { type: String, required: false, default: null, enum: [...Object.values(SyncRole), null] },
  },
  { _id: false },
);

export const StatusCatalogSchema = new Schema<StatusCatalogDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    statuses: { type: [StatusSchema], required: true },
    defaultNewStatusId: { type: Schema.Types.UUID, required: true },
  },
  { collection: STATUS_CATALOGS_COLLECTION, versionKey: false, timestamps: false },
);

import { Schema } from 'mongoose';
import { DIRECTORY_COLLECTIONS } from '../../../shared/infrastructure/directory/directory.schema.js';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';

/** In the directory database (ADR-0030 §3): one name, shared with the directory's check that a tenant exists. */
export const TENANTS_COLLECTION = DIRECTORY_COLLECTIONS.tenants;

/** Where the tenant's data lives (ADR-0030 §2): `database` only for a database of its own. The data-location registry reads it too (`TenantModels`). */
export interface TenantLocationDoc {
  kind: 'SHARED' | 'DATABASE';
  database?: string;
}

/** One document per organization (ADR-0030). Not data of a tenant: the collection is never scoped to one. */
export interface TenantDoc extends VersionedDoc {
  slug: string;
  name: string;
  status: string;
  location: TenantLocationDoc;
}

const TenantLocationSchema = new Schema<TenantLocationDoc>({ kind: { type: String, required: true }, database: { type: String, required: false } }, { _id: false });

export const TenantSchema = new Schema<TenantDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    slug: { type: String, required: true },
    name: { type: String, required: true },
    status: { type: String, required: true },
    location: { type: TenantLocationSchema, required: true },
  },
  { collection: TENANTS_COLLECTION, versionKey: false, timestamps: false },
);

// The slug is the subdomain of the organization's panel (ADR-0030 §7): the unique index, not a read before the write, keeps it unshared.
TenantSchema.index({ slug: 1 }, { unique: true });

import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';

export const TENANTS_COLLECTION = 'tenants';

export interface TenantLocationDoc {
  kind: 'SHARED';
}

/** One document per organization (ADR-0030). Not data of a tenant: the collection is never scoped to one. */
export interface TenantDoc extends VersionedDoc {
  slug: string;
  name: string;
  status: string;
  location: TenantLocationDoc;
}

const TenantLocationSchema = new Schema<TenantLocationDoc>({ kind: { type: String, required: true } }, { _id: false });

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

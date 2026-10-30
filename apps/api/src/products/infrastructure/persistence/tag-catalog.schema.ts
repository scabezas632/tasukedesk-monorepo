import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const TAG_CATALOGS_COLLECTION = 'tag_catalogs';

export interface TagDoc {
  id: Binary;
  name: string;
  color: string | null;
  archived: boolean;
}

/**
 * One document per product (ADR-0091 §1): `_id` is the product id, so a second catalog for a product cannot exist. The unique name spans every tag and is
 * the aggregate's, checked and saved under one version: no unique index on names.
 */
export interface TagCatalogDoc extends VersionedDoc {
  /** ADR-0030: the tenant the document belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  tags: TagDoc[];
}

const TagSchema = new Schema<TagDoc>(
  {
    id: { type: Schema.Types.UUID, required: true },
    name: { type: String, required: true },
    color: { type: String, required: false, default: null },
    archived: { type: Boolean, required: true },
  },
  { _id: false },
);

export const TagCatalogSchema = new Schema<TagCatalogDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    tags: { type: [TagSchema], required: true },
  },
  { collection: TAG_CATALOGS_COLLECTION, versionKey: false, timestamps: false },
);

// A tag is renamed, recolored, archived and restored by its own id (`/v1/tags/:tagId/...`): this finds the catalog that holds it.
// Every index of a tenant-scoped collection starts with the tenant (ADR-0030).
export const TAG_ID_INDEX_KEY = { tenantId: 1, 'tags.id': 1 } as const;
TagCatalogSchema.index(TAG_ID_INDEX_KEY);

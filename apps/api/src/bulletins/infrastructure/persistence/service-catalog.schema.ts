import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const SERVICE_CATALOGS_COLLECTION = 'service_catalogs';

export interface VisibilityDoc {
  kind: 'ALL' | 'SOME';
  widgets: { kind: 'PRODUCT' | 'PRODUCT_GROUP'; id: Binary }[];
}

/**
 * One document per organization (ADR-0173 §3): `_id` is the tenant id, so a second catalog for an organization cannot exist and no other index is needed. The rules
 * across entries are the aggregate's, checked and saved together under one version.
 */
export interface ServiceCatalogDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection; the same value as `_id`. */
  tenantId: Binary;
  /** Counts the writes that named its components, for nothing but to collide with a change of the catalog (`findToName`). Absent: none yet. */
  namings?: number;
  /** `archived` is absent in what was stored before the first bulletin (ADR-0173 §3): not archived. */
  groups: { id: Binary; name: string; visibility: VisibilityDoc; archived?: boolean }[];
  components: { id: Binary; name: string; description: string | null; groupId: Binary | null; visibility: VisibilityDoc | null; archived?: boolean }[];
}

const WidgetSchema = new Schema({ kind: { type: String, required: true, enum: ['PRODUCT', 'PRODUCT_GROUP'] }, id: { type: Schema.Types.UUID, required: true } }, { _id: false });
const VisibilitySchema = new Schema({ kind: { type: String, required: true, enum: ['ALL', 'SOME'] }, widgets: { type: [WidgetSchema], required: true } }, { _id: false });

export const ServiceCatalogSchema = new Schema<ServiceCatalogDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    namings: { type: Number, required: false },
    groups: { type: [new Schema({ id: { type: Schema.Types.UUID, required: true }, name: { type: String, required: true }, visibility: { type: VisibilitySchema, required: true }, archived: { type: Boolean, required: false } }, { _id: false })], required: true },
    components: {
      type: [
        new Schema(
          {
            id: { type: Schema.Types.UUID, required: true },
            name: { type: String, required: true },
            description: { type: String, required: false, default: null },
            groupId: { type: Schema.Types.UUID, required: false, default: null },
            visibility: { type: VisibilitySchema, required: false, default: null },
            archived: { type: Boolean, required: false },
          },
          { _id: false },
        ),
      ],
      required: true,
    },
  },
  { collection: SERVICE_CATALOGS_COLLECTION, versionKey: false, timestamps: false },
);

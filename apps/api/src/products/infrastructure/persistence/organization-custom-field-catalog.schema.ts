import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { CUSTOM_FIELD_FILLS, CUSTOM_FIELD_SOURCES, CUSTOM_FIELD_TRUSTS, CUSTOM_FIELD_TYPES } from '../../domain/custom-field-catalog.js';
import type { CustomFieldOptionDoc } from './custom-field-catalog.schema.js';

export const ORGANIZATION_CUSTOM_FIELD_CATALOGS_COLLECTION = 'organization_custom_field_catalogs';

export interface OrganizationCustomFieldDoc {
  id: Binary;
  key: string;
  label: string;
  help: string | null;
  type: string;
  fill: string;
  source: string;
  trust: string | null;
  options: CustomFieldOptionDoc[];
  archived: boolean;
}

/**
 * One document per organization (ADR-0120 §1): `_id` is the tenant id, so a second catalog for an organization cannot exist and no other index is needed (the
 * collection is created by the migration `2026-11-23-001`). The rules across fields are the aggregate's, checked and saved together under one version.
 */
export interface OrganizationCustomFieldCatalogDoc extends VersionedDoc {
  /** ADR-0030: the tenant the document belongs to, stamped by the TenantScopedCollection; the same value as `_id`. */
  tenantId: Binary;
  fields: OrganizationCustomFieldDoc[];
}

const OptionSchema = new Schema<CustomFieldOptionDoc>({ value: { type: String, required: true }, label: { type: String, required: true } }, { _id: false });

const FieldSchema = new Schema<OrganizationCustomFieldDoc>(
  {
    id: { type: Schema.Types.UUID, required: true },
    key: { type: String, required: true },
    label: { type: String, required: true },
    help: { type: String, required: false, default: null },
    type: { type: String, required: true, enum: [...CUSTOM_FIELD_TYPES] },
    fill: { type: String, required: true, enum: [...CUSTOM_FIELD_FILLS] },
    source: { type: String, required: true, enum: [...CUSTOM_FIELD_SOURCES] },
    trust: { type: String, required: false, default: null, enum: [...CUSTOM_FIELD_TRUSTS, null] },
    options: { type: [OptionSchema], required: true },
    archived: { type: Boolean, required: true },
  },
  { _id: false },
);

export const OrganizationCustomFieldCatalogSchema = new Schema<OrganizationCustomFieldCatalogDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    fields: { type: [FieldSchema], required: true },
  },
  { collection: ORGANIZATION_CUSTOM_FIELD_CATALOGS_COLLECTION, versionKey: false, timestamps: false },
);

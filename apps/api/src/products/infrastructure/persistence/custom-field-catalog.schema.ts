import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { CUSTOM_FIELD_FILLS, CUSTOM_FIELD_RULES, CUSTOM_FIELD_SOURCES, CUSTOM_FIELD_TRUSTS, CUSTOM_FIELD_TYPES } from '../../domain/custom-field-catalog.js';

export const CUSTOM_FIELD_CATALOGS_COLLECTION = 'custom_field_catalogs';

export interface CustomFieldOptionDoc {
  value: string;
  label: string;
}

export interface CustomFieldConditionDoc {
  fieldId: Binary;
  values: string[];
  raiseTo: string;
}

export interface CustomFieldDoc {
  id: Binary;
  key: string;
  label: string;
  help: string | null;
  type: string;
  fill: string;
  /** ADR-0118 phase 3; absent on a field stored before it, which reads as `STATIC`. */
  source?: string;
  /** ADR-0118 phase 3, only for a CONTEXT field; absent on a field stored before it, which reads as none. */
  trust?: string | null;
  options: CustomFieldOptionDoc[];
  defaultRule: string;
  visibleToCustomer: boolean;
  sharedWithIntegrations: boolean;
  archived: boolean;
  condition: CustomFieldConditionDoc | null;
}

/**
 * One document per product (ADR-0118 §2, §14): `_id` is the product id, so a second catalog for a product cannot exist and no other index is needed (the collection is
 * created with the first field a product adds: no migration). The rules across fields are the aggregate's, checked and saved together under one version.
 */
export interface CustomFieldCatalogDoc extends VersionedDoc {
  /** ADR-0030: the tenant the document belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  fields: CustomFieldDoc[];
}

const OptionSchema = new Schema<CustomFieldOptionDoc>({ value: { type: String, required: true }, label: { type: String, required: true } }, { _id: false });

const ConditionSchema = new Schema<CustomFieldConditionDoc>(
  {
    fieldId: { type: Schema.Types.UUID, required: true },
    values: { type: [String], required: true },
    raiseTo: { type: String, required: true, enum: ['OPTIONAL', 'REQUIRED'] },
  },
  { _id: false },
);

const FieldSchema = new Schema<CustomFieldDoc>(
  {
    id: { type: Schema.Types.UUID, required: true },
    key: { type: String, required: true },
    label: { type: String, required: true },
    help: { type: String, required: false, default: null },
    type: { type: String, required: true, enum: [...CUSTOM_FIELD_TYPES] },
    fill: { type: String, required: true, enum: [...CUSTOM_FIELD_FILLS] },
    // Not required: a field stored before phase 3 has neither (no migration); the mapper reads them as STATIC and no trust.
    source: { type: String, required: false, enum: [...CUSTOM_FIELD_SOURCES] },
    trust: { type: String, required: false, default: null, enum: [...CUSTOM_FIELD_TRUSTS, null] },
    options: { type: [OptionSchema], required: true },
    defaultRule: { type: String, required: true, enum: [...CUSTOM_FIELD_RULES] },
    visibleToCustomer: { type: Boolean, required: true },
    sharedWithIntegrations: { type: Boolean, required: true },
    archived: { type: Boolean, required: true },
    condition: { type: ConditionSchema, required: false, default: null },
  },
  { _id: false },
);

export const CustomFieldCatalogSchema = new Schema<CustomFieldCatalogDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    fields: { type: [FieldSchema], required: true },
  },
  { collection: CUSTOM_FIELD_CATALOGS_COLLECTION, versionKey: false, timestamps: false },
);

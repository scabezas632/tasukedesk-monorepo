import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { FILE_CATEGORIES } from '../../../shared/kernel/file-category.js';
import { CUSTOM_FIELD_FILLS, CUSTOM_FIELD_RULES, CUSTOM_FIELD_SCOPES, CUSTOM_FIELD_SOURCES, CUSTOM_FIELD_TRUSTS, CUSTOM_FIELD_TYPES, CustomFieldScope } from '../../domain/custom-field-catalog.js';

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
  /** ADR-0120 §2: `ORGANIZATION` on a field adopted from the organization; absent on a field of the product (every field stored before it), which reads as `PRODUCT`. */
  scope?: string;
  key: string;
  /** Absent on an adopted field: its label, help and options are the organization's (ADR-0120 §3). */
  label?: string;
  help?: string | null;
  type: string;
  fill: string;
  /** ADR-0118 phase 3; absent on a field stored before it, which reads as `STATIC`. */
  source?: string;
  /** ADR-0118 phase 3, only for a CONTEXT field; absent on a field stored before it, which reads as none. */
  trust?: string | null;
  options?: CustomFieldOptionDoc[];
  /** ADR-0143 §2, a FILE field of the product only (an adopted one reads them from the organization): absent on every other field (no migration). */
  maxFiles?: number;
  accepts?: string[];
  defaultRule: string;
  visibleToCustomer: boolean;
  sharedWithIntegrations: boolean;
  archived: boolean;
  condition: CustomFieldConditionDoc | null;
  /** ADR-0120 §5 «Unificar», a field of the product only: the organization field it is being unified into (while the task runs) or was unified into. */
  unifyingInto?: Binary;
  mergedInto?: Binary;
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

/** An adopted field (ADR-0120 §2) has no label, help or options of its own; every other field has all three. */
function ownsDefinition(this: CustomFieldDoc): boolean {
  return this.scope !== CustomFieldScope.ORGANIZATION;
}

const FieldSchema = new Schema<CustomFieldDoc>(
  {
    id: { type: Schema.Types.UUID, required: true },
    // Not required and no default: a field of the product is stored without it, as every field stored before ADR-0120 (no migration).
    scope: { type: String, required: false, enum: [...CUSTOM_FIELD_SCOPES] },
    key: { type: String, required: true },
    label: { type: String, required: ownsDefinition },
    help: { type: String, required: false },
    type: { type: String, required: true, enum: [...CUSTOM_FIELD_TYPES] },
    fill: { type: String, required: true, enum: [...CUSTOM_FIELD_FILLS] },
    // Not required: a field stored before phase 3 has neither (no migration); the mapper reads them as STATIC and no trust.
    source: { type: String, required: false, enum: [...CUSTOM_FIELD_SOURCES] },
    trust: { type: String, required: false, default: null, enum: [...CUSTOM_FIELD_TRUSTS, null] },
    options: { type: [OptionSchema], required: ownsDefinition, default: undefined },
    maxFiles: { type: Number, required: false, min: 1, max: 10 },
    accepts: { type: [{ type: String, enum: [...FILE_CATEGORIES] }], required: false, default: undefined },
    defaultRule: { type: String, required: true, enum: [...CUSTOM_FIELD_RULES] },
    visibleToCustomer: { type: Boolean, required: true },
    sharedWithIntegrations: { type: Boolean, required: true },
    archived: { type: Boolean, required: true },
    condition: { type: ConditionSchema, required: false, default: null },
    // Absent on every field that was never unified (no migration).
    unifyingInto: { type: Schema.Types.UUID, required: false },
    mergedInto: { type: Schema.Types.UUID, required: false },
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

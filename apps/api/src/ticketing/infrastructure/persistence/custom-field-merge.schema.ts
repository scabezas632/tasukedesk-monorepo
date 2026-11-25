import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const CUSTOM_FIELD_MERGES_COLLECTION = 'custom_field_merges';

/**
 * ADR-0120 §5 «Unificar»: a product's field that was unified into an organization field, as the ticket store maps it. Its id is the product field's id (`_id`, unique
 * across tenants like every id), so the ticket repository finds the merges of a ticket's values by id alone. Ids and the key only, never a value or a label.
 * Created with the forward migration `2026-11-24-001-custom-field-unifications`; only the `_id` index.
 */
export interface CustomFieldMergeDoc {
  _id: Binary;
  tenantId: Binary;
  /** The organization field the product's field went into, and its key. */
  toFieldId: Binary;
  key: string;
}

export const CustomFieldMergeSchema = new Schema<CustomFieldMergeDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    toFieldId: { type: Schema.Types.UUID, required: true },
    key: { type: String, required: true },
  },
  { collection: CUSTOM_FIELD_MERGES_COLLECTION, versionKey: false, timestamps: false },
);

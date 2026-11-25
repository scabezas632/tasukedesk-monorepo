import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { CUSTOM_FIELD_UNIFICATION_FAILURES, CustomFieldUnificationStatus, CustomFieldUnificationStep } from '../../domain/custom-field-unification.js';

export const CUSTOM_FIELD_UNIFICATIONS_COLLECTION = 'custom_field_unifications';

/** ADR-0120 §5 «Unificar»: one document per unification asked; ids and counts only, never a value or a label. */
export interface CustomFieldUnificationDoc extends VersionedDoc {
  tenantId: Binary;
  productId: Binary;
  localFieldId: Binary;
  organizationFieldId: Binary;
  key: string;
  status: string;
  step: string;
  ticketsAtStart: number;
  rewritten: { tickets: number; topicRules: number; conditions: number; automationRules: number };
  startedAt: Date;
  completedAt: Date | null;
  /** Absent on a unification stored before failures existed: read as `null`. */
  failureReason?: string | null;
  failedAt?: Date | null;
}

// Every count is a whole number, 0 or more, as the aggregate checks it: the schema refuses a fraction too.
const count = { type: Number, required: true, min: 0, validate: { validator: Number.isInteger, message: 'A count is a whole number' } };

export const CustomFieldUnificationSchema = new Schema<CustomFieldUnificationDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    localFieldId: { type: Schema.Types.UUID, required: true },
    organizationFieldId: { type: Schema.Types.UUID, required: true },
    key: { type: String, required: true },
    status: { type: String, required: true, enum: Object.values(CustomFieldUnificationStatus) },
    step: { type: String, required: true, enum: Object.values(CustomFieldUnificationStep) },
    ticketsAtStart: count,
    rewritten: { tickets: count, topicRules: count, conditions: count, automationRules: count },
    startedAt: { type: Date, required: true },
    completedAt: { type: Date, default: null },
    failureReason: { type: String, default: null, enum: [...CUSTOM_FIELD_UNIFICATION_FAILURES, null] },
    failedAt: { type: Date, default: null },
  },
  { collection: CUSTOM_FIELD_UNIFICATIONS_COLLECTION, versionKey: false, timestamps: false },
);

// The unifications into an organization field, newest first (UUIDv7 ids are in creation order): its page and the read-only guard of the field.
// Built on every location by the forward migration `2026-11-24-001-custom-field-unifications` too, with the same key and name.
export const CUSTOM_FIELD_UNIFICATIONS_BY_TARGET_INDEX = { tenantId: 1, organizationFieldId: 1, _id: -1 } as const;
// The unification running for a product's field (the task's resume and a repeated request): at most ONE per field, a partial unique index over the running ones, so
// two requests that both found none cannot both start one (the loser's save is a conflict, and its retry answers the winner). A completed one leaves the index.
export const CUSTOM_FIELD_UNIFICATIONS_RUNNING_BY_FIELD_INDEX = { tenantId: 1, localFieldId: 1 } as const;
export const CUSTOM_FIELD_UNIFICATIONS_RUNNING_BY_FIELD_OPTIONS = { name: 'custom_field_unifications_running_by_field', unique: true, partialFilterExpression: { status: CustomFieldUnificationStatus.RUNNING } } as const;
CustomFieldUnificationSchema.index(CUSTOM_FIELD_UNIFICATIONS_BY_TARGET_INDEX, { name: 'custom_field_unifications_by_target' });
CustomFieldUnificationSchema.index(CUSTOM_FIELD_UNIFICATIONS_RUNNING_BY_FIELD_INDEX, { ...CUSTOM_FIELD_UNIFICATIONS_RUNNING_BY_FIELD_OPTIONS, partialFilterExpression: { ...CUSTOM_FIELD_UNIFICATIONS_RUNNING_BY_FIELD_OPTIONS.partialFilterExpression } });

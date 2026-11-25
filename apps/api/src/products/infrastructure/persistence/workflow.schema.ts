import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { WORKING_PRODUCT_ROLES } from '../../../shared/kernel/actor-ref.js';
import { TransitionValidator } from '../../domain/workflow.js';

export const WORKFLOWS_COLLECTION = 'workflows';

export interface TransitionDoc {
  fromStatusId: Binary;
  toStatusId: Binary;
  conditions: { minimumRole: string | null; assigneeOnly: boolean; teamIds: Binary[] };
  validators: string[];
}

/** One document per published version (insert-only: a stored version is never rewritten). */
export interface WorkflowDoc extends VersionedDoc {
  /** ADR-0030: the tenant the document belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  number: number;
  transitions: TransitionDoc[];
  publishedAt: Date;
}

const TransitionSchema = new Schema<TransitionDoc>(
  {
    fromStatusId: { type: Schema.Types.UUID, required: true },
    toStatusId: { type: Schema.Types.UUID, required: true },
    conditions: {
      type: new Schema(
        {
          minimumRole: { type: String, required: false, default: null, enum: [...WORKING_PRODUCT_ROLES, null] },
          assigneeOnly: { type: Boolean, required: true },
          teamIds: { type: [{ type: Schema.Types.UUID }], default: [] },
        },
        { _id: false },
      ),
      required: true,
    },
    validators: { type: [{ type: String, enum: Object.values(TransitionValidator) }], default: [] },
  },
  { _id: false },
);

export const WorkflowSchema = new Schema<WorkflowDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    number: { type: Number, required: true },
    transitions: { type: [TransitionSchema], required: true },
    publishedAt: { type: Date, required: true },
  },
  { collection: WORKFLOWS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030).
// A version number is published once per product (ADR-0002: tickets keep the version they were created with). The unique
// index, not a read before the write, is what makes two concurrent "publish version N+1" impossible; it also serves
// "the current version" (the highest number) as a backwards scan.
export const WORKFLOW_VERSION_INDEX_KEY = { tenantId: 1, productId: 1, number: 1 } as const;
WorkflowSchema.index(WORKFLOW_VERSION_INDEX_KEY, { unique: true });

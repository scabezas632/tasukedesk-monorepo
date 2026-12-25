import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { LearningPathStatus } from '../../domain/learning-path.js';

export const LEARNING_PATHS_COLLECTION = 'learning_paths';

/** One path of a product (ADR-0170 §5). Its title and its description are never in a log, an event or the audit trail. */
export interface LearningPathDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  status: LearningPathStatus;
  title: string;
  description: string;
  /** In the order they are read. */
  articleIds: Binary[];
  /** Whether finishing it gives a certificate. */
  certificate: boolean;
  createdAt: Date;
  createdBy: Binary | null;
  updatedAt: Date;
  updatedBy: Binary | null;
}

const uuid = { type: Schema.Types.UUID, required: true } as const;
const agent = { type: Schema.Types.UUID, default: null } as const;

export const LearningPathSchema = new Schema<LearningPathDoc>(
  {
    _id: uuid,
    version: { type: Number, required: true },
    tenantId: uuid,
    productId: uuid,
    status: { type: String, enum: Object.values(LearningPathStatus), required: true },
    title: { type: String, required: true },
    description: { type: String, default: '' }, // a draft may be left half written
    articleIds: { type: [{ type: Schema.Types.UUID }], default: [] },
    certificate: { type: Boolean, required: true },
    createdAt: { type: Date, required: true },
    createdBy: agent,
    updatedAt: { type: Date, required: true },
    updatedBy: agent,
  },
  { collection: LEARNING_PATHS_COLLECTION, versionKey: false, timestamps: false },
);
LearningPathSchema.index({ tenantId: 1, productId: 1, updatedAt: -1, _id: -1 }); // the list of a product, the last changed first; its count; and the published ones among its hundred at most

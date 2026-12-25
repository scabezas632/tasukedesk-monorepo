import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const LEARNING_PROGRESS_COLLECTION = 'learning_progress';

/** What one person completed in the academy of one product (ADR-0170 §5): ids and days. It stays until somebody asks to erase it (§10), so nothing here expires. */
export interface LearningProgressDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  contactId: Binary;
  productId: Binary;
  /** Each article once, with the publication they completed last. */
  articles: Array<{ articleId: Binary; number: number; completedAt: Date }>;
  /** Each path once, from the day they finished it. */
  paths: Array<{ pathId: Binary; completedAt: Date }>;
}

const uuid = { type: Schema.Types.UUID, required: true } as const;
const completedAt = { type: Date, required: true } as const;

export const LearningProgressSchema = new Schema<LearningProgressDoc>(
  {
    _id: uuid,
    tenantId: uuid,
    contactId: uuid,
    productId: uuid,
    articles: { type: [new Schema({ articleId: uuid, number: { type: Number, required: true }, completedAt }, { _id: false })], default: [] },
    paths: { type: [new Schema({ pathId: uuid, completedAt }, { _id: false })], default: [] },
  },
  { collection: LEARNING_PROGRESS_COLLECTION, versionKey: false, timestamps: false },
);
// Unique: there is one document to change, however many tabs a person has open. It also serves what they completed, its count and its erasure.
LearningProgressSchema.index({ tenantId: 1, contactId: 1, productId: 1 }, { unique: true });
LearningProgressSchema.index({ tenantId: 1, productId: 1, 'articles.articleId': 1 }); // who completed an article, and who finishes a path with it
LearningProgressSchema.index({ tenantId: 1, productId: 1, 'paths.pathId': 1 }); // who finished a path; and everything of a product, for its deletion

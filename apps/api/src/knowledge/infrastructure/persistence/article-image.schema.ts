import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const ARTICLE_IMAGES_COLLECTION = 'article_images';

/** One image of a product (ADR-0170 §1); its bytes are in the `ArticleImageStore`. Ids and measures only: the name of the uploaded file is never kept. */
export interface ArticleImageDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  width: number;
  height: number;
  size: number;
  createdAt: Date;
  createdBy: Binary | null;
  usedAt: Date;
  removedAt: Date | null;
}

const uuid = { type: Schema.Types.UUID, required: true } as const;
const number = { type: Number, required: true } as const;

export const ArticleImageSchema = new Schema<ArticleImageDoc>(
  {
    _id: uuid,
    tenantId: uuid,
    productId: uuid,
    width: number,
    height: number,
    size: number,
    createdAt: { type: Date, required: true },
    createdBy: { type: Schema.Types.UUID, default: null },
    usedAt: { type: Date, required: true },
    removedAt: { type: Date, default: null },
  },
  { collection: ARTICLE_IMAGES_COLLECTION, versionKey: false, timestamps: false },
);
ArticleImageSchema.index({ tenantId: 1, productId: 1 }); // the images a deleted product takes with it
ArticleImageSchema.index({ tenantId: 1, removedAt: 1, usedAt: 1 }); // what the sweep reads: the deletions that did not finish, and the images nobody names for long

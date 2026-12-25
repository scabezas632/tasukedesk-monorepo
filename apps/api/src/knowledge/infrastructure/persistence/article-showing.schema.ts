import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { READING_RETENTION_SECONDS } from '../../domain/article-reading.js';

export const ARTICLE_SHOWINGS_COLLECTION = 'article_showings';

/** How many times an article was shown in an hour (ADR-0170 §4). Nobody is named: it is a count. */
export interface ArticleShowingDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  articleId: Binary;
  /** The start of the hour. */
  hour: Date;
  shown: number;
}

const uuid = { type: Schema.Types.UUID, required: true } as const;

export const ArticleShowingSchema = new Schema<ArticleShowingDoc>(
  { _id: uuid, tenantId: uuid, productId: uuid, articleId: uuid, hour: { type: Date, required: true }, shown: { type: Number, required: true } },
  { collection: ARTICLE_SHOWINGS_COLLECTION, versionKey: false, timestamps: false },
);
ArticleShowingSchema.index({ tenantId: 1, productId: 1, hour: 1, articleId: 1 }, { unique: true }); // one count by article and hour, read by period
ArticleShowingSchema.index({ hour: 1 }, { expireAfterSeconds: READING_RETENTION_SECONDS }); // with the readings it is compared with

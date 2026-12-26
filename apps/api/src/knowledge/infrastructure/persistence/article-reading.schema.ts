import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { READING_RETENTION_SECONDS, ReadingPlace } from '../../domain/article-reading.js';
import { ARTICLE_LANGUAGES } from '../../domain/article.js';
import type { ArticleLanguage } from '../../domain/article.js';

export const ARTICLE_READINGS_COLLECTION = 'article_readings';

/** That a customer opened an article (ADR-0170 §4): ids, a moment and their answer. Never what they were writing. */
export interface ArticleReadingDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  contactId: Binary;
  articleId: Binary;
  place: ReadingPlace;
  readAt: Date;
  /** Their answer to «¿Resolvió tu consulta?», or to «¿Te sirvió?» in the academy. */
  resolved: boolean | null;
  /** The one they read it in (ADR-0172 §7); absent for the original, of before there were several. */
  language?: ArticleLanguage;
  /** The tickets they opened in the day after it. */
  ticketIds: Binary[];
}

const uuid = { type: Schema.Types.UUID, required: true } as const;

export const ArticleReadingSchema = new Schema<ArticleReadingDoc>(
  {
    _id: uuid,
    tenantId: uuid,
    productId: uuid,
    contactId: uuid,
    articleId: uuid,
    place: { type: String, enum: Object.values(ReadingPlace), required: true },
    readAt: { type: Date, required: true },
    resolved: { type: Boolean, default: null },
    language: { type: String, enum: ARTICLE_LANGUAGES, required: false },
    ticketIds: { type: [{ type: Schema.Types.UUID }], default: [] },
  },
  { collection: ARTICLE_READINGS_COLLECTION, versionKey: false, timestamps: false },
);
ArticleReadingSchema.index({ tenantId: 1, contactId: 1, productId: 1, articleId: 1, readAt: 1 }); // one person's: recorded, linked, counted and erased
ArticleReadingSchema.index({ tenantId: 1, ticketIds: 1 }); // those of a ticket
ArticleReadingSchema.index({ tenantId: 1, productId: 1, readAt: 1 }); // those of a product, for its deletion
ArticleReadingSchema.index({ readAt: 1 }, { expireAfterSeconds: READING_RETENTION_SECONDS }); // ADR-0170 §10

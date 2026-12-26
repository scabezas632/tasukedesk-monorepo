import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ARTICLE_LANGUAGES } from '../../domain/article.js';
import type { ArticleLanguage } from '../../domain/article.js';
import { LearningPathStatus } from '../../domain/learning-path.js';
import type { PathTranslation } from '../../domain/learning-path.js';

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
  /** That of the title and the description, and what they say in others (ADR-0172 §5); absent from what was written before there were several, in Spanish. */
  language?: ArticleLanguage;
  translations?: PathTranslation[];
  createdAt: Date;
  createdBy: Binary | null;
  updatedAt: Date;
  updatedBy: Binary | null;
}

const uuid = { type: Schema.Types.UUID, required: true } as const;
const agent = { type: Schema.Types.UUID, default: null } as const;
const language = { type: String, enum: ARTICLE_LANGUAGES, required: true } as const;
const translation = new Schema({ language, title: { type: String, default: '' }, description: { type: String, default: '' } }, { _id: false });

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
    language,
    translations: { type: [translation], default: [] },
    createdAt: { type: Date, required: true },
    createdBy: agent,
    updatedAt: { type: Date, required: true },
    updatedBy: agent,
  },
  { collection: LEARNING_PATHS_COLLECTION, versionKey: false, timestamps: false },
);
LearningPathSchema.index({ tenantId: 1, productId: 1, updatedAt: -1, _id: -1 }); // the list of a product, the last changed first; its count; and the published ones among its hundred at most

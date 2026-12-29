import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ARTICLE_LANGUAGES } from '../../domain/article.js';
import type { ArticleLanguage } from '../../domain/article.js';

export const LEARNING_PROGRESS_COLLECTION = 'learning_progress';

/** What one person completed in the academy of one product (ADR-0170 §5, §6): ids and days. It stays until somebody asks to erase it (§10), so nothing here expires. */
export interface LearningProgressDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  contactId: Binary;
  productId: Binary;
  /** Each article once, with the publication they completed last and its language (ADR-0172 §5), absent for the original of before there were several. */
  articles: Array<{ articleId: Binary; number: number; completedAt: Date; language?: ArticleLanguage }>;
  /** Always empty: 0.45.0 and before read it without asking whether it is there, and they may run beside this version or after it. */
  paths?: never[];
  /** Each course once, from the day they finished it; absent from what 0.45.0 and before wrote. */
  courses?: Array<{ courseId: Binary; completedAt: Date }>;
  /** Each path once, from the day of the last of its courses (ADR-0177 §3); absent from what was written before there were paths. */
  learningPaths?: Array<{ learningPathId: Binary; completedAt: Date }>;
  /** Each exam once, with which one it was when they passed it. */
  exams: Array<{ examId: Binary; number: number; passedAt: Date; language?: ArticleLanguage }>;
  /** Moves each time something else is issued on the strength of this document. It tells nothing: writing it is what an erasure at the same moment runs into. */
  holds?: number;
}

const uuid = { type: Schema.Types.UUID, required: true } as const;
const day = { type: Date, required: true } as const;
const number = { type: Number, required: true } as const;
const language = { type: String, enum: ARTICLE_LANGUAGES, required: false } as const;

export const LearningProgressSchema = new Schema<LearningProgressDoc>(
  {
    _id: uuid,
    tenantId: uuid,
    contactId: uuid,
    productId: uuid,
    articles: { type: [new Schema({ articleId: uuid, number, completedAt: day, language }, { _id: false })], default: [] },
    paths: { type: [Schema.Types.Mixed], default: undefined },
    courses: { type: [new Schema({ courseId: uuid, completedAt: day }, { _id: false })], default: [] },
    learningPaths: { type: [new Schema({ learningPathId: uuid, completedAt: day }, { _id: false })], default: [] },
    exams: { type: [new Schema({ examId: uuid, number, passedAt: day, language }, { _id: false })], default: [] },
    holds: { type: Number, required: false },
  },
  { collection: LEARNING_PROGRESS_COLLECTION, versionKey: false, timestamps: false },
);
// Unique: there is one document to change, however many tabs a person has open. It also serves what they completed, its count and its erasure.
LearningProgressSchema.index({ tenantId: 1, contactId: 1, productId: 1 }, { unique: true });
LearningProgressSchema.index({ tenantId: 1, productId: 1, 'articles.articleId': 1 }); // who completed an article, and who finishes a course with it
LearningProgressSchema.index({ tenantId: 1, productId: 1, 'courses.courseId': 1 }); // who finished a course; and everything of a product, for its deletion
LearningProgressSchema.index({ tenantId: 1, productId: 1, 'exams.examId': 1 }); // who passed an exam
LearningProgressSchema.index({ tenantId: 1, productId: 1, 'learningPaths.learningPathId': 1 }); // who finished a path

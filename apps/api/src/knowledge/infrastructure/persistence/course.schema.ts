import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ARTICLE_LANGUAGES } from '../../domain/article.js';
import type { ArticleLanguage } from '../../domain/article.js';
import type { CourseDrawing, CourseDrawingVariant } from '../../domain/course-image.js';
import { CourseStatus } from '../../domain/course.js';
import type { CourseSection, CourseTranslation } from '../../domain/course.js';

export const COURSES_COLLECTION = 'courses';

/** One course of a product (ADR-0170 §5). Its title and its description are never in a log, an event or the audit trail. */
export interface CourseDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  status: CourseStatus;
  title: string;
  description: string;
  /** In the order they are read. */
  articleIds: Binary[];
  /** Whether finishing it gives a certificate. */
  certificate: boolean;
  /** That of the title and the description, and what they say in others (ADR-0172 §5); absent from what was written before there were several, in Spanish. */
  language?: ArticleLanguage;
  translations?: (Omit<CourseTranslation, 'audience'> & Partial<Pick<CourseTranslation, 'audience'>>)[];
  /** ADR-0178 §2; absent, here and in a translation, from a course written before it could say it. */
  audience?: string;
  /** ADR-0177 §2; absent from a course written before it could have them. */
  sections?: { title: string; translations: CourseSection['translations']; articleIds: Binary[] }[];
  /** ADR-0182 §2; `null` while nobody chose one, and absent from a course written before it could have one. The variant (ADR-0184) is absent from a drawing that was chosen before it had two. */
  image?: { kind: 'DRAWING'; drawing: CourseDrawing; variant?: CourseDrawingVariant } | { kind: 'UPLOADED'; imageId: Binary } | null;
  createdAt: Date;
  createdBy: Binary | null;
  updatedAt: Date;
  updatedBy: Binary | null;
}

const uuid = { type: Schema.Types.UUID, required: true } as const;
const agent = { type: Schema.Types.UUID, default: null } as const;
const language = { type: String, enum: ARTICLE_LANGUAGES, required: true } as const;
const translation = new Schema({ language, title: { type: String, default: '' }, description: { type: String, default: '' }, audience: { type: String, default: '' } }, { _id: false });
const section = new Schema(
  {
    title: { type: String, required: true },
    translations: { type: [new Schema({ language, title: { type: String, required: true } }, { _id: false })], default: [] },
    articleIds: { type: [{ type: Schema.Types.UUID }], default: [] },
  },
  { _id: false },
);

// Which drawings there are is the domain's to say: one that a later version added is read, not refused.
const image = new Schema({ kind: { type: String, enum: ['DRAWING', 'UPLOADED'], required: true }, drawing: { type: String }, variant: { type: String }, imageId: { type: Schema.Types.UUID } }, { _id: false });

export const CourseSchema = new Schema<CourseDoc>(
  {
    _id: uuid,
    version: { type: Number, required: true },
    tenantId: uuid,
    productId: uuid,
    status: { type: String, enum: Object.values(CourseStatus), required: true },
    title: { type: String, required: true },
    description: { type: String, default: '' }, // a draft may be left half written
    audience: { type: String, default: '' },
    articleIds: { type: [{ type: Schema.Types.UUID }], default: [] },
    certificate: { type: Boolean, required: true },
    language,
    translations: { type: [translation], default: [] },
    sections: { type: [section], default: [] },
    image: { type: image, default: null },
    createdAt: { type: Date, required: true },
    createdBy: agent,
    updatedAt: { type: Date, required: true },
    updatedBy: agent,
  },
  { collection: COURSES_COLLECTION, versionKey: false, timestamps: false },
);
CourseSchema.index({ tenantId: 1, productId: 1, updatedAt: -1, _id: -1 }); // the list of a product, the last changed first; its count; and the published ones among its hundred at most

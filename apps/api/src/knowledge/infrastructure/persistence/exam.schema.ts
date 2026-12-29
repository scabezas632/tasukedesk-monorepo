import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ARTICLE_LANGUAGES } from '../../domain/article.js';
import type { ArticleLanguage } from '../../domain/article.js';
import type { ExamKind, QuestionKind } from '../../domain/exam.js';

export const EXAMS_COLLECTION = 'exams';

/** A question with what is right: it is read to correct and by its editors, and never leaves for a customer. */
export interface ExamQuestionDoc {
  questionId: Binary;
  kind: QuestionKind;
  text: string;
  options: Array<{ optionId: Binary; text: string; right: boolean }>;
  /** Which is right in one of true or false. */
  answer: boolean | null;
  reviewArticleId: Binary | null;
  /** The first number of the exam that asked it this way. */
  since: number;
  /** ADR-0172 §6: its words in other languages, with those of each option, in the order of the options; absent from what was written before there were several. */
  translations?: QuestionTranslationDoc[];
}

export interface QuestionTranslationDoc {
  language: ArticleLanguage;
  text: string;
  /** `behind`: the question changed those words since, and nobody corrected them here (ADR-0172 §6). */
  behind: boolean;
  options: Array<{ optionId: Binary; text: string; behind: boolean }>;
}

/** The exam of an article or of a course (ADR-0170 §6), under its id: at most one each. What it asks is never in a log, an event or the audit trail. */
export interface ExamDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  kind: ExamKind;
  number: number;
  /** Whether the customers were asked for this number. */
  asked: boolean;
  enabled: boolean;
  passMark: number;
  attemptsPerDay: number;
  shuffled: boolean;
  /** Whether passing it gives a certificate; only that of an article does. */
  certificate: boolean;
  questions: ExamQuestionDoc[];
  updatedAt: Date;
  updatedBy: Binary | null;
}

const uuid = { type: Schema.Types.UUID, required: true } as const;
const whole = { type: Number, required: true } as const;
const flag = { type: Boolean, required: true } as const;
const text = { type: String, default: '' } as const; // one that is off may be left half written

const option = new Schema({ optionId: uuid, text, right: flag }, { _id: false });
const translation = new Schema(
  { language: { type: String, enum: ARTICLE_LANGUAGES, required: true }, text, behind: flag, options: { type: [new Schema({ optionId: uuid, text, behind: flag }, { _id: false })], default: [] } },
  { _id: false },
);
const question = new Schema(
  {
    questionId: uuid,
    kind: { type: String, enum: ['ONE', 'SEVERAL', 'TRUE_FALSE'] satisfies QuestionKind[], required: true },
    text,
    options: { type: [option], default: [] },
    answer: { type: Boolean, default: null },
    reviewArticleId: { type: Schema.Types.UUID, default: null },
    since: whole,
    translations: { type: [translation], default: [] },
  },
  { _id: false },
);

export const ExamSchema = new Schema<ExamDoc>(
  {
    _id: uuid,
    version: whole,
    tenantId: uuid,
    productId: uuid,
    kind: { type: String, enum: ['ARTICLE', 'COURSE'] satisfies ExamKind[], required: true },
    number: whole,
    asked: flag,
    enabled: flag,
    passMark: whole,
    attemptsPerDay: whole,
    shuffled: flag,
    certificate: flag,
    questions: { type: [question], default: [] },
    updatedAt: { type: Date, required: true },
    updatedBy: { type: Schema.Types.UUID, default: null },
  },
  { collection: EXAMS_COLLECTION, versionKey: false, timestamps: false },
);
ExamSchema.index({ tenantId: 1, productId: 1, kind: 1, enabled: 1 }); // the ones the courses of a product ask for, and those of its articles that give a certificate; and everything of a product, for its deletion

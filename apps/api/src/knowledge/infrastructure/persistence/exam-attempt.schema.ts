import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ATTEMPT_RETENTION_SECONDS } from '../../domain/exam-attempt.js';

export const EXAM_ATTEMPTS_COLLECTION = 'exam_attempts';

/** One time somebody took an exam (ADR-0170 §6, §10): ids, counts and a moment. Never what they answered. */
export interface ExamAttemptDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  examId: Binary;
  contactId: Binary;
  /** Which one of theirs it is, from 1. */
  attempt: number;
  /** Which exam it was. */
  number: number;
  answeredAt: Date;
  right: number;
  total: number;
  needed: number;
  passed: boolean;
  /** The questions they missed. */
  missed: Binary[];
}

const uuid = { type: Schema.Types.UUID, required: true } as const;
const whole = { type: Number, required: true } as const;

export const ExamAttemptSchema = new Schema<ExamAttemptDoc>(
  {
    _id: uuid,
    tenantId: uuid,
    productId: uuid,
    examId: uuid,
    contactId: uuid,
    attempt: whole,
    number: whole,
    answeredAt: { type: Date, required: true },
    right: whole,
    total: whole,
    needed: whole,
    passed: { type: Boolean, required: true },
    missed: { type: [{ type: Schema.Types.UUID }], default: [] },
  },
  { collection: EXAM_ATTEMPTS_COLLECTION, versionKey: false, timestamps: false },
);
// Unique: an attempt is spent once, however many tabs send it. It also serves the last ones of a person, and how an exam went.
ExamAttemptSchema.index({ tenantId: 1, examId: 1, contactId: 1, attempt: 1 }, { unique: true });
ExamAttemptSchema.index({ tenantId: 1, productId: 1, contactId: 1 }); // those of one person in a product, counted and erased; and everything of a product, for its deletion
ExamAttemptSchema.index({ answeredAt: 1 }, { expireAfterSeconds: ATTEMPT_RETENTION_SECONDS }); // ADR-0170 §10

import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ExamRepository } from '../../domain/exam.repository.js';
import { Exam } from '../../domain/exam.js';
import type { AskedExam, NumberedQuestion } from '../../domain/exam.js';
import type { ExamDoc, ExamQuestionDoc } from './exam.schema.js';

const toDocOrNull = (id: string | null): Binary | null => (id === null ? null : toBinary(id));
const fromDocOrNull = (value: Binary | null): string | null => (value === null ? null : fromBinary(value));

const questionOf = ({ questionId, options, reviewArticleId, translations = [], ...rest }: ExamQuestionDoc): NumberedQuestion => ({
  id: fromBinary(questionId),
  kind: rest.kind,
  text: rest.text,
  options: options.map(({ optionId, text, right }) => ({ id: fromBinary(optionId), text, right })),
  answer: rest.answer,
  reviewArticleId: fromDocOrNull(reviewArticleId),
  since: rest.since,
  translations: translations.map(({ language, text, options: said, behind }) => ({
    language,
    text,
    options: said.map((option) => ({ id: fromBinary(option.optionId), text: option.text })),
    behind: [...(behind ? [''] : []), ...said.filter((option) => option.behind).map((option) => fromBinary(option.optionId))],
  })),
});
const questionToDoc = ({ id, options, reviewArticleId, translations, ...rest }: NumberedQuestion): ExamQuestionDoc => ({
  ...rest,
  questionId: toBinary(id),
  options: options.map((option) => ({ optionId: toBinary(option.id), text: option.text, right: option.right })),
  reviewArticleId: toDocOrNull(reviewArticleId),
  translations: translations.map(({ language, text, options: said, behind }) => ({
    language,
    text,
    behind: behind.includes(''),
    options: said.map((option) => ({ optionId: toBinary(option.id), text: option.text, behind: behind.includes(option.id) })),
  })),
});

const examOf = ({ _id, productId, questions, updatedBy, ...doc }: ExamDoc): Exam =>
  Exam.fromSnapshot({
    id: fromBinary(_id),
    kind: doc.kind,
    productId: fromBinary(productId),
    version: doc.version,
    number: doc.number,
    asked: doc.asked,
    enabled: doc.enabled,
    passMark: doc.passMark,
    attemptsPerDay: doc.attemptsPerDay,
    shuffled: doc.shuffled,
    certificate: doc.certificate,
    questions: questions.map(questionOf),
    updatedAt: doc.updatedAt,
    updatedBy: fromDocOrNull(updatedBy),
  });

/** `exams` (ADR-0170 §6) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version. */
export class MongoExamRepository implements ExamRepository {
  constructor(
    private readonly exams: TenantScopedCollection<ExamDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<Exam>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.exams.findOne({ _id: toBinary(canonical) });
    return doc === null ? None : Some(examOf(doc));
  }

  save(exam: Exam): Promise<Result<void, ConcurrencyError>> {
    const { id, productId, questions, updatedAt, updatedBy, kind, number, asked, enabled, passMark, attemptsPerDay, shuffled, certificate } = exam.toSnapshot();
    if (updatedAt === null) throw new Error('Nobody wrote this exam: there is nothing to keep');
    return this.writer.saveAggregate(this.exams, exam, {
      aggregateType: 'Exam',
      document: { _id: toBinary(id), productId: toBinary(productId), kind, number, asked, enabled, passMark, attemptsPerDay, shuffled, certificate, questions: questions.map(questionToDoc), updatedAt, updatedBy: toDocOrNull(updatedBy) },
    });
  }

  async askedOfCourses(productIds: readonly string[]): Promise<ReadonlyMap<string, AskedExam>> {
    const docs = await this.exams.find({ productId: { $in: productIds.map(toBinary) }, kind: 'COURSE', enabled: true }, { projection: { passMark: 1, 'questions.questionId': 1 } });
    return new Map(docs.map(({ _id, passMark, questions }) => [fromBinary(_id), { id: fromBinary(_id), questionCount: questions.length, passMark }]));
  }

  async certifyingArticles(productIds: readonly string[]): Promise<ReadonlySet<string>> {
    const docs = await this.exams.find({ productId: { $in: productIds.map(toBinary) }, kind: 'ARTICLE', enabled: true, certificate: true }, { projection: { _id: 1 } });
    return new Set(docs.map(({ _id }) => fromBinary(_id)));
  }
}

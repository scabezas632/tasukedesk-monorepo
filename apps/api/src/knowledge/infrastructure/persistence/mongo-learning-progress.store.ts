import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { Completable, CompletedArticle, LearningProgressStore, PassedExam, CourseToFinish, LearningPathToFinish } from '../../application/ports/learning-progress.store.js';
import type { LearningProgress } from '../../domain/learning-progress.js';
import type { LearningProgressDoc } from './learning-progress.schema.js';

/** Where each kind of thing is, in the document of a person. */
const KEPT = {
  ARTICLE: { list: 'articles', key: 'articleId', day: 'completedAt' },
  COURSE: { list: 'courses', key: 'courseId', day: 'completedAt' },
  PATH: { list: 'learningPaths', key: 'learningPathId', day: 'completedAt' },
  EXAM: { list: 'exams', key: 'examId', day: 'passedAt' },
} as const satisfies Record<Completable['kind'], unknown>;

/** What one person did in the products of these documents, all together. */
const progressIn = (docs: readonly LearningProgressDoc[]): LearningProgress => ({
  articles: new Map(docs.flatMap(({ articles }) => articles.map(({ articleId, number, completedAt, language }) => [fromBinary(articleId), { number, completedAt, ...(language === undefined ? {} : { language }) }] as const))),
  courses: new Map(docs.flatMap(({ courses = [] }) => courses.map(({ courseId, completedAt }) => [fromBinary(courseId), completedAt] as const))),
  learningPaths: new Map(docs.flatMap(({ learningPaths = [] }) => learningPaths.map(({ learningPathId, completedAt }) => [fromBinary(learningPathId), completedAt] as const))),
  exams: new Map(docs.flatMap(({ exams }) => exams.map(({ examId, number, passedAt, language }) => [fromBinary(examId), { number, passedAt, ...(language === undefined ? {} : { language }) }] as const))),
});

/**
 * `learning_progress` (ADR-0170 §5, §6, §10) behind the tenant chokepoint: one document per person and product. Each write is atomic in that document and may be repeated, so it needs no
 * transaction, though it joins one: two tabs at once leave what one would.
 */
export class MongoLearningProgressStore implements LearningProgressStore {
  constructor(private readonly progress: TenantScopedCollection<LearningProgressDoc>) {}

  async of(contactId: string, productIds: readonly string[]): Promise<LearningProgress> {
    return progressIn(await this.progress.find({ contactId: toBinary(contactId), productId: { $in: productIds.map(toBinary) } }));
  }

  async ofPeople(contactIds: readonly string[], productIds: readonly string[]): Promise<ReadonlyMap<string, LearningProgress>> {
    if (contactIds.length === 0 || productIds.length === 0) return new Map();
    const people = new Map<string, LearningProgressDoc[]>();
    for (const doc of await this.progress.find({ contactId: { $in: contactIds.map(toBinary) }, productId: { $in: productIds.map(toBinary) } })) {
      const contactId = fromBinary(doc.contactId);
      people.set(contactId, [...(people.get(contactId) ?? []), doc]);
    }
    return new Map([...people].map(([contactId, docs]) => [contactId, progressIn(docs)]));
  }

  async complete({ articleId, number, at, language, insteadOf, ...who }: CompletedArticle): Promise<void> {
    const [whose, article] = [await this.documentOf(who), toBinary(articleId)];
    await this.progress.updateOne({ ...whose, 'articles.articleId': { $ne: article } }, { $push: { articles: { articleId: article, number, completedAt: at, ...(language === undefined ? {} : { language }) } } });
    const older = insteadOf === undefined ? { number: { $lt: number } } : { $or: [{ number: { $lt: number } }, { number: insteadOf }] };
    await this.progress.updateOne(
      { ...whose, articles: { $elemMatch: { articleId: article, ...older } } },
      { $set: { 'articles.$.number': number, 'articles.$.completedAt': at, ...(language === undefined ? {} : { 'articles.$.language': language }) }, ...(language === undefined ? { $unset: { 'articles.$.language': 1 } } : {}) },
    );
  }

  async pass({ examId, number, at, language, ...who }: PassedExam): Promise<void> {
    const [whose, exam] = [await this.documentOf(who), toBinary(examId)];
    await this.progress.updateOne({ ...whose, 'exams.examId': { $ne: exam } }, { $push: { exams: { examId: exam, number, passedAt: at, ...(language === undefined ? {} : { language }) } } });
  }

  async finish({ productId, courseId, articleIds, examId, at, contactId }: CourseToFinish): Promise<void> {
    if (articleIds.length === 0) return;
    const course = toBinary(courseId);
    const did = {
      ...(contactId === undefined ? {} : { contactId: toBinary(contactId) }),
      productId: toBinary(productId),
      'articles.articleId': { $all: articleIds.map(toBinary) },
      ...(examId === undefined ? {} : { 'exams.examId': toBinary(examId) }),
    };
    await this.progress.updateMany({ ...did, 'courses.courseId': { $ne: course } }, { $push: { courses: { courseId: course, completedAt: at } } });
  }

  /** One write per person: each is finished on their own day. Said again it finds nobody left. */
  async finishPath({ productId, learningPathId, courseIds, contactId }: LearningPathToFinish): Promise<void> {
    if (courseIds.length === 0) return;
    const [path, wanted] = [toBinary(learningPathId), new Set(courseIds)];
    const waiting = await this.progress.find(
      { ...(contactId === undefined ? {} : { contactId: toBinary(contactId) }), productId: toBinary(productId), 'courses.courseId': { $all: courseIds.map(toBinary) }, 'learningPaths.learningPathId': { $ne: path } },
      { projection: { courses: 1 } },
    );
    for (const { _id, courses } of waiting) {
      const last = new Date(Math.max(...(courses ?? []).filter(({ courseId }) => wanted.has(fromBinary(courseId))).map(({ completedAt }) => completedAt.getTime())));
      await this.progress.updateOne({ _id, 'learningPaths.learningPathId': { $ne: path } }, { $push: { learningPaths: { learningPathId: path, completedAt: last } } });
    }
  }

  async completersOf({ kind, id, productId }: Completable, { limit, after }: Parameters<LearningProgressStore['completersOf']>[1]): ReturnType<LearningProgressStore['completersOf']> {
    const [{ list, key, day }, asked] = [KEPT[kind], canonicalUuid(id)];
    if (asked === undefined) return { total: 0, completers: [] };
    const completed = { productId: toBinary(productId), [`${list}.${key}`]: toBinary(asked) };
    const when = { $first: { $map: { input: { $filter: { input: `$${list}`, cond: { $eq: [`$$this.${key}`, toBinary(asked)] } } }, in: `$$this.${day}` } } };
    const later = after === undefined ? [] : [{ $match: { $or: [{ completedAt: { $lt: after.completedAt } }, { completedAt: after.completedAt, contactId: { $lt: toBinary(after.contactId) } }] } }];
    const [total, rows] = await Promise.all([
      this.progress.driver.countDocuments(completed),
      this.progress.driver.aggregate<{ contactId: Binary; completedAt: Date }>(completed, [{ $project: { contactId: 1, completedAt: when } }, ...later, { $sort: { completedAt: -1, contactId: -1 } }, { $limit: limit }]),
    ]);
    return { total, completers: rows.map(({ contactId, completedAt }) => ({ contactId: fromBinary(contactId), completedAt })) };
  }

  finishersByCourse(productId: string): Promise<ReadonlyMap<string, number>> {
    return this.finishersOf('COURSE', productId);
  }

  finishersByLearningPath(productId: string): Promise<ReadonlyMap<string, number>> {
    return this.finishersOf('PATH', productId);
  }

  private async finishersOf(kind: 'COURSE' | 'PATH', productId: string): Promise<ReadonlyMap<string, number>> {
    const { list, key } = KEPT[kind];
    const rows = await this.progress.driver.aggregate<{ _id: Binary; people: number }>({ productId: toBinary(productId) }, [{ $unwind: `$${list}` }, { $group: { _id: `$${list}.${key}`, people: { $sum: 1 } } }]);
    return new Map(rows.map(({ _id, people }) => [fromBinary(_id), people]));
  }

  async countByProduct(contactId: string, productIds: readonly string[]): ReturnType<LearningProgressStore['countByProduct']> {
    const contact = canonicalUuid(contactId);
    if (contact === undefined) return new Map();
    const docs = await this.progress.find({ contactId: toBinary(contact), productId: { $in: productIds.map(toBinary) } }, { projection: { productId: 1, 'articles.number': 1, 'exams.number': 1 } });
    return new Map(docs.filter(({ articles, exams }) => articles.length + exams.length > 0).map(({ productId, articles, exams }) => [fromBinary(productId), { completed: articles.length, passed: exams.length }]));
  }

  async hold(contactId: string, productId: string): Promise<boolean> {
    return (await this.progress.updateOne({ contactId: toBinary(contactId), productId: toBinary(productId) }, { $inc: { holds: 1 } })).matchedCount > 0;
  }

  async erase(contactId: string, productId: string): Promise<boolean> {
    const [contact, product] = [canonicalUuid(contactId), canonicalUuid(productId)];
    if (contact === undefined || product === undefined) return false;
    return (await this.progress.deleteMany({ contactId: toBinary(contact), productId: toBinary(product) })).deletedCount > 0;
  }

  /** The document of the person, made now if there was none, as every write names it. The store itself repeats an upsert that loses against another one, since its filter is the unique index and nothing else. */
  private async documentOf({ id, contactId, productId }: Pick<CompletedArticle, 'id' | 'contactId' | 'productId'>): Promise<{ readonly contactId: Binary; readonly productId: Binary }> {
    const whose = { contactId: toBinary(contactId), productId: toBinary(productId) };
    await this.progress.updateOne(whose, { $setOnInsert: { _id: toBinary(id), articles: [], paths: [], courses: [], learningPaths: [], exams: [] } }, { upsert: true });
    return whose;
  }
}

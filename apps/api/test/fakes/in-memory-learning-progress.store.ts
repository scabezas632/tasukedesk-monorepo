import type { Completable, CompletedArticle, Completer, LearningProgressStore, PassedExam, CourseToFinish, LearningPathToFinish } from '../../src/knowledge/application/ports/learning-progress.store.js';
import { NO_PROGRESS } from '../../src/knowledge/domain/learning-progress.js';
import type { LearningProgress } from '../../src/knowledge/domain/learning-progress.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

interface Row extends LearningProgress {
  readonly contactId: string;
  readonly productId: string;
}

const keyOf = (contactId: string, productId: string): string => `${contactId}/${productId}`;

/** Same contract as the Mongo store. */
export class InMemoryLearningProgressStore implements LearningProgressStore {
  private readonly rows = new TenantRows<Row>();

  of(contactId: string, productIds: readonly string[]): Promise<LearningProgress> {
    const rows = productIds.flatMap((productId) => this.rows.get(keyOf(contactId, productId)) ?? []);
    return Promise.resolve({ articles: new Map(rows.flatMap(({ articles }) => [...articles])), courses: new Map(rows.flatMap(({ courses }) => [...courses])), learningPaths: new Map(rows.flatMap(({ learningPaths }) => [...learningPaths])), exams: new Map(rows.flatMap(({ exams }) => [...exams])) });
  }

  async ofPeople(contactIds: readonly string[], productIds: readonly string[]): Promise<ReadonlyMap<string, LearningProgress>> {
    const known = contactIds.filter((contactId) => productIds.some((productId) => this.rows.get(keyOf(contactId, productId)) !== undefined));
    return new Map(await Promise.all(known.map(async (contactId) => [contactId, await this.of(contactId, productIds)] as const)));
  }

  complete({ contactId, productId, articleId, number, at, language, insteadOf }: CompletedArticle): Promise<void> {
    const row = this.rows.get(keyOf(contactId, productId)) ?? { contactId, productId, ...NO_PROGRESS };
    const had = row.articles.get(articleId);
    const completion = { number, completedAt: at, ...(language === undefined ? {} : { language }) };
    if (had === undefined || had.number < number || had.number === insteadOf) this.rows.set(keyOf(contactId, productId), { ...row, articles: new Map([...row.articles, [articleId, completion]]) });
    return Promise.resolve();
  }

  pass({ contactId, productId, examId, number, at, language }: PassedExam): Promise<void> {
    const row = this.rows.get(keyOf(contactId, productId)) ?? { contactId, productId, ...NO_PROGRESS };
    if (!row.exams.has(examId)) this.rows.set(keyOf(contactId, productId), { ...row, exams: new Map([...row.exams, [examId, { number, passedAt: at, ...(language === undefined ? {} : { language }) }]]) });
    return Promise.resolve();
  }

  finish({ productId, courseId, articleIds, examId, at, contactId }: CourseToFinish): Promise<void> {
    const did = (row: Row): boolean => articleIds.length > 0 && articleIds.every((id) => row.articles.has(id)) && (examId === undefined || row.exams.has(examId));
    const waiting = this.in(productId).filter((row) => (contactId === undefined || row.contactId === contactId) && !row.courses.has(courseId) && did(row));
    for (const row of waiting) this.rows.set(keyOf(row.contactId, productId), { ...row, courses: new Map([...row.courses, [courseId, at]]) });
    return Promise.resolve();
  }

  finishPath({ productId, learningPathId, courseIds, contactId }: LearningPathToFinish): Promise<void> {
    const did = (row: Row): boolean => courseIds.length > 0 && courseIds.every((id) => row.courses.has(id));
    const waiting = this.in(productId).filter((row) => (contactId === undefined || row.contactId === contactId) && !row.learningPaths.has(learningPathId) && did(row));
    for (const row of waiting) {
      const last = new Date(Math.max(...courseIds.map((id) => row.courses.get(id)?.getTime() ?? 0)));
      this.rows.set(keyOf(row.contactId, productId), { ...row, learningPaths: new Map([...row.learningPaths, [learningPathId, last]]) });
    }
    return Promise.resolve();
  }

  completersOf({ kind, id, productId }: Completable, { limit, after }: { readonly limit: number; readonly after?: Completer | undefined }): ReturnType<LearningProgressStore['completersOf']> {
    const asked = canonicalUuid(id) ?? '';
    const completers = this.in(productId).flatMap(({ contactId, articles, courses, learningPaths, exams }): Completer[] => {
      const days = { ARTICLE: articles.get(asked)?.completedAt, COURSE: courses.get(asked), PATH: learningPaths.get(asked), EXAM: exams.get(asked)?.passedAt };
      const completedAt = days[kind];
      return completedAt === undefined ? [] : [{ contactId, completedAt }];
    });
    const inOrder = completers.sort((a, b) => b.completedAt.getTime() - a.completedAt.getTime() || (a.contactId < b.contactId ? 1 : -1));
    const from = after === undefined ? 0 : inOrder.findIndex(({ contactId }) => contactId === after.contactId) + 1;
    return Promise.resolve({ total: inOrder.length, completers: inOrder.slice(from, from + limit) });
  }

  finishersByCourse(productId: string): Promise<ReadonlyMap<string, number>> {
    return this.counted(this.in(productId).flatMap(({ courses }) => [...courses.keys()]));
  }

  finishersByLearningPath(productId: string): Promise<ReadonlyMap<string, number>> {
    return this.counted(this.in(productId).flatMap(({ learningPaths }) => [...learningPaths.keys()]));
  }

  private counted(ids: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const people = new Map<string, number>();
    for (const id of ids) people.set(id, (people.get(id) ?? 0) + 1);
    return Promise.resolve(people);
  }

  countByProduct(contactId: string, productIds: readonly string[]): ReturnType<LearningProgressStore['countByProduct']> {
    const rows = productIds.map((productId) => [productId, this.rows.get(keyOf(canonicalUuid(contactId) ?? '', productId)) ?? NO_PROGRESS] as const);
    const counts = rows.map(([productId, { articles, exams }]) => [productId, { completed: articles.size, passed: exams.size }] as const);
    return Promise.resolve(new Map(counts.filter(([, { completed, passed }]) => completed + passed > 0)));
  }

  hold(contactId: string, productId: string): Promise<boolean> {
    return Promise.resolve(this.rows.get(keyOf(contactId, productId)) !== undefined);
  }

  erase(contactId: string, productId: string): Promise<boolean> {
    const key = keyOf(canonicalUuid(contactId) ?? '', canonicalUuid(productId) ?? '');
    const kept = this.rows.get(key) !== undefined;
    this.rows.delete(key);
    return Promise.resolve(kept);
  }

  private in(productId: string): Row[] {
    return this.rows.values().filter((row) => row.productId === productId);
  }
}

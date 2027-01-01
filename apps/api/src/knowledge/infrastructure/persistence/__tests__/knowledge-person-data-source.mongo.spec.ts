import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { documentsRead, openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { ArticleReadingSchema } from '../article-reading.schema.js';
import type { ArticleReadingDoc } from '../article-reading.schema.js';
import { ArticleSchema } from '../article.schema.js';
import type { ArticleDoc } from '../article.schema.js';
import { CertificateSchema } from '../certificate.schema.js';
import type { CertificateDoc } from '../certificate.schema.js';
import { CourseSchema } from '../course.schema.js';
import type { CourseDoc } from '../course.schema.js';
import { ExamAttemptSchema } from '../exam-attempt.schema.js';
import type { ExamAttemptDoc } from '../exam-attempt.schema.js';
import { KnowledgePersonDataSource } from '../knowledge-person-data-source.js';
import { LearningPathSchema } from '../learning-path.schema.js';
import type { LearningPathDoc } from '../learning-path.schema.js';
import { LearningProgressSchema } from '../learning-progress.schema.js';
import type { LearningProgressDoc } from '../learning-progress.schema.js';

const idOf = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const [ANA, ANA_TOO, EVA, AGENT] = [1, 2, 3, 4].map(idOf) as [string, string, string, string];
const [ARTICLE, DRAFT, COURSE, PATH, GONE] = [11, 12, 13, 14, 15].map(idOf) as [string, string, string, string, string];
const day = (n: number): Date => new Date(Date.UTC(2027, 0, n));

/** ADR-0191 §3: what the academy keeps of them, with the titles of what they read and nothing the team has not published. */
describe('KnowledgePersonDataSource', () => {
  let db: TestDatabase;
  let models: {
    readings: Model<ArticleReadingDoc>;
    attempts: Model<ExamAttemptDoc>;
    progress: Model<LearningProgressDoc>;
    certificates: Model<CertificateDoc>;
    articles: Model<ArticleDoc>;
    courses: Model<CourseDoc>;
    paths: Model<LearningPathDoc>;
  };
  let source: KnowledgePersonDataSource;
  let next = 100;

  beforeAll(async () => {
    db = await openTestDatabase();
    models = {
      readings: db.connection.model<ArticleReadingDoc>('ArticleReading', ArticleReadingSchema),
      attempts: db.connection.model<ExamAttemptDoc>('ExamAttempt', ExamAttemptSchema),
      progress: db.connection.model<LearningProgressDoc>('LearningProgress', LearningProgressSchema),
      certificates: db.connection.model<CertificateDoc>('Certificate', CertificateSchema),
      articles: db.connection.model<ArticleDoc>('Article', ArticleSchema),
      courses: db.connection.model<CourseDoc>('Course', CourseSchema),
      paths: db.connection.model<LearningPathDoc>('LearningPath', LearningPathSchema),
    };
    await Promise.all(every().map((model) => model.init()));
    source = new KnowledgePersonDataSource({
      readings: scoped(models.readings),
      attempts: scoped(models.attempts),
      progress: scoped(models.progress),
      certificates: scoped(models.certificates),
      articles: scoped(models.articles),
      courses: scoped(models.courses),
      paths: scoped(models.paths),
    });
  });
  beforeEach(async () => {
    await Promise.all(every().map((model) => model.deleteMany({})));
  });
  afterAll(async () => {
    await db.close();
  });

  const anyModel = (model: unknown) => model as Model<Record<string, unknown>>;
  const every = () => Object.values(models).map(anyModel);
  const insert = (model: keyof typeof models, doc: Record<string, unknown>, tenantId = TEST_TENANT_ID) =>
    anyModel(models[model]).collection.insertOne({ _id: toBinary(idOf((next += 1))), tenantId: toBinary(tenantId), ...doc } as never);
  const reading = (contactId: string, articleId: string, readAt: Date, resolved: boolean | null, tenantId = TEST_TENANT_ID) =>
    insert('readings', { contactId: toBinary(contactId), articleId: toBinary(articleId), readAt, resolved }, tenantId);
  const attempt = (contactId: string, examId: string, n: number) =>
    insert('attempts', { contactId: toBinary(contactId), examId: toBinary(examId), attempt: n, answeredAt: day(n), right: n, total: 3, needed: 2, passed: n > 1, missed: [toBinary(AGENT)] });
  const certificate = (contactId: string, subjectId: string, earnedAt: Date, annulment: unknown = null) =>
    insert('certificates', { contactId: toBinary(contactId), subjectId: toBinary(subjectId), title: 'As it was called', academyName: 'Academy', earnedAt, earnedOn: '2027-01-05', pii: { name: 'Ana Pérez' }, annulment });
  const titled = async () => {
    await insert('articles', { _id: toBinary(ARTICLE), published: { content: { title: 'Published title' } }, draft: { title: 'Working title' } });
    await insert('articles', { _id: toBinary(DRAFT), published: null, draft: { title: 'Never published' } });
    await insert('courses', { _id: toBinary(COURSE), title: 'A course' });
    await insert('paths', { _id: toBinary(PATH), title: 'A path' });
  };

  it('tells what they read, answered, finished and were certified in, the oldest first, and nothing of anybody else', async () => {
    await titled();
    await reading(ANA, DRAFT, day(2), null);
    await reading(ANA_TOO, ARTICLE, day(1), true);
    await reading(ANA, GONE, day(3), false);
    await reading(EVA, ARTICLE, day(1), true);
    await reading(ANA, ARTICLE, day(4), true, OTHER_TENANT_ID);
    await attempt(ANA, COURSE, 2);
    await attempt(ANA, ARTICLE, 1);
    await attempt(EVA, ARTICLE, 3);
    await insert('progress', {
      contactId: toBinary(ANA),
      articles: [{ articleId: toBinary(ARTICLE), number: 1, completedAt: day(4) }],
      courses: [{ courseId: toBinary(COURSE), completedAt: day(2) }],
      learningPaths: [{ learningPathId: toBinary(PATH), completedAt: day(6) }],
      exams: [{ examId: toBinary(COURSE), number: 1, passedAt: day(2) }],
    });
    await insert('progress', { contactId: toBinary(ANA_TOO), productId: toBinary(idOf(30)), articles: [{ articleId: toBinary(GONE), number: 1, completedAt: day(3) }] }); // as 0.45.0 wrote it
    await insert('progress', { contactId: toBinary(EVA), articles: [{ articleId: toBinary(ARTICLE), number: 1, completedAt: day(1) }] });
    await certificate(ANA, COURSE, day(5), { at: day(6), by: toBinary(AGENT), reason: 'Cheated' });
    await certificate(ANA_TOO, ARTICLE, day(4));
    await certificate(EVA, ARTICLE, day(1));

    const kept = { academyName: 'Academy', name: 'Ana Pérez', earnedOn: '2027-01-05', title: 'As it was called' };
    expect(await source.read([ANA, ANA_TOO])).toStrictEqual({
      readings: [
        { title: 'Published title', readAt: day(1), helped: true },
        { title: null, readAt: day(2), helped: null },
        { title: null, readAt: day(3), helped: false },
      ],
      exams: [
        { title: 'Published title', answeredAt: day(1), right: 1, total: 3, passed: false },
        { title: 'A course', answeredAt: day(2), right: 2, total: 3, passed: true },
      ],
      progress: [
        { kind: 'COURSE', title: 'A course', at: day(2) },
        { kind: 'EXAM', title: 'A course', at: day(2) },
        { kind: 'ARTICLE', title: null, at: day(3) },
        { kind: 'ARTICLE', title: 'Published title', at: day(4) },
        { kind: 'PATH', title: 'A path', at: day(6) },
      ],
      certificates: [{ ...kept, annulled: false }, { ...kept, annulled: true }],
    });
  });

  it('reads each title once, however many rows name it', async () => {
    await titled();
    for (const n of [1, 2, 3]) await reading(ANA, ARTICLE, day(n), null);
    expect(await documentsRead(db, 'articles', () => source.read([ANA]))).toBeLessThanOrEqual(1);
  });

  it('answers empty for somebody who never came', async () => {
    expect(await source.read([ANA])).toStrictEqual({ readings: [], exams: [], progress: [], certificates: [] });
  });
});

import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeKnowledgeCustomers } from '../../../../../test/fakes/fake-knowledge-customers.js';
import { InMemoryArticleRepository } from '../../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryExamRepository } from '../../../../../test/fakes/in-memory-exam.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { InMemoryLearningPathRepository } from '../../../../../test/fakes/in-memory-learning-path.repository.js';
import { InMemoryCourseRepository } from '../../../../../test/fakes/in-memory-course.repository.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { AnswerExam } from '../../../application/customer-exams.js';
import { Article } from '../../../domain/article.js';
import { Exam } from '../../../domain/exam.js';
import type { ExamKind } from '../../../domain/exam.js';
import { Course } from '../../../domain/course.js';
import { ExamAttemptSchema } from '../exam-attempt.schema.js';
import type { ExamAttemptDoc } from '../exam-attempt.schema.js';
import { LearningProgressSchema } from '../learning-progress.schema.js';
import type { LearningProgressDoc } from '../learning-progress.schema.js';
import { MongoExamAttemptStore } from '../mongo-exam-attempt.store.js';
import { MongoLearningProgressStore } from '../mongo-learning-progress.store.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, EDITH, ANA, QUESTION] = [id('aa'), id('e0'), id('e1'), id('c1')];
const ana: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };

/** ADR-0170 §5, §6: the same person in several tabs, with real transactions. Each case runs many rounds, so that they meet, and starts with nothing kept of the person. */
describe('an exam that is sent several times at once', () => {
  let db: TestDatabase;
  let attemptDocs: Model<ExamAttemptDoc>;
  let progressDocs: Model<LearningProgressDoc>;
  let articles: InMemoryArticleRepository;
  let courses: InMemoryCourseRepository;
  let exams: InMemoryExamRepository;
  let attempts: MongoExamAttemptStore;
  let progress: MongoLearningProgressStore;
  let answer: AnswerExam;
  const [clock, ids] = [new FakeClock(new Date('2027-01-03T12:00:00.000Z')), new FakeIdGenerator()];
  const ctx = () => new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [], teamIds: [] } });

  beforeAll(async () => {
    db = await openTestDatabase();
    attemptDocs = db.connection.model<ExamAttemptDoc>('ExamAttempt', ExamAttemptSchema);
    progressDocs = db.connection.model<LearningProgressDoc>('LearningProgress', LearningProgressSchema);
    await Promise.all([attemptDocs.init(), progressDocs.init()]);
    [attempts, progress] = [new MongoExamAttemptStore(scoped(attemptDocs)), new MongoLearningProgressStore(scoped(progressDocs))];
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(() => {
    [articles, courses, exams] = [new InMemoryArticleRepository(), new InMemoryCourseRepository(), new InMemoryExamRepository()];
    const customers = new FakeKnowledgeCustomers({ productIds: [PRODUCT], aliases: [] });
    const readers = { markKnownIn: () => Promise.resolve() };
    answer = new AnswerExam({ learningPaths: new InMemoryLearningPathRepository(), articles, courses, exams, attempts, progress, settings: new InMemoryKnowledgeSettingsRepository(), customers, readers, clock, ids, unitOfWork: new MongoTransactionRunner(db.connection), random: () => 0 });
  });

  const exam = async (kind: ExamKind, examId: string, reviewArticleId: string | null): Promise<void> => {
    const written = Exam.initial({ kind, id: examId, productId: PRODUCT });
    const question = { id: QUESTION, kind: 'TRUE_FALSE' as const, text: 'El libro se cierra solo.', options: [], answer: false, reviewArticleId };
    expectOk(written.change({ enabled: true, passMark: 100, attemptsPerDay: 3, shuffled: false, certificate: false, questions: [question] }, ctx()));
    expectOk(await exams.save(written));
  };
  /** An article with an exam, as published. */
  const examined = async (title: string): Promise<string> => {
    const written = expectOk(Article.create({ productId: PRODUCT, content: { title, summary: 's', text: 't', topicIds: [], language: 'es' } }, ctx()));
    expectOk(written.publish(ctx()));
    expectOk(await articles.save(written));
    await exam('ARTICLE', written.id, null);
    return written.id;
  };
  const course = async (articleIds: readonly string[]): Promise<string> => {
    const written = expectOk(Course.create({ productId: PRODUCT, content: { title: 'Primeros pasos', description: 'd', articleIds, certificate: false } }, ctx()));
    expectOk(written.publish(ctx()));
    expectOk(await courses.save(written));
    return written.id;
  };
  const send = async (examId: string, chosen: 'TRUE' | 'FALSE' = 'FALSE'): Promise<string> => {
    const sent = await answer.execute({ actor: ana, examId, number: 1, attempt: 1, answers: [{ questionId: QUESTION, chosen: [chosen] }] });
    return sent.isErr() ? sent.unwrapErr().code : sent.unwrap().passedAt === null ? 'FAILED' : 'PASSED';
  };
  /** What is kept of the person: the documents, and how many of each thing they have. */
  const kept = async (): Promise<unknown> => (await progressDocs.find().lean()).map((doc) => [doc.articles.length, doc.exams.length, (doc.courses ?? []).length]);
  const times = async (rounds: number, run: () => Promise<void>): Promise<void> => {
    for (let round = 0; round < rounds; round += 1) {
      await Promise.all([attemptDocs.deleteMany({}), progressDocs.deleteMany({})]);
      await run();
    }
  };

  it('spends one attempt and completes its article and its course once', async () => {
    const articleId = await examined('Entrar');
    await course([articleId]);
    await times(10, async () => {
      const answers = await Promise.all(Array.from({ length: 8 }, () => send(articleId)));
      expect(answers.toSorted()).toEqual([...Array<string>(7).fill('EXAM_ALREADY_ANSWERED'), 'PASSED']);
      expect([await attemptDocs.countDocuments(), await kept()]).toEqual([1, [[1, 1, 1]]]);
    });
  });

  it('counts only the one that was kept, when the tabs do not answer the same', async () => {
    const articleId = await examined('Entrar');
    await times(20, async () => {
      const answers = await Promise.all([send(articleId, 'FALSE'), send(articleId, 'TRUE')]);
      expect(answers.filter((one) => one === 'EXAM_ALREADY_ANSWERED')).toHaveLength(1);
      const passed = answers.includes('PASSED');
      expect((await attemptDocs.find().lean()).map((doc) => doc.passed)).toEqual([passed]);
      expect(await kept()).toEqual(passed ? [[1, 1, 0]] : []);
    });
  });

  it('loses none of two exams passed at the same moment, and finishes the course that has both articles', async () => {
    const articleIds = [await examined('Entrar'), await examined('Tu perfil')];
    const courseId = await course(articleIds);
    await times(20, async () => {
      expect(await Promise.all(articleIds.map((articleId) => send(articleId)))).toEqual(['PASSED', 'PASSED']);
      expect([await kept(), (await progress.of(ANA, [PRODUCT])).courses.has(courseId)]).toEqual([[[2, 2, 1]], true]);
    });
  });
});

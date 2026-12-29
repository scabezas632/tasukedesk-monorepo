import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryArticleRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryCertificateRepository } from '../../../../test/fakes/in-memory-certificate.repository.js';
import { InMemoryExamAttemptStore } from '../../../../test/fakes/in-memory-exam-attempt.store.js';
import { InMemoryExamRepository } from '../../../../test/fakes/in-memory-exam.repository.js';
import { InMemoryCourseRepository } from '../../../../test/fakes/in-memory-course.repository.js';
import { InMemoryLearningProgressStore } from '../../../../test/fakes/in-memory-learning-progress.store.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError, DomainError, InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { ArticleNotFoundError } from '../../domain/article.errors.js';
import { Article } from '../../domain/article.js';
import { Certificate } from '../../domain/certificate.js';
import { InvalidExamError } from '../../domain/exam.errors.js';
import { EXAM_CHANGED } from '../../domain/exam.js';
import type { ExamKind, WrittenExam, WrittenQuestion } from '../../domain/exam.js';
import { CourseNotFoundError } from '../../domain/course.errors.js';
import { Course } from '../../domain/course.js';
import { GetExam, ListExamPassers, SaveExam } from '../exam-editing.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, EDITH, ANA, BETO, Q1, Q2, YES, NO] = [id('aa'), id('ab'), id('e0'), id('e1'), id('e2'), id('c1'), id('c2'), id('d1'), id('d2')];

const dojo = (role: KnowledgeRole, productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId, role }], teamIds: [] });
const desk = (role: ProductRole): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds: [] });
const editor = dojo('EDITOR');
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };

/** ADR-0170 §6, §9, §10: the exam of an article or of a course, for its editors. */
describe('the exam as its editors see it', () => {
  let articles: InMemoryArticleRepository;
  let courses: InMemoryCourseRepository;
  let exams: InMemoryExamRepository;
  let attempts: InMemoryExamAttemptStore;
  let progress: InMemoryLearningProgressStore;
  let certificates: InMemoryCertificateRepository;
  let clock: FakeClock;
  let ids: FakeIdGenerator;
  let get: GetExam;
  let save: SaveExam;
  let passers: ListExamPassers;
  const contexts = () => new DefaultDomainContextFactory(clock, ids);

  beforeEach(() => {
    [articles, courses, exams] = [new InMemoryArticleRepository(), new InMemoryCourseRepository(), new InMemoryExamRepository()];
    [attempts, progress, certificates] = [new InMemoryExamAttemptStore(), new InMemoryLearningProgressStore(), new InMemoryCertificateRepository()];
    [clock, ids] = [new FakeClock(new Date('2027-01-03T12:00:00.000Z')), new FakeIdGenerator()];
    const people = { namesOf: () => Promise.resolve(new Map([[ANA, { name: 'Ana Rivas', company: 'Constructora Uno' }], [BETO, { name: 'Beto Sosa', company: null }]])) };
    const deps = { articles, courses, exams, policy: new KnowledgeAccessPolicy() };
    get = new GetExam({ ...deps, attempts, names: { displayNamesOf: () => Promise.resolve(new Map([[EDITH, 'Edith Paz']])) } });
    save = new SaveExam({ ...deps, unitOfWork: new InMemoryUnitOfWork(), contexts: contexts() });
    passers = new ListExamPassers({ ...deps, progress, people, certificates });
  });

  const article = async (title: string, { published = true, productId = PRODUCT } = {}): Promise<string> => {
    const ctx = contexts().create({ actor: editor });
    const written = expectOk(Article.create({ productId, content: { title, summary: 's', text: 't', topicIds: [], language: 'es' } }, ctx));
    if (published) expectOk(written.publish(ctx));
    expectOk(await articles.save(written));
    return written.id;
  };
  const course = async (articleIds: readonly string[]): Promise<string> => {
    const written = expectOk(Course.create({ productId: PRODUCT, content: { title: 'Primeros pasos', description: 'd', articleIds, certificate: false } }, contexts().create({ actor: editor })));
    expectOk(await courses.save(written));
    return written.id;
  };
  const choice = (reviewArticleId: string | null = null): WrittenQuestion => ({
    id: Q1, kind: 'ONE', text: '¿Qué se sube primero?', options: [{ id: YES, text: 'El plano', right: true }, { id: NO, text: 'La foto', right: false }], answer: null, reviewArticleId,
  });
  const statement = (reviewArticleId: string | null = null): WrittenQuestion => ({ id: Q2, kind: 'TRUE_FALSE', text: 'El libro se cierra solo.', options: [], answer: false, reviewArticleId });
  const content = (overrides: Partial<WrittenExam> = {}): WrittenExam => ({ enabled: true, passMark: 80, attemptsPerDay: 3, shuffled: true, certificate: false, questions: [choice(), statement()], ...overrides });
  const saved = async (kind: ExamKind, examId: string, expectedVersion = 0, overrides: Partial<WrittenExam> = {}) => expectOk(await save.execute({ actor: editor, kind, id: examId, expectedVersion, content: content(overrides) }));

  it('has the values of the decision while nobody wrote it', async () => {
    const articleId = await article('Entrar');
    expect(expectOk(await get.execute({ actor: editor, kind: 'ARTICLE', id: articleId.toUpperCase() }))).toEqual({
      id: articleId, kind: 'ARTICLE', productId: PRODUCT, title: 'Entrar', language: 'es', version: 0, number: 1, enabled: false, passMark: 80, attemptsPerDay: 3, shuffled: true, certificate: false, questions: [], articles: [], answered: 0, passed: 0, updatedAt: null, updatedBy: null,
    });
    expect(exams.outbox).toEqual([]);
  });

  it('is saved whole, with what is right, and says where a question of a course may be reviewed', async () => {
    const [enter, keys, draft] = [await article('Entrar'), await article('Claves'), await article('Invitar', { published: false })];
    const courseId = await course([keys, draft, enter]);
    expect(await saved('COURSE', courseId.toUpperCase(), 0, { questions: [choice(keys), statement(draft)] })).toEqual({ version: 1 });
    expect(expectOk(await get.execute({ actor: editor, kind: 'COURSE', id: courseId }))).toEqual({
      id: courseId, kind: 'COURSE', productId: PRODUCT, title: 'Primeros pasos', language: 'es', version: 1, number: 1, enabled: true, passMark: 80, attemptsPerDay: 3, shuffled: true, certificate: false,
      questions: [{ ...choice(keys), translations: [], asked: 0, missed: 0 }, { ...statement(draft), translations: [], asked: 0, missed: 0 }],
      articles: [{ id: keys, title: 'Claves', published: true }, { id: draft, title: 'Invitar', published: false }, { id: enter, title: 'Entrar', published: true }],
      answered: 0, passed: 0, updatedAt: clock.now(), updatedBy: { agentId: EDITH, displayName: 'Edith Paz' },
    });
    expect(exams.outbox.map(({ type, payload }) => [type, payload])).toEqual([[EXAM_CHANGED, { courseId, productId: PRODUCT, enabled: true, number: 1 }]]);
  });

  it('says whether passing it gives a certificate, which only that of an article does (ADR-0170 §7)', async () => {
    const articleId = await article('Entrar');
    const courseId = await course([articleId]);
    await saved('ARTICLE', articleId, 0, { certificate: true });
    await saved('COURSE', courseId, 0, { certificate: true, questions: [choice(articleId)] });
    const gives = async (kind: ExamKind, examId: string) => expectOk(await get.execute({ actor: editor, kind, id: examId })).certificate;
    expect([await gives('ARTICLE', articleId), await gives('COURSE', courseId)]).toEqual([true, false]);
  });

  it('gives a conflict to whoever changes what somebody else changed, and answers the same version when nothing changes', async () => {
    const articleId = await article('Entrar');
    await saved('ARTICLE', articleId);
    expectErr(await save.execute({ actor: editor, kind: 'ARTICLE', id: articleId, expectedVersion: 0, content: content({ passMark: 50 }) }), ConcurrencyError);
    expect(await saved('ARTICLE', articleId, 1)).toEqual({ version: 1 });
    expect(await saved('ARTICLE', articleId, 1, { passMark: 50 })).toEqual({ version: 2 });
    expect(exams.outbox).toHaveLength(2);
  });

  it('is refused with the field and the question that break a rule, and keeps nothing', async () => {
    const [enter, foreign] = [await article('Entrar'), await article('Ajeno')];
    const courseId = await course([enter]);
    const refused = async (questions: readonly WrittenQuestion[], enabled = true) => {
      const { field, reason, question } = expectErr(await save.execute({ actor: editor, kind: 'COURSE', id: courseId, expectedVersion: 0, content: content({ questions, enabled }) }), InvalidExamError);
      return [field, reason, question];
    };
    expect(await refused([choice(enter), statement()])).toEqual(['questions', 'REVIEW', 2]);
    expect(await refused([choice(enter), statement(foreign)])).toEqual(['questions', 'REVIEW', 2]); // it is not in the course
    expect(exams.outbox).toEqual([]);
  });

  it('is turned off, and written while it is off, though the article where a question is reviewed left the course', async () => {
    const [enter, keys] = [await article('Entrar'), await article('Claves')];
    const courseId = await course([enter, keys]);
    const questions = [choice(keys), statement(enter)];
    await saved('COURSE', courseId, 0, { questions });
    const written = (await courses.findById(courseId)).unwrap();
    const { content: before } = written.toSnapshot();
    expectOk(written.change({ ...before, articleIds: [enter] }, contexts().create({ actor: editor })));
    expectOk(await courses.save(written));

    const keeping = (enabled: boolean, expectedVersion: number, passMark = 80) => save.execute({ actor: editor, kind: 'COURSE', id: courseId, expectedVersion, content: content({ questions, enabled, passMark }) });
    const { field, reason, question } = expectErr(await keeping(true, 1, 50), InvalidExamError);
    expect([field, reason, question]).toEqual(['questions', 'REVIEW', 1]);
    expect(expectOk(await keeping(false, 1))).toEqual({ version: 2 });
    expect(expectOk(await keeping(false, 2, 50))).toEqual({ version: 3 });
    expect(expectErr(await keeping(true, 3), InvalidExamError).reason).toBe('REVIEW');
  });

  const readers: ReadonlyArray<readonly [string, ActorRef, boolean]> = [
    ['an author', dojo('AUTHOR'), true],
    ['a supervisor of Desk', desk('SUPERVISOR'), true],
    ['an editor of another product', dojo('EDITOR', OTHER_PRODUCT), false],
    ['a customer', customer, false],
  ];
  it.each(readers)('is neither read nor changed by %s', async (_name, actor, readsArticle) => {
    const articleId = await article('Entrar');
    const courseId = await course([articleId]);
    await saved('ARTICLE', articleId);
    for (const [kind, examId, refusal] of [['ARTICLE', articleId, readsArticle ? 'ARTICLE_NOT_ALLOWED' : 'ARTICLE_NOT_FOUND'], ['COURSE', courseId, 'COURSE_NOT_FOUND']] as const) {
      const reference = { actor, kind, id: examId };
      expect(expectErr(await get.execute(reference), DomainError).code).toBe(refusal);
      expect(expectErr(await save.execute({ ...reference, expectedVersion: 0, content: content({ passMark: 0 }) }), DomainError).code).toBe(refusal);
      expect(expectErr(await passers.execute(reference), DomainError).code).toBe(refusal);
    }
    expect(exams.outbox).toHaveLength(1);
  });

  it('is of an article or a course that exists', async () => {
    const articleId = await article('Entrar');
    for (const unknown of [EDITH, 'nada']) {
      expectErr(await get.execute({ actor: editor, kind: 'ARTICLE', id: unknown }), ArticleNotFoundError);
      expectErr(await save.execute({ actor: editor, kind: 'COURSE', id: unknown, expectedVersion: 0, content: content() }), CourseNotFoundError);
    }
    expectErr(await get.execute({ actor: editor, kind: 'COURSE', id: articleId }), CourseNotFoundError);
  });

  it('tells how many people took it, how many passed and how many missed each question, never who', async () => {
    const articleId = await article('Entrar');
    await saved('ARTICLE', articleId);
    const took = (contactId: string, attempt: number, missed: readonly string[]) =>
      attempts.record({ id: ids.next(), examId: articleId, contactId, productId: PRODUCT, attempt, number: 1, answeredAt: clock.now(), right: 2 - missed.length, total: 2, needed: 2, passed: missed.length === 0, missed });
    await took(ANA, 1, [Q1, Q2]);
    await took(ANA, 2, []);
    await took(BETO, 1, [Q1]);
    const view = expectOk(await get.execute({ actor: editor, kind: 'ARTICLE', id: articleId }));
    expect([view.answered, view.passed, view.questions.map(({ asked, missed }) => [asked, missed])]).toEqual([2, 1, [[2, 2], [2, 1]]]);
    for (const contactId of [ANA, BETO]) expect(JSON.stringify(view)).not.toContain(contactId);
    await saved('ARTICLE', articleId, 1, { questions: [choice(), { ...statement(), answer: true }] }); // the second question is another one now
    expect(expectOk(await get.execute({ actor: editor, kind: 'ARTICLE', id: articleId })).questions.map(({ asked, missed }) => [asked, missed])).toEqual([[2, 2], [0, 0]]);
  });

  it('tells who passed it by name and company, the last one first, a page at a time', async () => {
    const articleId = await article('Entrar');
    const courseId = await course([articleId]);
    for (const [contactId, examId] of [[ANA, articleId], [BETO, articleId], [ANA, courseId]] as const) {
      clock.advance({ minutes: 1 });
      await progress.pass({ id: ids.next(), contactId, productId: PRODUCT, examId, number: 1, at: clock.now() });
    }
    const at = (minute: number): Date => new Date(Date.UTC(2027, 0, 3, 12, minute));
    const first = expectOk(await passers.execute({ actor: editor, kind: 'ARTICLE', id: articleId.toUpperCase(), limit: 1 }));
    expect(first).toEqual({ total: 2, people: [{ contactId: BETO, name: 'Beto Sosa', company: null, completedAt: at(2), certificate: null }], nextCursor: expect.any(String) as unknown });
    expect(expectOk(await passers.execute({ actor: editor, kind: 'ARTICLE', id: articleId, limit: 1, cursor: first.nextCursor ?? '' })).people).toEqual([{ contactId: ANA, name: 'Ana Rivas', company: 'Constructora Uno', completedAt: at(1), certificate: null }]);
    const facts = { productId: PRODUCT, contactId: ANA, kind: 'COURSE' as const, subjectId: courseId, name: 'Ana Rivas', title: 'Primeros pasos', academyName: 'Academia', signature: null, examNumber: 1, earnedAt: at(3), earnedOn: '2027-01-03' };
    const certificate = expectOk(Certificate.issue(facts, contexts().create({ actor: customer })));
    expectOk(await certificates.save(certificate));
    expect(expectOk(await passers.execute({ actor: editor, kind: 'COURSE', id: courseId }))).toMatchObject({ total: 1, people: [{ contactId: ANA, completedAt: at(3), certificate: { id: certificate.id, issuedAt: at(3), annulment: null } }] });
    expectErr(await passers.execute({ actor: editor, kind: 'COURSE', id: courseId, cursor: 'nada' }), InvalidListQueryError);
  });

  it('says each question in other languages too, never again in that of its article or its course (ADR-0172 §6)', async () => {
    const enter = await article('Entrar');
    const english = { language: 'en', text: 'What goes up first?', options: [{ id: YES, text: 'The plan' }, { id: NO, text: 'The picture' }] } as const;
    for (const [kind, examId] of [['ARTICLE', enter], ['COURSE', await course([enter])]] as const) {
      const written = (translations: WrittenQuestion['translations']): WrittenExam => ({ enabled: true, passMark: 80, attemptsPerDay: 3, shuffled: false, certificate: false, questions: [{ ...choice(enter), translations }] });
      const version = expectOk(await save.execute({ actor: editor, kind, id: examId, expectedVersion: 0, content: written([english]) })).version;
      expect(expectOk(await get.execute({ actor: editor, kind, id: examId }))).toMatchObject({ language: 'es', questions: [{ translations: [{ ...english, outdated: false }] }] });
      const again = await save.execute({ actor: editor, kind, id: examId, expectedVersion: version, content: written([{ ...english, language: 'es' }]) });
      expect(expectErr(again, InvalidExamError)).toMatchObject({ field: 'questions', reason: 'INVALID', question: 1 });
    }
  });
});

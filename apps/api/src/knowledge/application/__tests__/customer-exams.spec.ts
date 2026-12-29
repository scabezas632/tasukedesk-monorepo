import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeKnowledgeCustomers } from '../../../../test/fakes/fake-knowledge-customers.js';
import { InMemoryArticleRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryExamAttemptStore } from '../../../../test/fakes/in-memory-exam-attempt.store.js';
import { InMemoryExamRepository } from '../../../../test/fakes/in-memory-exam.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { InMemoryCourseRepository } from '../../../../test/fakes/in-memory-course.repository.js';
import { InMemoryLearningPathRepository } from '../../../../test/fakes/in-memory-learning-path.repository.js';
import { InMemoryLearningProgressStore } from '../../../../test/fakes/in-memory-learning-progress.store.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { lengthsOf } from '../../../../test/support/article-lengths.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { Article } from '../../domain/article.js';
import { ExamAlreadyAnsweredError, ExamAttemptsExhaustedError, ExamChangedError, ExamNotFoundError, ExamRequiredError } from '../../domain/exam.errors.js';
import { Exam } from '../../domain/exam.js';
import type { ExamKind, WrittenExam, WrittenQuestion } from '../../domain/exam.js';
import { Course } from '../../domain/course.js';
import { LearningPath } from '../../domain/learning-path.js';
import { AnswerExam, GetCustomerExam } from '../customer-exams.js';
import { CompleteArticle, GetCustomerCourse, SettleCourses } from '../customer-courses.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [HELP, FOREIGN, GROUP, EDITH, ANA, BETO, Q1, Q2, YES, NO] = [id('aa'), id('ac'), id('b1'), id('e0'), id('e1'), id('e2'), id('c1'), id('c2'), id('d1'), id('d2')];

const customer = (contactId = ANA, productId = HELP): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });
const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, groupId: GROUP, companyScope: false };
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [{ productId: HELP, role: 'PRODUCT_ADMIN' }], teamIds: [] };

/** ADR-0170 §5, §6: the exam of an article or of a course, as a customer takes it. */
describe('the exam a customer takes', () => {
  let articles: InMemoryArticleRepository;
  let courses: InMemoryCourseRepository;
  let learningPaths: InMemoryLearningPathRepository;
  let exams: InMemoryExamRepository;
  let attempts: InMemoryExamAttemptStore;
  let progress: InMemoryLearningProgressStore;
  let settings: InMemoryKnowledgeSettingsRepository;
  let clock: FakeClock;
  let read: GetCustomerExam;
  let answer: AnswerExam;
  let complete: CompleteArticle;
  let page: GetCustomerCourse;
  let settle: SettleCourses;
  /** Who each product got to know by what they answered. */
  let known: string[];
  let readers: { markKnownIn: (contactId: string, productId: string) => Promise<void> };
  const ids = new FakeIdGenerator();
  const ctx = () => new DefaultDomainContextFactory(clock, ids).create({ actor: agent });

  beforeEach(() => {
    [articles, courses, exams] = [new InMemoryArticleRepository(), new InMemoryCourseRepository(), new InMemoryExamRepository()];
    [attempts, progress, settings] = [new InMemoryExamAttemptStore(), new InMemoryLearningProgressStore(), new InMemoryKnowledgeSettingsRepository()];
    learningPaths = new InMemoryLearningPathRepository();
    clock = new FakeClock(new Date('2027-01-03T12:00:00.000Z'));
    known = [];
    readers = { markKnownIn: (contactId, productId) => Promise.resolve(void known.push(`${contactId} in ${productId}`)) };
    const customers = new FakeKnowledgeCustomers({ productIds: [HELP], aliases: [] });
    const deps = { articles, lengths: lengthsOf(articles), courses, learningPaths, exams, attempts, progress, settings, appearances: { appearanceOf: () => Promise.resolve(DEFAULT_PUBLIC_PAGE_APPEARANCE) }, customers, clock, ids, readers, unitOfWork: new InMemoryUnitOfWork(), random: () => 0 };
    [read, answer, complete, page, settle] = [new GetCustomerExam(deps), new AnswerExam(deps), new CompleteArticle(deps), new GetCustomerCourse(deps), new SettleCourses(deps)];
  });

  const article = async (title: string, productId = HELP): Promise<string> => {
    const written = expectOk(Article.create({ productId, content: { title, summary: 's', text: 't', topicIds: [], language: 'es' } }, ctx()));
    expectOk(written.publish(ctx()));
    expectOk(await articles.save(written));
    return written.id;
  };
  const archive = async (articleId: string): Promise<void> => {
    const found = (await articles.findById(articleId)).unwrap();
    expectOk(found.archive(ctx()));
    expectOk(await articles.save(found));
  };
  const course = async (articleIds: readonly string[], productId = HELP, certificate = false): Promise<string> => {
    const written = expectOk(Course.create({ productId, content: { title: 'Primeros pasos', description: 'd', articleIds, certificate } }, ctx()));
    expectOk(written.publish(ctx()));
    expectOk(await courses.save(written));
    return written.id;
  };
  const path = async (courseIds: readonly string[]): Promise<string> => {
    const written = expectOk(LearningPath.create({ productId: HELP, content: { title: 'Ruta', description: 'd', courseIds, certificate: false } }, ctx()));
    expectOk(written.publish(ctx()));
    expectOk(await learningPaths.save(written));
    return written.id;
  };
  const pathsOf = async (contactId = ANA) => (await progress.of(contactId, [HELP])).learningPaths;
  const choice = (reviewArticleId: string | null = null, text = '¿Qué se sube primero?'): WrittenQuestion => ({
    id: Q1, kind: 'ONE', text, options: [{ id: YES, text: 'El plano', right: true }, { id: NO, text: 'La foto', right: false }], answer: null, reviewArticleId,
  });
  const statement = (reviewArticleId: string | null = null): WrittenQuestion => ({ id: Q2, kind: 'TRUE_FALSE', text: 'El libro se cierra solo.', options: [], answer: false, reviewArticleId });
  /** Writes the exam, or changes it. */
  const exam = async (kind: ExamKind, examId: string, overrides: Partial<WrittenExam> = {}, productId = HELP): Promise<void> => {
    const found = await exams.findById(examId);
    const written = found.isSome() ? found.unwrap() : Exam.initial({ kind, id: examId, productId });
    const review = kind === 'COURSE' ? ((await courses.findById(examId)).unwrap().articleIds[0] ?? null) : null;
    expectOk(written.change({ enabled: true, passMark: 100, attemptsPerDay: 3, shuffled: false, certificate: false, questions: [choice(review), statement(review)], ...overrides }, ctx()));
    expectOk(await exams.save(written));
  };
  const right = [{ questionId: Q1, chosen: [YES] }, { questionId: Q2, chosen: ['FALSE'] }];
  const half = [{ questionId: Q1, chosen: [YES] }, { questionId: Q2, chosen: ['TRUE'] }];
  const open = async (examId: string, actor: ActorRef = customer()) => expectOk(await read.execute({ actor, examId }));
  const send = (examId: string, attempt: number, answers = right, { actor = customer(), number = 1 } = {}) => answer.execute({ actor, examId, number, attempt, answers });
  const walked = async (courseId: string, actor: ActorRef = customer()) => {
    const { completedCount, finishedAt, exam: asked } = expectOk(await page.execute({ actor, courseId }));
    return [completedCount, finishedAt, asked?.passedAt ?? null];
  };
  const at = (minute: number): Date => new Date(Date.UTC(2027, 0, 3, 12, minute));

  it('says what it takes and what is left, and asks its questions without a hint of what is right', async () => {
    const enter = await article('Entrar');
    await exam('ARTICLE', enter, { passMark: 80 });
    const view = await open(enter.toUpperCase());
    expect(view).toEqual({
      id: enter,
      kind: 'ARTICLE',
      title: 'Entrar',
      language: 'es',
      number: 1,
      questionCount: 2,
      needed: 2,
      passedAt: null,
      hasCertificate: false,
      attempt: 1,
      attemptsPerDay: 3,
      attemptsLeft: 3,
      nextAttemptAt: null,
      questions: [
        { id: Q1, kind: 'ONE', text: '¿Qué se sube primero?', options: [{ id: YES, text: 'El plano' }, { id: NO, text: 'La foto' }] },
        { id: Q2, kind: 'TRUE_FALSE', text: 'El libro se cierra solo.', options: [] },
      ],
      last: null,
    });
    await exam('ARTICLE', enter, { shuffled: true });
    expect((await open(enter)).questions.map((question) => question.id)).toEqual([Q2, Q1]);
    expect(known).toEqual([]); // opening it leaves nothing of them
  });

  it('is not found while it is off, or when what it is of is not theirs to read', async () => {
    const [enter, silent, off, empty, foreign] = [await article('Entrar'), await article('Callado'), await article('Apagado'), await article('Vacío'), await article('Ajeno', FOREIGN)];
    const [mine, nothing, theirs] = [await course([enter]), await course([empty]), await course([foreign], FOREIGN)];
    await exam('ARTICLE', off, { enabled: false });
    await exam('ARTICLE', foreign, {}, FOREIGN);
    await exam('ARTICLE', empty);
    for (const courseId of [mine, nothing]) await exam('COURSE', courseId);
    await exam('COURSE', theirs, {}, FOREIGN);
    await archive(empty);
    for (const examId of [silent, off, foreign, empty, nothing, theirs, GROUP, 'nada']) {
      expectErr(await read.execute({ actor: customer(), examId }), ExamNotFoundError);
      expectErr(await send(examId, 1), ExamNotFoundError);
    }
    expectErr(await read.execute({ actor: agent, examId: mine }), ExamNotFoundError);
    expectErr(await send(mine, 1, right, { actor: agent }), ExamNotFoundError);
    expect([(await open(mine)).title, (await open(mine, ofGroup)).kind, known]).toEqual(['Primeros pasos', 'COURSE', []]);
  });

  describe('passed', () => {
    it('completes the article in every course that has it, and finishes the ones where nothing is left', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const [one, both] = [await course([enter]), await course([enter, keys])];
      await exam('ARTICLE', enter);
      clock.advance({ minutes: 1 });
      expect(expectOk(await send(enter, 1))).toMatchObject({ passedAt: at(1), questions: [], attempt: 2, last: { answeredAt: at(1), right: 2, total: 2, needed: 2, passed: true, missed: [] } });
      const { articles: completed, exams: passed } = await progress.of(ANA, [HELP]);
      expect([completed, passed]).toEqual([new Map([[enter, { number: 1, language: 'es', completedAt: at(1) }]]), new Map([[enter, { number: 1, language: 'es', passedAt: at(1) }]])]);
      expect([await walked(one), await walked(both)]).toEqual([[1, at(1), null], [1, null, null]]);
      expect([known, await progress.finishersByCourse(HELP)]).toEqual([[`${ANA} in ${HELP}`], new Map([[one, 1]])]);
    });

    it('finishes its course once its articles are completed too, in any order', async () => {
      const enter = await article('Entrar');
      const courseId = await course([enter]);
      await exam('COURSE', courseId);
      expectOk(await complete.execute({ actor: customer(BETO), articleId: enter, number: 1 }));
      expect(await walked(courseId, customer(BETO))).toEqual([1, null, null]);
      clock.advance({ minutes: 1 });
      expectOk(await send(courseId, 1, right, { actor: customer(BETO) }));
      expect(await walked(courseId, customer(BETO))).toEqual([1, at(1), at(1)]);
      expectOk(await send(courseId, 1));
      expect(await walked(courseId)).toEqual([0, null, at(1)]);
      clock.advance({ minutes: 1 });
      expectOk(await complete.execute({ actor: customer(), articleId: enter, number: 1 }));
      expect([await walked(courseId), await progress.finishersByCourse(HELP)]).toEqual([[1, at(2), at(1)], new Map([[courseId, 2]])]);
    });

    it('says whether there is a certificate of it by now: at the end of a course, once the course is finished (ADR-0170 §7)', async () => {
      const current = await settings.of(HELP);
      expectOk(current.change({ academyName: 'Academia' }, ctx()));
      expectOk(await settings.save(current));
      const [enter, keys, plain] = [await article('Entrar'), await article('Claves'), await article('Sin certificado')];
      const courseId = await course([keys], HELP, true);
      await exam('ARTICLE', enter, { certificate: true });
      await exam('ARTICLE', plain);
      await exam('COURSE', courseId);
      expect((await open(enter)).hasCertificate).toBe(false); // they did not pass it yet
      const sent = [];
      for (const examId of [enter, plain, courseId]) sent.push(expectOk(await send(examId, 1)).hasCertificate);
      expect(sent).toEqual([true, false, false]); // the course has an article left
      expectOk(await complete.execute({ actor: customer(), articleId: keys, number: 1 }));
      expect((await open(courseId)).hasCertificate).toBe(true);
    });

    it('finishes the paths its course was the last step of: that of the course, and that of an article (ADR-0177 §3)', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const [ofCourse, ofArticle] = [await course([enter]), await course([keys])];
      await exam('COURSE', ofCourse);
      await exam('ARTICLE', keys);
      const [first, second] = [await path([ofCourse]), await path([ofArticle])];
      expectOk(await complete.execute({ actor: customer(), articleId: enter, number: 1 }));
      expect(await pathsOf()).toEqual(new Map());
      clock.advance({ minutes: 1 });
      expectOk(await send(ofCourse, 1));
      expect(await pathsOf()).toEqual(new Map([[first, at(1)]]));
      expectOk(await send(keys, 1));
      expect(await pathsOf()).toEqual(new Map([[first, at(1)], [second, at(1)]]));
    });

    it('finishes the path once the exam of its course is turned off', async () => {
      const enter = await article('Entrar');
      const courseId = await course([enter]);
      await exam('COURSE', courseId);
      const learningPathId = await path([courseId]);
      expectOk(await complete.execute({ actor: customer(), articleId: enter, number: 1 }));
      await exam('COURSE', courseId, { enabled: false });
      await settle.execute({ courseId, productId: HELP, at: clock.now() });
      expect(await pathsOf()).toEqual(new Map([[learningPathId, at(0)]]));
    });

    it('is not asked of a path, which has none', async () => {
      const learningPathId = await path([await course([await article('Entrar')])]);
      expectErr(await read.execute({ actor: customer(), examId: learningPathId }), ExamNotFoundError);
    });

    it('stays passed when the exam changes, and is not taken again', async () => {
      const enter = await article('Entrar');
      await exam('ARTICLE', enter);
      expectOk(await send(enter, 1));
      await exam('ARTICLE', enter, { questions: [choice(null, '¿Y ahora?')] });
      expect(await open(enter)).toMatchObject({ number: 2, passedAt: at(0), questions: [] });
      for (const number of [1, 2]) expectErr(await send(enter, 2, right, { number }), ExamAlreadyAnsweredError);
    });

    it('is asked for by nobody once it is off: a course ends for whoever had completed the rest', async () => {
      const enter = await article('Entrar');
      const courseId = await course([enter]);
      await exam('COURSE', courseId);
      expectOk(await complete.execute({ actor: customer(), articleId: enter, number: 1 }));
      await settle.execute({ productId: HELP, courseId, at: at(5) });
      expect(await progress.finishersByCourse(HELP)).toEqual(new Map());
      await exam('COURSE', courseId, { enabled: false });
      await settle.execute({ productId: HELP, courseId, at: at(9) });
      expect([await walked(courseId), (await progress.of(ANA, [HELP])).courses]).toEqual([[1, at(9), null], new Map([[courseId, at(9)]])]);
    });
  });

  describe('missed', () => {
    it('says how many were right and which were not, each with where to review it while they read it', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const courseId = await course([enter, keys]);
      await exam('COURSE', courseId, { questions: [choice(enter), statement(keys)] });
      expect(expectOk(await send(courseId, 1, half))).toMatchObject({
        passedAt: null, attempt: 2, attemptsLeft: 2, nextAttemptAt: null,
        last: { answeredAt: at(0), right: 1, total: 2, needed: 2, passed: false, missed: [{ text: 'El libro se cierra solo.', article: { id: keys, title: 'Claves' } }] },
      });
      await archive(keys);
      expect((await open(courseId)).last?.missed).toEqual([{ text: 'El libro se cierra solo.', article: null }]);
      expect([(await progress.of(ANA, [HELP])).exams, (await open(courseId, customer(BETO))).last]).toEqual([new Map(), null]);
    });

    it('is reviewed, in an article, in that article', async () => {
      const enter = await article('Entrar');
      await exam('ARTICLE', enter);
      expect(expectOk(await send(enter, 1, [])).last?.missed.map((missed) => missed.article)).toEqual([{ id: enter, title: 'Entrar' }, { id: enter, title: 'Entrar' }]);
    });

    it('names no question that is asked another way since', async () => {
      const enter = await article('Entrar');
      await exam('ARTICLE', enter);
      expectOk(await send(enter, 1, []));
      await exam('ARTICLE', enter, { questions: [choice(null, '¿Y ahora?'), statement()] });
      expect((await open(enter)).last).toMatchObject({ right: 0, total: 2, missed: [{ text: 'El libro se cierra solo.' }] });
    });
  });

  describe('its attempts', () => {
    it('are as many a day as it says, each for the 24 hours after it', async () => {
      const enter = await article('Entrar');
      await exam('ARTICLE', enter, { attemptsPerDay: 2 });
      expectOk(await send(enter, 1, half));
      clock.advance({ minutes: 10 });
      const tomorrow = new Date('2027-01-04T12:00:00.000Z');
      expect(expectOk(await send(enter, 2, half))).toMatchObject({ attempt: 3, attemptsLeft: 0, nextAttemptAt: tomorrow, questions: [] });
      expectErr(await send(enter, 3), ExamAttemptsExhaustedError);
      expect(await attempts.lastOf(enter, ANA)).toHaveLength(2);
      clock.advance({ minutes: 24 * 60 - 10 });
      expect(await open(enter)).toMatchObject({ attempt: 3, attemptsLeft: 1, nextAttemptAt: null, questions: [{ id: Q1 }, { id: Q2 }] });
      expectOk(await send(enter, 3));
    });

    it('are spent once, whichever tab sent it first', async () => {
      const enter = await article('Entrar');
      await exam('ARTICLE', enter);
      expectOk(await send(enter, 1, half));
      expectErr(await send(enter, 1), ExamAlreadyAnsweredError);
      attempts.lastOf = () => Promise.resolve([]); // the other tab answered after this one looked
      expectErr(await send(enter, 1), ExamAlreadyAnsweredError);
      expect((await progress.of(ANA, [HELP])).exams).toEqual(new Map());
    });

    it('are not spent on an exam that is another one by now, nor by one that is not the next', async () => {
      const enter = await article('Entrar');
      await exam('ARTICLE', enter);
      await exam('ARTICLE', enter, { passMark: 50 });
      expectErr(await send(enter, 1, right, { number: 1 }), ExamChangedError);
      expectErr(await send(enter, 2, right, { number: 2 }), ExamChangedError); // what was kept of them was erased since they opened it
      expect([await attempts.lastOf(enter, ANA), known]).toEqual([[], []]);
      expectOk(await send(enter, 1, half, { number: 2 }));
    });

    it('are kept of nobody their product does not know, nor with what they chose', async () => {
      const enter = await article('Entrar');
      await exam('ARTICLE', enter);
      expectOk(await send(enter, 1, half, { actor: ofGroup }));
      expect([known, await attempts.lastOf(enter, ANA)]).toEqual([
        [`${ANA} in ${HELP}`],
        [{ examId: enter, contactId: ANA, productId: HELP, attempt: 1, number: 1, answeredAt: at(0), right: 1, total: 2, needed: 2, passed: false, missed: [Q2] }],
      ]);
      readers.markKnownIn = () => Promise.reject(new Error('The contacts are down'));
      await expect(send(enter, 1, right, { actor: customer(BETO) })).rejects.toThrow('The contacts are down');
      expect(await attempts.lastOf(enter, BETO)).toEqual([]);
    });
  });

  describe('of an article, against «Marcar como leído»', () => {
    it('is what completes it, except for who had completed it before', async () => {
      const enter = await article('Entrar');
      expectOk(await complete.execute({ actor: customer(BETO), articleId: enter, number: 1 }));
      await exam('ARTICLE', enter);
      expectErr(await complete.execute({ actor: customer(), articleId: enter, number: 1 }), ExamRequiredError);
      expect([(await progress.of(ANA, [HELP])).articles.size, known]).toEqual([0, [`${BETO} in ${HELP}`]]);
      expectOk(await complete.execute({ actor: customer(BETO), articleId: enter, number: 1 }));
      expect(expectOk(await send(enter, 1, right, { actor: customer(BETO) })).passedAt).toEqual(at(0)); // and they may take it
      await exam('ARTICLE', enter, { enabled: false });
      expectOk(await complete.execute({ actor: customer(), articleId: enter, number: 1 }));
    });
  });

  /** ADR-0172 §5, §6. */
  describe('in several languages', () => {
    const plan = { language: 'en', text: 'What goes up first?', options: [{ id: YES, text: 'The plan' }, { id: NO, text: 'The picture' }] } as const;
    const book = { language: 'en', text: 'The book closes by itself.', options: [] } as const;
    const inBoth = (review: string | null = null): readonly WrittenQuestion[] => [{ ...choice(review), translations: [plan] }, { ...statement(review), translations: [book] }];
    const translate = async (articleId: string, title: string): Promise<void> => {
      const found = (await articles.findById(articleId)).unwrap();
      expectOk(found.saveTranslation('en', { title, summary: 's', text: 't' }, ctx()));
      expectOk(found.publishTranslation('en', { original: 1 }, ctx()));
      expectOk(await articles.save(found));
    };
    const inEnglish = async (examId: string) => expectOk(await read.execute({ actor: customer(), examId, language: 'en' }));
    const words = ({ title, language, questions }: Awaited<ReturnType<typeof inEnglish>>) => [title, language, questions.map(({ text }) => text)];
    const spanish = ['¿Qué se sube primero?', 'El libro se cierra solo.'];

    it('is asked in that of the article once it is all said in it, and whole in the original until then', async () => {
      const [enter, untranslated] = [await article('Entrar'), await article('Claves')];
      await translate(enter, 'Sign in');
      await exam('ARTICLE', enter, { questions: [{ ...choice(), translations: [plan] }, statement()] });
      expect(words(await inEnglish(enter))).toEqual(['Sign in', 'es', spanish]);
      await exam('ARTICLE', enter, { questions: inBoth() });
      expect(words(await inEnglish(enter))).toEqual(['Sign in', 'en', [plan.text, book.text]]);
      expect(words(await open(enter))).toEqual(['Entrar', 'es', spanish]);
      await exam('ARTICLE', untranslated, { questions: inBoth() });
      expect(words(await inEnglish(untranslated))).toEqual(['Claves', 'es', spanish]); // they read the article in Spanish too
    });

    it('at the end of a course goes by that of the customer', async () => {
      const enter = await article('Entrar');
      const courseId = await course([enter]);
      await exam('COURSE', courseId, { questions: inBoth(enter) });
      expect(words(await inEnglish(courseId))).toEqual(['Primeros pasos', 'en', [plan.text, book.text]]);
    });

    it('has the same attempts and the same right answers in each, and says what was missed in the one they read', async () => {
      const enter = await article('Entrar');
      await translate(enter, 'Sign in');
      await exam('ARTICLE', enter, { questions: inBoth() });
      expect(expectOk(await send(enter, 1, half)).attemptsLeft).toBe(2);
      const again = await inEnglish(enter);
      expect([again.attempt, again.attemptsLeft, again.last?.missed]).toEqual([2, 2, [{ text: book.text, article: { id: enter, title: 'Sign in' } }]]);
      expect(expectOk(await answer.execute({ actor: customer(), examId: enter, number: 1, attempt: 2, language: 'en', answers: right })).passedAt).toEqual(clock.now());
      const did = await progress.of(ANA, [HELP]);
      expect([did.exams.get(enter)?.language, did.articles.get(enter)]).toEqual(['en', { number: 2, language: 'en', completedAt: clock.now() }]);
      expectErr(await send(enter, 3), ExamAlreadyAnsweredError); // passed in one, passed in all
    });

    it('is passed in the original when that is what they read', async () => {
      const enter = await article('Entrar');
      await exam('ARTICLE', enter);
      expectOk(await answer.execute({ actor: customer(), examId: enter, number: 1, attempt: 1, language: 'en', answers: right }));
      const did = await progress.of(ANA, [HELP]);
      expect([did.exams.get(enter)?.language, did.articles.get(enter)?.language]).toEqual(['es', 'es']);
    });
  });
});

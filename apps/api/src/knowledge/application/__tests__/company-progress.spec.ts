import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeKnowledgeCustomers } from '../../../../test/fakes/fake-knowledge-customers.js';
import { InMemoryArticleRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryExamRepository } from '../../../../test/fakes/in-memory-exam.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { InMemoryLearningPathRepository } from '../../../../test/fakes/in-memory-learning-path.repository.js';
import { InMemoryCourseRepository } from '../../../../test/fakes/in-memory-course.repository.js';
import { InMemoryLearningProgressStore } from '../../../../test/fakes/in-memory-learning-progress.store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { Article } from '../../domain/article.js';
import { CompanyPersonNotFoundError, CompanyProgressNotAllowedError, CompanySubjectNotFoundError } from '../../domain/company-progress.errors.js';
import { Course } from '../../domain/course.js';
import { LearningPath } from '../../domain/learning-path.js';
import { GetCompanyPerson, GetCompanySubject, ListCompanyPeople, ListCompanySubjects } from '../company-progress.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [HELP, BILLING, GROUP, EDITH] = [id('aa'), id('ab'), id('b1'), id('e0')];
const [ANA, BETO, CARLA, DANI, EVA] = [id('e1'), id('e2'), id('e3'), id('e4'), id('e5')];

const follower = (overrides: { readonly contactId?: string; readonly companyScope?: boolean } = {}): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: HELP, companyScope: true, ...overrides });
const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, groupId: GROUP, companyScope: true };
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [{ productId: HELP, role: 'PRODUCT_ADMIN' }], teamIds: [] };
const day = (date: number): Date => new Date(Date.UTC(2027, 0, date));

/** ADR-0170 §10: «Las empresas ven el avance de su gente». */
describe('the progress of a company', () => {
  let articles: InMemoryArticleRepository;
  let courses: InMemoryCourseRepository;
  let learningPaths: InMemoryLearningPathRepository;
  let progress: InMemoryLearningProgressStore;
  let settings: InMemoryKnowledgeSettingsRepository;
  /** Who belongs to the company of whoever asks, as the contacts name them now. */
  let company: Map<string, string>;
  let list: ListCompanyPeople;
  let person: GetCompanyPerson;
  let subjects: ListCompanySubjects;
  let subject: GetCompanySubject;
  let enter: string;
  let pay: string;
  let start: string;
  const ids = new FakeIdGenerator();
  const ctx = () => new DefaultDomainContextFactory(new FakeClock(day(1)), ids).create({ actor: agent });

  const published = async (title: string, productId = HELP): Promise<string> => {
    const article = expectOk(Article.create({ productId, content: { title, summary: 's', text: 'Los pasos.', topicIds: [], language: 'es' } }, ctx()));
    expectOk(article.publish(ctx()));
    expectOk(await articles.save(article));
    return article.id;
  };
  const turn = async (productId: string, showsCompanyProgress: boolean): Promise<void> => {
    const current = await settings.of(productId);
    expectOk(current.change({ showsCompanyProgress }, ctx()));
    expectOk(await settings.save(current));
  };
  const complete = (contactId: string, articleId: string, date: number, productId = HELP): Promise<void> => progress.complete({ id: ids.next(), contactId, productId, articleId, number: 1, at: day(date) });
  const pass = (contactId: string, examId: string, date: number, productId = HELP): Promise<void> => progress.pass({ id: ids.next(), contactId, productId, examId, number: 1, at: day(date) });
  const people = async (page: { readonly limit?: number; readonly cursor?: string } = {}, actor = follower()) => expectOk(await list.execute({ actor, ...page }));
  const names = async (page: { readonly limit?: number; readonly cursor?: string } = {}) => (await people(page)).people.map(({ name }) => name);

  beforeEach(async () => {
    [articles, courses, progress, settings] = [new InMemoryArticleRepository(), new InMemoryCourseRepository(), new InMemoryLearningProgressStore(), new InMemoryKnowledgeSettingsRepository()];
    company = new Map([[ANA, 'Ana Rivas'], [BETO, 'Beto Díaz'], [CARLA, 'Carla Núñez'], [DANI, 'Dani Soto']]);
    learningPaths = new InMemoryLearningPathRepository();
    const deps = {
      learningPaths,
      articles,
      courses,
      progress,
      settings,
      exams: new InMemoryExamRepository(),
      customers: new FakeKnowledgeCustomers({ productIds: [HELP, BILLING], aliases: [] }),
      people: { colleaguesOf: (contactId: string) => Promise.resolve<ReadonlyMap<string, string>>(company.has(contactId) ? company : new Map()) },
    };
    [list, person, subjects, subject] = [new ListCompanyPeople(deps), new GetCompanyPerson(deps), new ListCompanySubjects(deps), new GetCompanySubject(deps)];
    [enter, pay] = [await published('Entrar'), await published('Pagar', BILLING)];
    const course = expectOk(Course.create({ productId: HELP, content: { title: 'Primeros pasos', description: 'd', articleIds: [enter], certificate: false } }, ctx()));
    expectOk(course.publish(ctx()));
    expectOk(await courses.save(course));
    start = course.id;
    await turn(HELP, true);
  });

  it('tells of each article in the language of whoever asks, or else in the original one (ADR-0172 §2)', async () => {
    const article = (await articles.findById(enter)).unwrap();
    expectOk(article.saveTranslation('en', { title: 'Sign in', summary: 's', text: 'The steps.' }, ctx()));
    expectOk(article.publishTranslation('en', { original: 1 }, ctx()));
    expectOk(await articles.save(article));
    await complete(BETO, enter, 3);
    const titles = async (language?: 'es' | 'en') => [
      expectOk(await person.execute({ actor: follower(), personId: BETO, language })).articles[0]?.title,
      expectOk(await subjects.execute({ actor: follower(), language })).find(({ id: of }) => of === enter)?.title,
      expectOk(await subject.execute({ actor: follower(), subjectId: enter, language })).title,
    ];
    expect(await titles('en')).toEqual(['Sign in', 'Sign in', 'Sign in']);
    for (const language of ['es', undefined] as const) expect(await titles(language)).toEqual(['Entrar', 'Entrar', 'Entrar']);
  });

  describe('tells of the paths of courses too (ADR-0177 §3)', () => {
    let route: string;
    beforeEach(async () => {
      const path = expectOk(LearningPath.create({ productId: HELP, content: { title: 'Ruta', description: 'd', courseIds: [start], certificate: false, translations: [{ language: 'en', title: 'Path', description: 'd' }] } }, ctx()));
      expectOk(path.publish(ctx()));
      expectOk(await learningPaths.save(path));
      route = path.id;
    });
    const finish = async (contactId: string, date: number): Promise<void> => {
      await complete(contactId, enter, date);
      await progress.finish({ contactId, productId: HELP, courseId: start, articleIds: [enter], at: day(date) });
      await progress.finishPath({ contactId, productId: HELP, learningPathId: route, courseIds: [start] });
    };

    it('who finished one, when, and how many each did; first among what was done', async () => {
      await finish(BETO, 3);
      await complete(CARLA, pay, 4, BILLING);
      expect((await people()).people).toEqual([{ id: BETO, name: 'Beto Díaz', learningPathCount: 1, courseCount: 1, articleCount: 1, examCount: 0, lastAt: day(3) }]);
      expect(expectOk(await person.execute({ actor: follower(), personId: BETO, language: 'en' })).learningPaths).toEqual([{ id: route, title: 'Path', completedAt: day(3), passedAt: null }]);
      expect(expectOk(await subjects.execute({ actor: follower() })).map(({ kind, id: of }) => [kind, of])).toEqual([['PATH', route], ['COURSE', start], ['ARTICLE', enter]]);
      expect(expectOk(await subject.execute({ actor: follower(), subjectId: route }))).toMatchObject({ kind: 'PATH', title: 'Ruta', completedCount: 1, passedCount: 0, lastAt: day(3), people: [{ id: BETO, completedAt: day(3), passedAt: null }] });
    });

    it('never who is half way: a path is told of once its last course is done', async () => {
      const keys = await published('Claves');
      const second = expectOk(Course.create({ productId: HELP, content: { title: 'Claves', description: 'd', articleIds: [keys], certificate: false } }, ctx()));
      expectOk(second.publish(ctx()));
      expectOk(await courses.save(second));
      const path = (await learningPaths.findById(route)).unwrap();
      expectOk(path.change({ title: 'Ruta', description: 'd', courseIds: [start, second.id], certificate: false }, ctx()));
      expectOk(await learningPaths.save(path));
      await complete(BETO, enter, 3);
      const told = async () => [expectOk(await person.execute({ actor: follower(), personId: BETO })).learningPaths, (await people()).people[0]?.learningPathCount, expectOk(await subjects.execute({ actor: follower() })).filter(({ kind }) => kind === 'PATH').length];
      expect(await told()).toEqual([[], 0, 0]);
      await complete(BETO, keys, 5);
      expect(await told()).toEqual([[{ id: route, title: 'Ruta', completedAt: day(5), passedAt: null }], 1, 1]);
    });

    it('never one that is not seen any more', async () => {
      const found = (await courses.findById(start)).unwrap();
      expectOk(found.archive(ctx()));
      expectOk(await courses.save(found));
      await finish(CARLA, 4);
      expect(expectOk(await person.execute({ actor: follower(), personId: CARLA })).learningPaths).toEqual([]);
      expectErr(await subject.execute({ actor: follower(), subjectId: route }), CompanySubjectNotFoundError);
    });
  });

  describe('is shown', () => {
    it.each<[string, ActorRef]>([
      ['somebody whose product does not say that they follow it', follower({ companyScope: false })],
      ['an agent, whatever their role', agent],
    ])('to nobody else: %s', async (_name, actor) => {
      await complete(BETO, enter, 3);
      expectErr(await list.execute({ actor }), CompanyProgressNotAllowedError);
      expectErr(await person.execute({ actor, personId: BETO }), CompanyProgressNotAllowedError);
      expectErr(await subjects.execute({ actor }), CompanyProgressNotAllowedError);
      expectErr(await subject.execute({ actor, subjectId: enter }), CompanyProgressNotAllowedError);
    });

    it('where the product turned it on, and no longer once it turns it off', async () => {
      await complete(BETO, enter, 3);
      expect(await names()).toEqual(['Beto Díaz']);
      await turn(HELP, false);
      expectErr(await list.execute({ actor: follower() }), CompanyProgressNotAllowedError);
      expectErr(await person.execute({ actor: follower(), personId: BETO }), CompanyProgressNotAllowedError);
      expectErr(await subjects.execute({ actor: follower() }), CompanyProgressNotAllowedError);
      expectErr(await subject.execute({ actor: follower(), subjectId: enter }), CompanyProgressNotAllowedError);
    });

    it('with the token of a group, of its products that turned it on', async () => {
      await complete(BETO, enter, 3);
      await complete(CARLA, pay, 4, BILLING);
      expect((await people({}, ofGroup)).people.map(({ name }) => name)).toEqual(['Beto Díaz']);
      await turn(BILLING, true);
      expect((await people({}, ofGroup)).people.map(({ name }) => name)).toEqual(['Beto Díaz', 'Carla Núñez']);
      await turn(HELP, false);
      expect((await people({}, ofGroup)).people.map(({ name }) => name)).toEqual(['Carla Núñez']);
      await turn(BILLING, false);
      expectErr(await list.execute({ actor: ofGroup }), CompanyProgressNotAllowedError);
    });

    it('empty to whoever belongs to no company now', async () => {
      await complete(EVA, enter, 3);
      expect(await people({}, follower({ contactId: EVA }))).toEqual({ total: 0, people: [], nextCursor: null });
      expectErr(await person.execute({ actor: follower({ contactId: EVA }), personId: EVA }), CompanyPersonNotFoundError);
      expect(expectOk(await subjects.execute({ actor: follower({ contactId: EVA }) }))).toEqual([]);
      expectErr(await subject.execute({ actor: follower({ contactId: EVA }), subjectId: enter }), CompanySubjectNotFoundError);
    });
  });

  describe('by person', () => {
    it('is everybody who completed or passed something, whoever asks included, with how much and the last day', async () => {
      await complete(ANA, enter, 3); // which is all the course has
      await pass(BETO, start, 5);
      await complete(CARLA, pay, 6, BILLING); // of a product that is not the one of the token
      await complete(EVA, enter, 7); // of another company
      expect(await people()).toEqual({
        total: 2,
        people: [
          { id: ANA, name: 'Ana Rivas', learningPathCount: 0, courseCount: 1, articleCount: 1, examCount: 0, lastAt: day(3) },
          { id: BETO, name: 'Beto Díaz', learningPathCount: 0, courseCount: 0, articleCount: 0, examCount: 1, lastAt: day(5) },
        ],
        nextCursor: null,
      });
    });

    it('is of who belongs to the company now', async () => {
      for (const contactId of [ANA, BETO]) await complete(contactId, enter, 3);
      company.delete(BETO);
      expect(await names()).toEqual(['Ana Rivas']);
      expectErr(await person.execute({ actor: follower(), personId: BETO }), CompanyPersonNotFoundError);
    });

    it('is in the order of a list of people, with whoever has no name to show at the end', async () => {
      company = new Map([[CARLA, 'zoe álvarez'], [BETO, 'Álvaro Paz'], [ANA, 'ana@acme.example.com'], [DANI, 'Beto Díaz']]);
      for (const contactId of company.keys()) await complete(contactId, enter, 3);
      expect(await names()).toEqual(['Álvaro Paz', 'Beto Díaz', 'zoe álvarez', null]);
      expect(expectOk(await person.execute({ actor: follower(), personId: ANA })).name).toBeNull();
    });

    it('comes a page at a time', async () => {
      for (const contactId of company.keys()) await complete(contactId, enter, 3);
      const first = await people({ limit: 3 });
      expect([first.total, first.people.map(({ name }) => name)]).toEqual([4, ['Ana Rivas', 'Beto Díaz', 'Carla Núñez']]);
      expect(await people({ limit: 3, cursor: first.nextCursor ?? '' })).toMatchObject({ total: 4, people: [{ name: 'Dani Soto' }], nextCursor: null });
      expect((await people({ limit: 4 })).nextCursor).toBeNull();
    });

    it('goes on where it was although somebody came between two pages, and from the start when whoever the page ended with left: nobody is missed', async () => {
      for (const contactId of company.keys()) await complete(contactId, enter, 3);
      const cursor = (await people({ limit: 2 })).nextCursor ?? '';
      company = new Map([[EVA, 'Aldo Vera'], ...company]);
      await complete(EVA, enter, 3);
      expect(await names({ limit: 2, cursor })).toEqual(['Carla Núñez', 'Dani Soto']);
      company.delete(BETO);
      expect(await names({ limit: 2, cursor })).toEqual(['Aldo Vera', 'Ana Rivas']);
    });

    it('names nobody in the address of the next page', async () => {
      for (const contactId of company.keys()) await complete(contactId, enter, 3);
      const cursor = (await people({ limit: 2 })).nextCursor ?? '';
      expect(Buffer.from(cursor, 'base64url').toString('utf8')).not.toMatch(/beto|díaz/i);
    });

    it.each([['limit', { limit: 0 }], ['limit', { limit: 101 }], ['cursor', { cursor: 'nada' }], ['cursor', { cursor: Buffer.from('[1]').toString('base64url') }]] as const)('refuses a page nobody could ask for: %s', async (field, page) => {
      expect(expectErr(await list.execute({ actor: follower(), ...page }), InvalidListQueryError)).toMatchObject({ field });
    });
  });

  describe('of one person', () => {
    it('is what they completed and passed, and when, of the products that show it', async () => {
      await complete(BETO, enter, 3);
      await pass(BETO, start, 5);
      await complete(BETO, pay, 6, BILLING);
      expect(expectOk(await person.execute({ actor: follower(), personId: BETO.toUpperCase() }))).toEqual({
        id: BETO,
        name: 'Beto Díaz',
        learningPaths: [],
        courses: [{ id: start, title: 'Primeros pasos', completedAt: day(3), passedAt: day(5) }],
        articles: [{ id: enter, title: 'Entrar', completedAt: day(3), passedAt: null }],
      });
    });

    it('is the same not found for somebody of another company, for who did nothing and for what is no person', async () => {
      await complete(EVA, enter, 3);
      await complete(CARLA, pay, 3, BILLING);
      for (const personId of [EVA, DANI, CARLA, id('ff'), 'nada', '']) expectErr(await person.execute({ actor: follower(), personId }), CompanyPersonNotFoundError);
    });
  });

  describe('by course and by article', () => {
    const did = async (actor = follower()) => expectOk(await subjects.execute({ actor }));
    const who = async (subjectId: string, page: { readonly limit?: number; readonly cursor?: string } = {}, actor = follower()) => expectOk(await subject.execute({ actor, subjectId, ...page }));

    it('is what somebody of the company completed or passed, with how many of them did and the last day', async () => {
      await complete(ANA, enter, 3); // which is all the course has
      await complete(BETO, enter, 4);
      await pass(CARLA, start, 6);
      await complete(EVA, enter, 7); // of another company
      expect(await did()).toEqual([
        { kind: 'COURSE', id: start, title: 'Primeros pasos', completedCount: 2, passedCount: 1, lastAt: day(6) },
        { kind: 'ARTICLE', id: enter, title: 'Entrar', completedCount: 2, passedCount: 0, lastAt: day(4) },
      ]);
    });

    it('is of the products that show it', async () => {
      await complete(BETO, enter, 3);
      await complete(BETO, pay, 4, BILLING);
      expect((await did(ofGroup)).map(({ title }) => title)).toEqual(['Primeros pasos', 'Entrar']);
      expectErr(await subject.execute({ actor: ofGroup, subjectId: pay }), CompanySubjectNotFoundError);
      await turn(BILLING, true);
      expect((await did(ofGroup)).map(({ title }) => title)).toEqual(['Primeros pasos', 'Entrar', 'Pagar']);
      expect((await who(pay, {}, ofGroup)).people.map(({ name }) => name)).toEqual(['Beto Díaz']);
    });

    it('of one of them is who completed it or passed its exam, and when, by name, with whoever has no name to show at the end', async () => {
      company = new Map([[CARLA, 'carla@acme.example.com'], [BETO, 'Beto Díaz'], [ANA, 'Ana Rivas'], [DANI, 'Dani Soto']]);
      await complete(BETO, enter, 4);
      await complete(ANA, enter, 3);
      await pass(ANA, start, 9);
      await pass(CARLA, start, 6);
      expect(await who(start.toUpperCase())).toEqual({
        kind: 'COURSE',
        id: start,
        title: 'Primeros pasos',
        completedCount: 2,
        passedCount: 2,
        lastAt: day(9),
        people: [
          { id: ANA, name: 'Ana Rivas', completedAt: day(3), passedAt: day(9) },
          { id: BETO, name: 'Beto Díaz', completedAt: day(4), passedAt: null },
          { id: CARLA, name: null, completedAt: null, passedAt: day(6) },
        ],
        nextCursor: null,
      });
      expect((await who(enter)).people.map(({ name }) => name)).toEqual(['Ana Rivas', 'Beto Díaz']);
    });

    it('comes a page of people at a time, and counts them all', async () => {
      for (const contactId of company.keys()) await complete(contactId, enter, 3);
      const first = await who(enter, { limit: 3 });
      expect([first.completedCount, first.people.map(({ name }) => name)]).toEqual([4, ['Ana Rivas', 'Beto Díaz', 'Carla Núñez']]);
      expect(await who(enter, { limit: 3, cursor: first.nextCursor ?? '' })).toMatchObject({ completedCount: 4, people: [{ name: 'Dani Soto' }], nextCursor: null });
      expect(Buffer.from(first.nextCursor ?? '', 'base64url').toString('utf8')).not.toMatch(/carla|núñez/i);
      company.delete(CARLA); // whoever the page ended with left: nobody is missed
      expect((await who(enter, { limit: 3, cursor: first.nextCursor ?? '' })).people.map(({ name }) => name)).toEqual(['Ana Rivas', 'Beto Díaz', 'Dani Soto']);
    });

    it.each([['limit', { limit: 0 }], ['limit', { limit: 101 }], ['cursor', { cursor: 'nada' }]] as const)('refuses a page nobody could ask for: %s', async (field, page) => {
      expect(expectErr(await subject.execute({ actor: follower(), subjectId: enter, ...page }), InvalidListQueryError)).toMatchObject({ field });
    });

    it('is the same not found for what nobody of the company did, for what others did, for what is no longer read and for what is nothing', async () => {
      await complete(EVA, enter, 3);
      await complete(BETO, pay, 3, BILLING);
      for (const subjectId of [enter, start, pay, BETO, id('ff'), 'nada', '']) expectErr(await subject.execute({ actor: follower(), subjectId }), CompanySubjectNotFoundError);
    });
  });
});

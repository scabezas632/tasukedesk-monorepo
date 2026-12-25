import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeKnowledgeCustomers } from '../../../../test/fakes/fake-knowledge-customers.js';
import { InMemoryArticleRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryExamRepository } from '../../../../test/fakes/in-memory-exam.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { InMemoryLearningPathRepository } from '../../../../test/fakes/in-memory-learning-path.repository.js';
import { InMemoryLearningProgressStore } from '../../../../test/fakes/in-memory-learning-progress.store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { Article } from '../../domain/article.js';
import { CompanyPersonNotFoundError, CompanyProgressNotAllowedError } from '../../domain/company-progress.errors.js';
import { LearningPath } from '../../domain/learning-path.js';
import { GetCompanyPerson, ListCompanyPeople } from '../company-progress.js';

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
  let paths: InMemoryLearningPathRepository;
  let progress: InMemoryLearningProgressStore;
  let settings: InMemoryKnowledgeSettingsRepository;
  /** Who belongs to the company of whoever asks, as the contacts name them now. */
  let company: Map<string, string>;
  let list: ListCompanyPeople;
  let person: GetCompanyPerson;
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
    [articles, paths, progress, settings] = [new InMemoryArticleRepository(), new InMemoryLearningPathRepository(), new InMemoryLearningProgressStore(), new InMemoryKnowledgeSettingsRepository()];
    company = new Map([[ANA, 'Ana Rivas'], [BETO, 'Beto Díaz'], [CARLA, 'Carla Núñez'], [DANI, 'Dani Soto']]);
    const deps = {
      articles,
      paths,
      progress,
      settings,
      exams: new InMemoryExamRepository(),
      customers: new FakeKnowledgeCustomers({ productIds: [HELP, BILLING], aliases: [] }),
      people: { colleaguesOf: (contactId: string) => Promise.resolve<ReadonlyMap<string, string>>(company.has(contactId) ? company : new Map()) },
    };
    [list, person] = [new ListCompanyPeople(deps), new GetCompanyPerson(deps)];
    [enter, pay] = [await published('Entrar'), await published('Pagar', BILLING)];
    const path = expectOk(LearningPath.create({ productId: HELP, content: { title: 'Primeros pasos', description: 'd', articleIds: [enter], certificate: false } }, ctx()));
    expectOk(path.publish(ctx()));
    expectOk(await paths.save(path));
    start = path.id;
    await turn(HELP, true);
  });

  describe('is shown', () => {
    it.each<[string, ActorRef]>([
      ['somebody whose product does not say that they follow it', follower({ companyScope: false })],
      ['an agent, whatever their role', agent],
    ])('to nobody else: %s', async (_name, actor) => {
      await complete(BETO, enter, 3);
      expectErr(await list.execute({ actor }), CompanyProgressNotAllowedError);
      expectErr(await person.execute({ actor, personId: BETO }), CompanyProgressNotAllowedError);
    });

    it('where the product turned it on, and no longer once it turns it off', async () => {
      await complete(BETO, enter, 3);
      expect(await names()).toEqual(['Beto Díaz']);
      await turn(HELP, false);
      expectErr(await list.execute({ actor: follower() }), CompanyProgressNotAllowedError);
      expectErr(await person.execute({ actor: follower(), personId: BETO }), CompanyProgressNotAllowedError);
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
    });
  });

  describe('by person', () => {
    it('is everybody who completed or passed something, whoever asks included, with how much and the last day', async () => {
      await complete(ANA, enter, 3); // which is all the path has
      await pass(BETO, start, 5);
      await complete(CARLA, pay, 6, BILLING); // of a product that is not the one of the token
      await complete(EVA, enter, 7); // of another company
      expect(await people()).toEqual({
        total: 2,
        people: [
          { id: ANA, name: 'Ana Rivas', pathCount: 1, articleCount: 1, examCount: 0, lastAt: day(3) },
          { id: BETO, name: 'Beto Díaz', pathCount: 0, articleCount: 0, examCount: 1, lastAt: day(5) },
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
        paths: [{ id: start, title: 'Primeros pasos', completedAt: day(3), passedAt: day(5) }],
        articles: [{ id: enter, title: 'Entrar', completedAt: day(3), passedAt: null }],
      });
    });

    it('is the same not found for somebody of another company, for who did nothing and for what is no person', async () => {
      await complete(EVA, enter, 3);
      await complete(CARLA, pay, 3, BILLING);
      for (const personId of [EVA, DANI, CARLA, id('ff'), 'nada', '']) expectErr(await person.execute({ actor: follower(), personId }), CompanyPersonNotFoundError);
    });
  });
});

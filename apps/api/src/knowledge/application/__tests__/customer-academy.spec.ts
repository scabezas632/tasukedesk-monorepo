import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeKnowledgeCustomers } from '../../../../test/fakes/fake-knowledge-customers.js';
import { InMemoryArticleRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryCertificateRepository } from '../../../../test/fakes/in-memory-certificate.repository.js';
import { InMemoryExamRepository } from '../../../../test/fakes/in-memory-exam.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { InMemoryLearningPathRepository } from '../../../../test/fakes/in-memory-learning-path.repository.js';
import { InMemoryCourseRepository } from '../../../../test/fakes/in-memory-course.repository.js';
import { InMemoryLearningProgressStore } from '../../../../test/fakes/in-memory-learning-progress.store.js';
import { lengthsOf } from '../../../../test/support/article-lengths.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { AcademySectionNotFoundError } from '../../domain/article.errors.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { Article } from '../../domain/article.js';
import type { ArticleContent } from '../../domain/article.js';
import { Course } from '../../domain/course.js';
import { MAX_FOUND_COURSES } from '../../domain/course-search.js';
import { GetAcademy, GetAcademySection, SearchAcademy } from '../customer-academy.js';
import type { ArticleSearchText, QuotedArticle } from '../ports/article-search.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [HELP, BILLING, FOREIGN, GROUP, ANA, EDITH] = [id('aa'), id('ab'), id('ac'), id('b1'), id('e1'), id('e0')];
const [ACCESS, PASSWORDS, OLD, INVOICES, LEARN] = [id('c1'), id('c2'), id('c3'), id('c4'), id('c5')];
const [ENTER_ALIAS, INVOICES_ALIAS] = [id('d1'), id('d2')];

const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: HELP, companyScope: false };
const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, groupId: GROUP, companyScope: false };
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [{ productId: HELP, role: 'PRODUCT_ADMIN' }], teamIds: [] };

/** ADR-0170 §2, §8: the academy as a customer goes through it, with the token of a product or of a group. */
describe('the academy of a customer', () => {
  let articles: InMemoryArticleRepository;
  let settings: InMemoryKnowledgeSettingsRepository;
  let progress: InMemoryLearningProgressStore;
  let clock: FakeClock;
  let academy: GetAcademy;
  let section: GetAcademySection;
  let courses: InMemoryCourseRepository;
  let search: SearchAcademy;
  /** What the search was asked, and what it answers. */
  let asked: ArticleSearchText[];
  let found: readonly QuotedArticle[];
  const ids = new FakeIdGenerator();
  const ctx = () => new DefaultDomainContextFactory(clock, ids).create({ actor: agent });

  const published = async (title: string, topicIds: readonly string[], overrides: Partial<ArticleContent> = {}, productId = HELP): Promise<string> => {
    const article = expectOk(Article.create({ productId, content: { title, summary: `Sobre ${title}`, text: 'Los pasos.', topicIds, language: 'es', ...overrides } }, ctx()));
    expectOk(article.publish(ctx()));
    expectOk(await articles.save(article));
    return article.id;
  };
  /** The article is published in English too. */
  const translate = async (articleId: string, title: string): Promise<void> => {
    const article = (await articles.findById(articleId)).unwrap();
    expectOk(article.saveTranslation('en', { title, summary: `About ${title}`, text: 'The steps.' }, ctx()));
    expectOk(article.publishTranslation('en', { original: 1, changeMatters: false }, ctx()));
    expectOk(await articles.save(article));
  };
  /** What the search finds of all that the product publishes. */
  const excerpt = [{ text: 'Le llega una ', found: false }, { text: 'invitación', found: true }];
  const findAll = async (): Promise<void> => void (found = (await articles.listPublished(HELP)).map((article) => ({ article, excerpt, moment: null })));
  const course = async (title: string, articleIds: readonly string[], productId = HELP): Promise<string> => {
    const written = expectOk(Course.create({ productId, content: { title, description: `Sobre ${title}`, articleIds, certificate: false } }, ctx()));
    expectOk(written.publish(ctx()));
    expectOk(await courses.save(written));
    return written.id;
  };

  beforeEach(() => {
    [articles, settings, progress, clock] = [new InMemoryArticleRepository(), new InMemoryKnowledgeSettingsRepository(), new InMemoryLearningProgressStore(), new FakeClock(new Date('2026-12-24T12:00:00.000Z'))];
    const customers = new FakeKnowledgeCustomers({
      productIds: [HELP, BILLING],
      aliases: [
        { id: INVOICES_ALIAS, label: 'Mis facturas', productId: BILLING, topicId: INVOICES },
        { id: ENTER_ALIAS, label: 'Entrar', productId: HELP, topicId: ACCESS },
      ],
    });
    const topics = {
      topicsOf: (productId: string) =>
        Promise.resolve(
          [
            { id: LEARN, productId: HELP, name: 'Aprender', parentTopicId: null, depth: 1, archived: false },
            { id: ACCESS, productId: HELP, name: 'Acceso', parentTopicId: null, depth: 1, archived: false },
            { id: PASSWORDS, productId: HELP, name: 'Claves', parentTopicId: ACCESS, depth: 2, archived: false },
            { id: OLD, productId: HELP, name: 'Viejo', parentTopicId: null, depth: 1, archived: true },
            { id: INVOICES, productId: BILLING, name: 'Facturas', parentTopicId: null, depth: 1, archived: false },
          ].filter((topic) => topic.productId === productId),
        ),
    };
    const appearances = { appearanceOf: () => Promise.resolve(DEFAULT_PUBLIC_PAGE_APPEARANCE) };
    const lengths = lengthsOf(articles);
    courses = new InMemoryCourseRepository();
    const deps = { articles, lengths, settings, appearances, customers, topics, progress, exams: new InMemoryExamRepository(), courses, learningPaths: new InMemoryLearningPathRepository(), certificates: new InMemoryCertificateRepository() };
    [academy, section] = [new GetAcademy(deps), new GetAcademySection(deps)];
    [asked, found] = [[], []];
    search = new SearchAcademy({ ...deps, search: { quote: (query) => (asked.push(query), Promise.resolve(found)) }, clock });
  });

  describe('opened', () => {
    /** An article as the home names it under its topic. */
    const named = (title: string) => ({ id: expect.any(String) as string, title, language: 'es', hasVideo: false });

    it('is the topics of the product that have something to read, by name, and at the end what no topic leads to', async () => {
      await published('Cambiar la clave', [PASSWORDS]);
      await published('Entrar', [ACCESS]);
      await published('Suelto', []);
      await published('De un tema archivado', [OLD]);
      expect(await academy.execute({ actor: customer })).toEqual({
        name: null,
        courses: [],
        current: null, learningPaths: [],
        sections: [
          { id: ACCESS, label: 'Acceso', articleCount: 2, first: [named('Cambiar la clave'), named('Entrar')] },
          { id: 'other', label: null, articleCount: 2, first: [named('De un tema archivado'), named('Suelto')] },
        ],
        certificateCount: 0,
        companyProgress: false,
      });
    });

    it('says whether the customer sees the progress of their company: whoever their product says follows it, where it was turned on', async () => {
      const follows = (actor: ActorRef): ActorRef => ({ ...actor, companyScope: true }) as ActorRef;
      const shown = async (actor: ActorRef): Promise<boolean> => (await academy.execute({ actor })).companyProgress;
      expect(await shown(follows(customer))).toBe(false);
      const current = await settings.of(BILLING);
      expectOk(current.change({ showsCompanyProgress: true }, ctx()));
      expectOk(await settings.save(current));
      expect([await shown(follows(customer)), await shown(follows(ofGroup)), await shown(ofGroup)]).toEqual([false, true, false]);
    });

    it('says how many articles a topic has, each once, and which the first ones are', async () => {
      for (let n = 7; n > 0; n -= 1) await published(`Paso ${n}`, n % 2 === 0 ? [ACCESS] : [ACCESS, PASSWORDS]);
      expect((await academy.execute({ actor: customer })).sections).toEqual([{ id: ACCESS, label: 'Acceso', articleCount: 7, first: ['Paso 1', 'Paso 2', 'Paso 3'].map(named) }]);
    });

    it('has the name the product gave it, whether it suggests articles or not', async () => {
      const current = await settings.of(HELP);
      expectOk(current.change({ academyName: 'Academia iBuilder' }, ctx()));
      expectOk(await settings.save(current));
      await published('Entrar', [ACCESS]);
      expect(await academy.execute({ actor: customer })).toMatchObject({ name: 'Academia iBuilder', sections: [{ id: ACCESS }] });
      expect((await academy.execute({ actor: ofGroup })).name).toBeNull(); // a group has several
    });

    it('is the aliases of a group in the order of its administrator, and an article no alias leads to is not there', async () => {
      await published('Entrar', [ACCESS]);
      await published('Anular', [INVOICES], {}, BILLING);
      await published('Aprender a usarlo', [LEARN]);
      await published('Suelto', []);
      expect((await academy.execute({ actor: ofGroup })).sections).toEqual([
        { id: INVOICES_ALIAS, label: 'Mis facturas', articleCount: 1, first: [named('Anular')] },
        { id: ENTER_ALIAS, label: 'Entrar', articleCount: 1, first: [named('Entrar')] },
      ]);
    });

    it('is empty with nothing published, and for whoever is not a customer', async () => {
      expectOk(await articles.save(expectOk(Article.create({ productId: HELP, content: { title: 'Borrador', summary: '', text: '', topicIds: [ACCESS], language: 'es' } }, ctx()))));
      await published('De otro producto', [], {}, FOREIGN);
      for (const actor of [customer, ofGroup, agent]) expect(await academy.execute({ actor })).toEqual({ name: null, courses: [], current: null, learningPaths: [], sections: [], certificateCount: 0, companyProgress: false });
    });
  });

  describe('a section of it', () => {
    it('is what the topic has, and then each topic inside it', async () => {
      const enter = await published('Entrar', [ACCESS]);
      await published('Cambiar la clave', [PASSWORDS]);
      expect(expectOk(await section.execute({ actor: customer, sectionId: ACCESS.toUpperCase() }))).toEqual({
        id: ACCESS,
        label: 'Acceso',
        articles: [{ id: enter, title: 'Entrar', summary: 'Sobre Entrar', language: 'es', minutes: 1, hasVideo: false, completion: null }],
        topics: [{ id: PASSWORDS, name: 'Claves', depth: 1, articles: [expect.objectContaining({ title: 'Cambiar la clave' })] }],
      });
    });

    it('tells of each article in the language they read, or else in the original one, and puts them in order by that title (ADR-0172 §2)', async () => {
      const [keys, enter] = [await published('Claves', [ACCESS]), await published('Entrar', [ACCESS])];
      await translate(enter, 'Access');
      const told = async (language?: 'es' | 'en') => expectOk(await section.execute({ actor: customer, sectionId: ACCESS, language })).articles.map((article) => [article.id, article.title, article.language]);
      expect(await told('en')).toEqual([[enter, 'Access', 'en'], [keys, 'Claves', 'es']]);
      for (const language of ['es', undefined] as const) expect(await told(language)).toEqual([[keys, 'Claves', 'es'], [enter, 'Entrar', 'es']]);
    });

    it('says which articles the customer completed, in it and in the topics inside', async () => {
      const [enter, keys] = [await published('Entrar', [ACCESS]), await published('Cambiar la clave', [PASSWORDS])];
      for (const articleId of [enter, keys]) await progress.complete({ id: ids.next(), contactId: ANA, productId: HELP, articleId, number: 1, at: clock.now() });
      const read = { completion: { completedAt: clock.now(), updated: false } };
      expect(expectOk(await section.execute({ actor: customer, sectionId: ACCESS }))).toMatchObject({ articles: [read], topics: [{ articles: [read] }] });
    });

    it('is what no topic leads to', async () => {
      await published('Suelto', []);
      expect(expectOk(await section.execute({ actor: customer, sectionId: 'other' }))).toMatchObject({ id: 'other', label: null, articles: [{ title: 'Suelto' }], topics: [] });
    });

    it('is what an alias of a group leads to, under its name', async () => {
      await published('Cambiar la clave', [PASSWORDS]);
      expect(expectOk(await section.execute({ actor: ofGroup, sectionId: ENTER_ALIAS }))).toMatchObject({ id: ENTER_ALIAS, label: 'Entrar', articles: [], topics: [{ name: 'Claves' }] });
    });

    it.each<[string, ActorRef, string]>([
      ['one with nothing to read', customer, LEARN],
      ['what no topic leads to, when there is nothing', customer, 'other'],
      ['a topic inside another', customer, PASSWORDS],
      ['a topic of another product', customer, INVOICES],
      ['an archived topic', customer, OLD],
      ['what is not an id', customer, 'nada'],
      ['a topic, for a group', ofGroup, ACCESS],
      ['an alias, for a product', customer, ENTER_ALIAS],
      ['the articles without a topic, for a group', ofGroup, 'other'],
      ['any, for whoever is not a customer', agent, ACCESS],
    ])('is not found: %s', async (_name, actor, sectionId) => {
      await published('Entrar', [ACCESS]);
      await published('Viejo', [OLD, ACCESS]);
      expectErr(await section.execute({ actor, sectionId }), AcademySectionNotFoundError);
    });
  });

  describe('searched', () => {
    it.each<[string, ActorRef, readonly string[], string]>([
      ['their product', customer, [HELP], 'Acceso'],
      ['every product of their group', ofGroup, [HELP, BILLING], 'Entrar'],
    ])('looks in %s for what they wrote, and offers what it finds with what it says of that and where it is', async (_name, actor, productIds, topic) => {
      const invite = await published('Invitar a alguien', [ACCESS]);
      await findAll();
      expect(await search.execute({ actor, text: 'invitacion', language: 'es' })).toEqual({
        courses: [],
        articles: [{ id: invite, title: 'Invitar a alguien', summary: 'Sobre Invitar a alguien', language: 'es', minutes: 1, hasVideo: false, completion: null, excerpt, moment: null, topic, step: null }],
      });
      expect(asked).toEqual([{ productIds, text: 'invitacion', language: 'es', at: clock.now() }]);
    });

    it('says which ones a video tells, as each topic does', async () => {
      const video = { id: '01890a5d-ac96-774b-bcce-b302099a80c9', coverId: null };
      await published('Entrar', [ACCESS], { video });
      await published('Salir', [ACCESS]);
      await findAll();
      const told = [['Entrar', true], ['Salir', false]];
      expect((await search.execute({ actor: customer, text: 'clave' })).articles.map(({ title, hasVideo }) => [title, hasVideo])).toEqual(told);
      expect(expectOk(await section.execute({ actor: customer, sectionId: ACCESS })).articles.map(({ title, hasVideo }) => [title, hasVideo])).toEqual(told);
    });

    it('says which of them the customer completed', async () => {
      const invite = await published('Invitar a alguien', [ACCESS]);
      await findAll();
      await progress.complete({ id: ids.next(), contactId: ANA, productId: HELP, articleId: invite, number: 1, at: clock.now() });
      expect(await search.execute({ actor: customer, text: 'invitacion' })).toMatchObject({ articles: [{ id: invite, completion: { completedAt: clock.now(), updated: false } }] });
    });

    it('names the nearest topic of each, and nothing for what no topic leads to', async () => {
      for (const [title, topicIds] of [['Claves', [PASSWORDS]], ['Entrar', [ACCESS]], ['Suelto', []]] as const) await published(title, topicIds);
      await findAll();
      expect((await search.execute({ actor: customer, text: 'clave' })).articles.map(({ title, topic }) => [title, topic])).toEqual([['Claves', 'Claves'], ['Entrar', 'Acceso'], ['Suelto', null]]);
    });

    it('says which step of a course each is, of those there are to read now: of the one the customer goes on with before any other', async () => {
      const [enter, keys, gone] = [await published('Entrar', [ACCESS]), await published('Claves', [ACCESS]), await published('Viejo', [])];
      await published('Suelto', []);
      await course('Antes que nada', [keys]);
      const going = await course('Primeros pasos', [gone, enter, keys]);
      const archived = (await articles.findById(gone)).unwrap();
      expectOk(archived.archive(ctx()));
      expectOk(await articles.save(archived));
      await progress.complete({ id: ids.next(), contactId: ANA, productId: HELP, articleId: enter, number: 1, at: clock.now() });
      await findAll();
      const step = (number: number) => ({ courseId: going, title: 'Primeros pasos', number });
      const told = new Map((await search.execute({ actor: customer, text: 'clave' })).articles.map((article) => [article.title, article.step]));
      expect(told).toEqual(new Map([['Entrar', step(1)], ['Claves', step(2)], ['Suelto', null]]));
    });

    it('finds the courses that say it, with how far the customer is, and none with nothing to read now', async () => {
      const enter = await published('Entrar', [ACCESS]);
      const gone = await published('Viejo', []);
      await course('Presupuestos de antes', [gone]);
      const archived = (await articles.findById(gone)).unwrap();
      expectOk(archived.archive(ctx()));
      expectOk(await articles.save(archived));
      const budgets = await course('Presupuestos de principio a fin', [enter]);
      await course('Bodega', [enter]);
      await course('Presupuestos ajenos', [enter], FOREIGN);
      const { courses: told, articles: none } = await search.execute({ actor: customer, text: 'presupuesto' });
      expect(none).toEqual([]);
      expect(told).toEqual([
        {
          ...(await academy.execute({ actor: customer })).courses.find(({ id: courseId }) => courseId === budgets),
          marked: { title: [{ text: 'Presupuestos', found: true }, { text: ' de principio a fin', found: false }], description: [{ text: 'Sobre ', found: false }, { text: 'Presupuestos', found: true }, { text: ' de principio a fin', found: false }] },
        },
      ]);
    });

    it('answers the best courses only', async () => {
      const enter = await published('Entrar', [ACCESS]);
      for (let n = MAX_FOUND_COURSES + 1; n > 0; n -= 1) await course(`Presupuestos ${n}`, [enter]);
      expect((await search.execute({ actor: customer, text: 'presupuesto' })).courses).toHaveLength(MAX_FOUND_COURSES);
    });

    it('looks for nothing for whoever is not a customer', async () => {
      await published('Clave', []);
      await findAll();
      expect(await search.execute({ actor: agent, text: 'clave' })).toEqual({ courses: [], articles: [] });
      expect(asked).toEqual([]);
    });
  });
});

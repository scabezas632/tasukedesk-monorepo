import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeKnowledgeCustomers } from '../../../../test/fakes/fake-knowledge-customers.js';
import { InMemoryArticleRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryCertificateRepository } from '../../../../test/fakes/in-memory-certificate.repository.js';
import { InMemoryExamRepository } from '../../../../test/fakes/in-memory-exam.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { InMemoryLearningPathRepository } from '../../../../test/fakes/in-memory-learning-path.repository.js';
import { InMemoryLearningProgressStore } from '../../../../test/fakes/in-memory-learning-progress.store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ArticleNotFoundError } from '../../domain/article.errors.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { Article } from '../../domain/article.js';
import { certificateBrandOf } from '../../domain/certificate-brand.js';
import { Exam } from '../../domain/exam.js';
import { LearningPathNotFoundError } from '../../domain/learning-path.errors.js';
import { LearningPath } from '../../domain/learning-path.js';
import { GetAcademy, GetAcademySection } from '../customer-academy.js';
import { CompleteArticle, GetCustomerPath, SettleLearningPaths } from '../customer-paths.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [HELP, BILLING, FOREIGN, GROUP, EDITH, ANA, BETO] = [id('aa'), id('ab'), id('ac'), id('b1'), id('e0'), id('e1'), id('e2')];

const customer = (contactId = ANA, productId = HELP): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });
const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, groupId: GROUP, companyScope: false };
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [{ productId: HELP, role: 'PRODUCT_ADMIN' }], teamIds: [] };

/** ADR-0170 §5: the paths as a customer walks them. */
describe('the paths of a customer', () => {
  let articles: InMemoryArticleRepository;
  let paths: InMemoryLearningPathRepository;
  let progress: InMemoryLearningProgressStore;
  let exams: InMemoryExamRepository;
  let settings: InMemoryKnowledgeSettingsRepository;
  let clock: FakeClock;
  let academy: GetAcademy;
  let section: GetAcademySection;
  let page: GetCustomerPath;
  let complete: CompleteArticle;
  let settle: SettleLearningPaths;
  /** Who each product got to know by what they completed. */
  let known: string[];
  let readers: { markKnownIn: (contactId: string, productId: string) => Promise<void> };
  const ids = new FakeIdGenerator();
  const ctx = () => new DefaultDomainContextFactory(clock, ids).create({ actor: agent });

  beforeEach(() => {
    [articles, paths, progress] = [new InMemoryArticleRepository(), new InMemoryLearningPathRepository(), new InMemoryLearningProgressStore()];
    clock = new FakeClock(new Date('2027-01-03T12:00:00.000Z'));
    const customers = new FakeKnowledgeCustomers({ productIds: [HELP, BILLING], aliases: [] });
    known = [];
    readers = { markKnownIn: (contactId, productId) => Promise.resolve(void known.push(`${contactId} in ${productId}`)) };
    [exams, settings] = [new InMemoryExamRepository(), new InMemoryKnowledgeSettingsRepository()];
    const appearances = { appearanceOf: () => Promise.resolve({ ...DEFAULT_PUBLIC_PAGE_APPEARANCE, header: 'logo' as const }) };
    const deps = { articles, paths, progress, exams, settings, appearances, customers, clock, ids };
    const topics = { topicsOf: () => Promise.resolve([]) };
    academy = new GetAcademy({ ...deps, certificates: new InMemoryCertificateRepository(), topics });
    section = new GetAcademySection({ ...deps, topics });
    page = new GetCustomerPath(deps);
    complete = new CompleteArticle({ ...deps, readers });
    settle = new SettleLearningPaths(deps);
  });

  const article = async (title: string, productId = HELP): Promise<string> => {
    const written = expectOk(Article.create({ productId, content: { title, summary: `Sobre ${title}`, text: 't', topicIds: [], language: 'es' } }, ctx()));
    expectOk(written.publish(ctx()));
    expectOk(await articles.save(written));
    return written.id;
  };
  const change = async (articleId: string, action: (article: Article) => void): Promise<void> => {
    const found = (await articles.findById(articleId)).unwrap();
    action(found);
    expectOk(await articles.save(found));
  };
  /** The article is published in English too, or again. */
  const translate = (articleId: string, title: string, changeMatters = false): Promise<void> =>
    change(articleId, (found) => {
      expectOk(found.saveTranslation('en', { title, summary: `About ${title}`, text: `Change ${found.version}` }, ctx()));
      expectOk(found.publishTranslation('en', { original: found.published?.number ?? 0, changeMatters }, ctx()));
    });
  const republish = (articleId: string, changeMatters: boolean): Promise<void> =>
    change(articleId, (found) => {
      expectOk(found.saveDraft({ title: 'Entrar con tu correo', summary: 's', text: `Cambio ${found.version}`, topicIds: [], language: 'es' }, ctx()));
      expectOk(found.publish(ctx(), { changeMatters }));
    });
  const path = async (title: string, articleIds: readonly string[], productId = HELP, certificate = false): Promise<string> => {
    const written = expectOk(LearningPath.create({ productId, content: { title, description: `Sobre ${title}`, articleIds, certificate } }, ctx()));
    expectOk(written.publish(ctx()));
    expectOk(await paths.save(written));
    return written.id;
  };
  const changePath = async (pathId: string, articleIds: readonly string[]): Promise<void> => {
    const found = (await paths.findById(pathId)).unwrap();
    expectOk(found.change({ title: 'Primeros pasos', description: 'd', articleIds, certificate: false }, ctx()));
    expectOk(await paths.save(found));
  };
  /** The path ends with an exam of one question, or its exam is turned off. */
  const examOf = async (pathId: string, articleId: string, enabled = true): Promise<void> => {
    const found = await exams.findById(pathId);
    const exam = found.isSome() ? found.unwrap() : Exam.initial({ kind: 'PATH', id: pathId, productId: HELP });
    const question = { id: id('f1'), kind: 'TRUE_FALSE' as const, text: '¿Se cierra solo?', options: [], answer: false, reviewArticleId: articleId };
    expectOk(exam.change({ enabled, passMark: 80, attemptsPerDay: 3, shuffled: false, certificate: false, questions: [question] }, ctx()));
    expectOk(await exams.save(exam));
  };
  const passed = (pathId: string, contactId = ANA): Promise<void> => progress.pass({ id: ids.next(), contactId, productId: HELP, examId: pathId, number: 1, at: clock.now() });
  /** The customer completed the article, as it is published now. */
  const completed = async (articleId: string, actor: ActorRef = customer(), number = 1) => expectOk(await complete.execute({ actor, articleId, number }));
  const walked = async (pathId: string, actor: ActorRef = customer()) => {
    const { articles: heads, completedCount, finishedAt } = expectOk(await page.execute({ actor, pathId }));
    return [heads.map(({ title }) => title), completedCount, finishedAt];
  };
  /** What the academy says of each article that no topic has. */
  const completions = async (actor: ActorRef = customer()) => expectOk(await section.execute({ actor, sectionId: 'other' })).articles.map(({ title, completion }) => [title, completion]);
  const at = (minute: number): Date => new Date(Date.UTC(2027, 0, 3, 12, minute));

  describe('in the academy', () => {
    it('are there with how far the customer is, the ones they are in the middle of first and the finished ones last', async () => {
      const [enter, keys, invite] = [await article('Entrar'), await article('Claves'), await article('Invitar')];
      const [finished, untouched, half, other] = [await path('Básico', [enter]), await path('Zonas', [invite]), await path('Primeros pasos', [enter, keys]), await path('ábaco', [keys])];
      await completed(enter);
      expect((await academy.execute({ actor: customer() })).paths).toEqual([
        { id: half, title: 'Primeros pasos', description: 'Sobre Primeros pasos', language: 'es', articleCount: 2, completedCount: 1, finishedAt: null, exam: null, givesCertificate: false },
        expect.objectContaining({ id: other, completedCount: 0, finishedAt: null }),
        expect.objectContaining({ id: untouched, completedCount: 0, finishedAt: null }),
        { id: finished, title: 'Básico', description: 'Sobre Básico', language: 'es', articleCount: 1, completedCount: 1, finishedAt: at(0), exam: null, givesCertificate: false },
      ]);
    });

    it('say the exam they end with (ADR-0170 §6), and that the customer passed it, which puts them in the middle too', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const [untouched, begun, off] = [await path('Avanzado', [enter]), await path('Básico', [keys]), await path('Consultas', [keys])];
      for (const pathId of [untouched, begun]) await examOf(pathId, enter);
      await examOf(off, keys, false);
      await passed(begun);
      expect((await academy.execute({ actor: customer() })).paths.map((offered) => [offered.id, offered.finishedAt, offered.exam])).toEqual([
        [begun, null, { questionCount: 1, passMark: 80, passedAt: at(0) }],
        [untouched, null, { questionCount: 1, passMark: 80, passedAt: null }],
        [off, null, null],
      ]);
    });

    it('say whether finishing them gives a certificate: they say so, and their academy has a name (ADR-0170 §7, §8)', async () => {
      const enter = await article('Entrar');
      const pathIds = [await path('Con certificado', [enter], HELP, true), await path('Sin certificado', [enter])];
      const given = async () => [
        (await academy.execute({ actor: customer() })).paths.map(({ givesCertificate }) => givesCertificate),
        await Promise.all(pathIds.map(async (pathId) => expectOk(await page.execute({ actor: customer(), pathId })).givesCertificate)),
      ];
      expect(await given()).toEqual([[false, false], [false, false]]);
      const current = await settings.of(HELP);
      expectOk(current.change({ academyName: 'Academia' }, ctx()));
      expectOk(await settings.save(current));
      expect(await given()).toEqual([[true, false], [true, false]]);
    });

    it('are those of the products the customer reads, that have something to read', async () => {
      const [enter, invoice, foreign] = [await article('Entrar'), await article('Facturas', BILLING), await article('Ajeno', FOREIGN)];
      const [mine, theirs] = [await path('Uno', [enter]), await path('Dos', [invoice], BILLING)];
      await path('De otro', [foreign], FOREIGN);
      const empty = await article('Archivado');
      await path('Vacía', [empty]);
      await change(empty, (found) => expectOk(found.archive(ctx())));
      const seen = async (actor: ActorRef) => new Set((await academy.execute({ actor })).paths.map((offered) => offered.id));
      expect(await seen(customer())).toEqual(new Set([mine]));
      expect(await seen(ofGroup)).toEqual(new Set([mine, theirs]));
      expect(await seen(agent)).toEqual(new Set());
    });

    it('have one to go on with, whole: the first that is not finished', async () => {
      const [enter, keys, invite] = [await article('Entrar'), await article('Claves'), await article('Invitar')];
      const [first, begun] = [await path('Avanzado', [invite]), await path('Primeros pasos', [enter, keys])];
      const current = async (actor: ActorRef = customer()) => (await academy.execute({ actor })).current;
      const opened = async (pathId: string) => expectOk(await page.execute({ actor: customer(), pathId }));
      expect([(await current())?.id, await current()]).toEqual([first, await opened(first)]);
      await completed(enter);
      expect([(await current())?.id, await current()]).toEqual([begun, await opened(begun)]);
      await completed(keys);
      expect((await current())?.id).toBe(first);
      await completed(invite);
      expect(await current()).toBeNull();
      expect((await current(customer(BETO)))?.id).toBe(first);
    });

    it('tell of their articles in the language the customer reads, or else in the original one (ADR-0172 §2)', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      await translate(enter, 'Sign in');
      const pathId = await path('Primeros pasos', [enter, keys]);
      const told = { en: [['Sign in', 'en'], ['Claves', 'es']], es: [['Entrar', 'es'], ['Claves', 'es']] };
      for (const language of ['en', 'es'] as const) {
        expect((await academy.execute({ actor: customer(), language })).current?.articles.map((one) => [one.title, one.language])).toEqual(told[language]);
        expect(expectOk(await page.execute({ actor: customer(), pathId, language })).articles.map((one) => [one.title, one.language])).toEqual(told[language]);
      }
    });

    it('are told of in the language the customer reads, or else in the original one (ADR-0172 §5)', async () => {
      const enter = await article('Entrar');
      const [both, spanish] = [await path('Primeros pasos', [enter]), await path('Otra ruta', [enter])];
      const found = (await paths.findById(both)).unwrap();
      expectOk(found.change({ ...found.toSnapshot().content, translations: [{ language: 'en', title: 'First steps', description: 'To begin' }] }, ctx()));
      expectOk(await paths.save(found));
      const told = async (language?: 'es' | 'en') => {
        const { paths: offered } = await academy.execute({ actor: customer(), language });
        const opened = await Promise.all([both, spanish].map(async (pathId) => expectOk(await page.execute({ actor: customer(), pathId, language }))));
        expect(new Map(offered.map(({ id: pathId, title }) => [pathId, title]))).toEqual(new Map(opened.map(({ id: pathId, title }) => [pathId, title])));
        return opened.map(({ title, language: of }) => [title, of]);
      };
      expect([await told('en'), await told()]).toEqual([[['First steps', 'en'], ['Otra ruta', 'es']], [['Primeros pasos', 'es'], ['Otra ruta', 'es']]]);
    });

    it('say of each article whether the customer completed it, wherever it is', async () => {
      const [enter] = [await article('Entrar'), await article('Claves')];
      await completed(enter);
      expect(await completions()).toEqual([['Claves', null], ['Entrar', { completedAt: at(0), updated: false }]]);
      expect(await completions(customer(BETO))).toEqual([['Claves', null], ['Entrar', null]]);
    });
  });

  describe('that give a certificate say how it looks (ADR-0170 §7)', () => {
    const look = {
      design: { header: 'logo', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' } },
      brand: certificateBrandOf(DEFAULT_PUBLIC_PAGE_APPEARANCE),
    };
    const named = async (): Promise<void> => {
      const current = await settings.of(HELP);
      expectOk(current.change({ academyName: 'Academia' }, ctx()));
      expectOk(await settings.save(current));
    };

    it('opened and as the one to go on with; none for a path that gives none, for which nothing is read', async () => {
      const enter = await article('Entrar');
      const gives = await path('Con certificado', [enter], HELP, true);
      const none = await path('Sin certificado', [enter]);
      await named();
      expect(expectOk(await page.execute({ actor: customer(), pathId: gives })).certificateLook).toEqual(look);
      expect((await academy.execute({ actor: customer() })).current?.certificateLook).toEqual(look);
      const read = vi.spyOn(settings, 'of');
      expect(expectOk(await page.execute({ actor: customer(), pathId: none })).certificateLook).toBeNull();
      expect(read).not.toHaveBeenCalled();
    });
  });

  describe('opened', () => {
    it('are their articles in order, with what the customer completed', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const pathId = await path('Primeros pasos', [keys, enter]);
      await completed(enter);
      expect(expectOk(await page.execute({ actor: customer(), pathId: pathId.toUpperCase() }))).toEqual({
        id: pathId,
        title: 'Primeros pasos',
        description: 'Sobre Primeros pasos',
        language: 'es',
        completedCount: 1,
        finishedAt: null,
        exam: null,
        givesCertificate: false,
        certificateLook: null,
        articles: [
          { id: keys, title: 'Claves', summary: 'Sobre Claves', language: 'es', completion: null },
          { id: enter, title: 'Entrar', summary: 'Sobre Entrar', language: 'es', completion: { completedAt: at(0), updated: false } },
        ],
      });
    });

    it('say the exam they end with, which is what is left once the articles are completed', async () => {
      const enter = await article('Entrar');
      const pathId = await path('Primeros pasos', [enter]);
      await examOf(pathId, enter);
      await completed(enter);
      const opened = async () => expectOk(await page.execute({ actor: customer(), pathId }));
      expect(await opened()).toMatchObject({ completedCount: 1, finishedAt: null, exam: { questionCount: 1, passMark: 80, passedAt: null } });
      clock.advance({ minutes: 1 });
      await passed(pathId);
      expect(await opened()).toMatchObject({ finishedAt: at(1), exam: { passedAt: at(1) } });
      await examOf(pathId, enter, false);
      expect(await opened()).toMatchObject({ finishedAt: at(0), exam: null });
    });

    it('are not found when they are not published, not of the customer, or empty', async () => {
      const [enter, empty] = [await article('Entrar'), await article('Archivado')];
      const draft = expectOk(LearningPath.create({ productId: HELP, content: { title: 'Borrador', description: '', articleIds: [enter], certificate: false } }, ctx()));
      expectOk(await paths.save(draft));
      const [mine, foreign, nothing] = [await path('Uno', [enter]), await path('Dos', [await article('Ajeno', FOREIGN)], FOREIGN), await path('Vacía', [empty])];
      await change(empty, (found) => expectOk(found.archive(ctx())));
      for (const pathId of [draft.id, foreign, nothing, GROUP, 'nada']) expectErr(await page.execute({ actor: customer(), pathId }), LearningPathNotFoundError);
      expectErr(await page.execute({ actor: agent, pathId: mine }), LearningPathNotFoundError);
      expectErr(await page.execute({ actor: customer(ANA, BILLING), pathId: mine }), LearningPathNotFoundError);
      expectOk(await page.execute({ actor: ofGroup, pathId: mine }));
    });
  });

  describe('completing an article', () => {
    it('counts in every path that has it, and finishes the ones where nothing is left', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const [both, one] = [await path('Las dos', [enter, keys]), await path('Una', [keys])];
      clock.advance({ minutes: 1 });
      expect(await completed(keys.toUpperCase())).toEqual({ completedAt: at(1), updated: false });
      expect([await walked(both), await walked(one)]).toEqual([[['Entrar', 'Claves'], 1, null], [['Claves'], 1, at(1)]]);
      clock.advance({ minutes: 1 });
      await completed(enter);
      expect(await walked(both)).toEqual([['Entrar', 'Claves'], 2, at(2)]);
      expect(await progress.finishersByPath(HELP)).toEqual(new Map([[one, 1], [both, 1]]));
    });

    it('finishes a path without what nobody can read now', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const pathId = await path('Las dos', [enter, keys]);
      await change(keys, (found) => expectOk(found.archive(ctx())));
      await completed(enter);
      expect(await progress.finishersByPath(HELP)).toEqual(new Map([[pathId, 1]]));
    });

    it('is the same when it is said again', async () => {
      const enter = await article('Entrar');
      await path('Una', [enter]);
      await completed(enter);
      clock.advance({ minutes: 5 });
      expect(await completed(enter)).toEqual({ completedAt: at(0), updated: false });
    });

    it('says that it changed since, until they complete what it says now', async () => {
      const enter = await article('Entrar');
      const pathId = await path('Una', [enter]);
      await completed(enter);
      const seen = async () => expectOk(await page.execute({ actor: customer(), pathId })).articles[0]?.completion;
      await republish(enter, false);
      expect(await seen()).toEqual({ completedAt: at(0), updated: false });
      await republish(enter, true);
      expect(await seen()).toEqual({ completedAt: at(0), updated: true });
      clock.advance({ minutes: 1 });
      expect(await completed(enter, customer(), 2)).toEqual({ completedAt: at(1), updated: true }); // they had the one before it open: they did not read the change
      clock.advance({ minutes: 1 });
      expect(await completed(enter, customer(), 3)).toEqual({ completedAt: at(2), updated: false });
      expect(await walked(pathId)).toEqual([['Entrar con tu correo'], 1, at(0)]); // the path was finished on the first day
    });

    describe('in several languages (ADR-0172 §5)', () => {
      const completedIn = async (articleId: string, number: number, language?: 'es' | 'en') => expectOk(await complete.execute({ actor: customer(), articleId, number, language }));

      it('is completing it in all of them, and nobody is asked for a translation that comes later', async () => {
        const enter = await article('Entrar');
        await completed(enter);
        await translate(enter, 'Sign in');
        expect(await completions()).toEqual([['Entrar', { completedAt: at(0), updated: false }]]);
        const other = await article('Claves');
        await translate(other, 'Keys');
        expect(await completedIn(other, 2, 'en')).toEqual({ completedAt: at(0), updated: false });
        expect((await progress.of(ANA, [HELP])).articles.get(other)).toMatchObject({ number: 2, language: 'en' });
      });

      it('goes by the changes of the one they read', async () => {
        const enter = await article('Entrar');
        await translate(enter, 'Sign in');
        await completedIn(enter, 2, 'en');
        await republish(enter, true); // number 3, in Spanish alone
        const updated = async () => (await completions())[0]?.[1];
        expect(await updated()).toMatchObject({ updated: false });
        await translate(enter, 'Sign in with your e-mail', true);
        expect(await updated()).toMatchObject({ updated: true });
      });

      it('leaves them up to date with an older publication of another one, when what they had read changed', async () => {
        const enter = await article('Entrar');
        await republish(enter, false);
        await translate(enter, 'Sign in');
        await republish(enter, false);
        await completedIn(enter, 4, 'es');
        clock.advance({ minutes: 1 });
        expect(await completedIn(enter, 3, 'en')).toEqual({ completedAt: at(0), updated: false }); // they are up to date: nothing to take the place of
        await republish(enter, true);
        expect(await completedIn(enter, 3, 'en')).toEqual({ completedAt: at(1), updated: false });
        expect((await progress.of(ANA, [HELP])).articles.get(enter)).toMatchObject({ number: 3, language: 'en' });
      });

      it('is of the original when the one they had open is not published any more', async () => {
        const enter = await article('Entrar');
        await translate(enter, 'Sign in');
        await change(enter, (found) => expectOk(found.withdrawTranslation('en', ctx())));
        await completedIn(enter, 2, 'en');
        expect((await progress.of(ANA, [HELP])).articles.get(enter)).toMatchObject({ number: 1, language: 'es' });
      });
    });

    it('never says they read something that is not published yet', async () => {
      const enter = await article('Entrar');
      await completed(enter, customer(), 99);
      await republish(enter, true);
      expect(await completions()).toEqual([['Entrar con tu correo', { completedAt: at(0), updated: true }]]);
    });

    it('is only of what they can read, and makes its product know them first', async () => {
      const [enter, foreign] = [await article('Entrar'), await article('Ajeno', FOREIGN)];
      for (const articleId of [foreign, GROUP, 'nada']) expectErr(await complete.execute({ actor: customer(), articleId, number: 1 }), ArticleNotFoundError);
      expectErr(await complete.execute({ actor: agent, articleId: enter, number: 1 }), ArticleNotFoundError);
      expect(known).toEqual([]);
      await completed(enter, ofGroup);
      expect(known).toEqual([`${ANA} in ${HELP}`]);
      readers.markKnownIn = () => Promise.reject(new Error('The contacts are down'));
      await expect(complete.execute({ actor: customer(BETO), articleId: enter, number: 1 })).rejects.toThrow('The contacts are down');
      expect((await progress.of(BETO, [HELP])).articles.size).toBe(0);
    });
  });

  describe('when a path changes (ADR-0170 §5)', () => {
    it('is finished by whoever had completed all that is left, and by nobody else', async () => {
      const [enter, keys, invite] = [await article('Entrar'), await article('Claves'), await article('Invitar')];
      const [pathId, other] = [await path('Primeros pasos', [enter, keys]), await path('Otra', [enter, invite])];
      await completed(enter);
      await completed(keys, customer(BETO));
      await changePath(pathId, [enter]);
      await settle.execute({ productId: HELP, pathId, at: at(9) });
      expect([(await progress.of(ANA, [HELP])).paths, (await progress.of(BETO, [HELP])).paths]).toEqual([new Map([[pathId, at(9)]]), new Map()]);
      await settle.execute({ productId: HELP, pathId, at: at(10) }); // the event is delivered again
      expect((await progress.of(ANA, [HELP])).paths).toEqual(new Map([[pathId, at(9)]]));
      await change(invite, (found) => expectOk(found.archive(ctx())));
      await settle.execute({ productId: HELP, articleId: invite, at: at(11) });
      expect((await progress.of(ANA, [HELP])).paths).toEqual(new Map([[pathId, at(9)], [other, at(11)]]));
    });

    it('stays finished for who finished it, who does not see what is added; everybody else does', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const pathId = await path('Primeros pasos', [enter]);
      await completed(enter);
      await changePath(pathId, [enter, keys]);
      await settle.execute({ productId: HELP, pathId, at: at(9) });
      expect([await walked(pathId), await walked(pathId, customer(BETO))]).toEqual([[['Entrar'], 1, at(0)], [['Entrar', 'Claves'], 0, null]]);
    });

    it('is finished by nobody while it is not published, or has nothing to read', async () => {
      const enter = await article('Entrar');
      const pathId = await path('Primeros pasos', [enter]);
      await progress.complete({ id: ids.next(), contactId: ANA, productId: HELP, articleId: enter, number: 1, at: at(0) });
      const found = (await paths.findById(pathId)).unwrap();
      expectOk(found.archive(ctx()));
      expectOk(await paths.save(found));
      await settle.execute({ productId: HELP, pathId, at: at(9) });
      const empty = await path('Vacía', [enter]);
      await change(enter, (one) => expectOk(one.archive(ctx())));
      await settle.execute({ productId: HELP, pathId: empty, at: at(9) });
      expect(await progress.finishersByPath(HELP)).toEqual(new Map());
    });
  });
});

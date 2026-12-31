import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
import { Ok } from '../../../shared/kernel/result.js';
import { ArticleImageNotFoundError } from '../../domain/article-image.errors.js';
import { ArticleNotFoundError } from '../../domain/article.errors.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { Article, type ShownVideo } from '../../domain/article.js';
import { certificateBrandOf } from '../../domain/certificate-brand.js';
import { Exam } from '../../domain/exam.js';
import { CourseNotFoundError } from '../../domain/course.errors.js';
import type { CourseImage } from '../../domain/course-image.js';
import { Course } from '../../domain/course.js';
import { GetAcademy, GetAcademySection } from '../customer-academy.js';
import { CompleteArticle, GetCustomerCourse, ReadCustomerCourseImage, SettleCourses } from '../customer-courses.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [HELP, BILLING, FOREIGN, GROUP, EDITH, ANA, BETO] = [id('aa'), id('ab'), id('ac'), id('b1'), id('e0'), id('e1'), id('e2')];

const customer = (contactId = ANA, productId = HELP): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });
const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, groupId: GROUP, companyScope: false };
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [{ productId: HELP, role: 'PRODUCT_ADMIN' }], teamIds: [] };

/** ADR-0170 §5: the courses as a customer walks them. */
describe('the courses of a customer', () => {
  let articles: InMemoryArticleRepository;
  let courses: InMemoryCourseRepository;
  let progress: InMemoryLearningProgressStore;
  let exams: InMemoryExamRepository;
  let settings: InMemoryKnowledgeSettingsRepository;
  let clock: FakeClock;
  let academy: GetAcademy;
  let section: GetAcademySection;
  let page: GetCustomerCourse;
  let complete: CompleteArticle;
  let settle: SettleCourses;
  let picture: ReadCustomerCourseImage;
  /** The images whose bytes were asked for. */
  let opened: string[];
  /** Who each product got to know by what they completed. */
  let known: string[];
  let readers: { markKnownIn: (contactId: string, productId: string) => Promise<void> };
  const ids = new FakeIdGenerator();
  const ctx = () => new DefaultDomainContextFactory(clock, ids).create({ actor: agent });

  beforeEach(() => {
    [articles, courses, progress] = [new InMemoryArticleRepository(), new InMemoryCourseRepository(), new InMemoryLearningProgressStore()];
    clock = new FakeClock(new Date('2027-01-03T12:00:00.000Z'));
    const customers = new FakeKnowledgeCustomers({ productIds: [HELP, BILLING], aliases: [] });
    known = [];
    readers = { markKnownIn: (contactId, productId) => Promise.resolve(void known.push(`${contactId} in ${productId}`)) };
    [exams, settings] = [new InMemoryExamRepository(), new InMemoryKnowledgeSettingsRepository()];
    const appearances = { appearanceOf: () => Promise.resolve({ ...DEFAULT_PUBLIC_PAGE_APPEARANCE, header: 'logo' as const }) };
    const deps = { articles, lengths: lengthsOf(articles), courses, learningPaths: new InMemoryLearningPathRepository(), progress, exams, settings, appearances, customers, clock, ids };
    const topics = { topicsOf: () => Promise.resolve([]) };
    academy = new GetAcademy({ ...deps, certificates: new InMemoryCertificateRepository(), topics });
    section = new GetAcademySection({ ...deps, topics });
    page = new GetCustomerCourse(deps);
    complete = new CompleteArticle({ ...deps, readers });
    settle = new SettleCourses(deps);
    opened = [];
    picture = new ReadCustomerCourseImage({
      ...deps,
      images: {
        open: (tenantId, productId, imageId) => {
          opened.push(`${tenantId}/${productId}/${imageId}`);
          return Promise.resolve(Ok({ size: 1, content: Readable.from([Uint8Array.of(1)]) }));
        },
      },
    });
  });

  const article = async (title: string, productId = HELP, text = 't', video: ShownVideo | null = null): Promise<string> => {
    const written = expectOk(Article.create({ productId, content: { title, summary: `Sobre ${title}`, text, topicIds: [], language: 'es', video } }, ctx()));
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
  const course = async (title: string, articleIds: readonly string[], productId = HELP, certificate = false): Promise<string> => {
    const written = expectOk(Course.create({ productId, content: { title, description: `Sobre ${title}`, articleIds, certificate } }, ctx()));
    expectOk(written.publish(ctx()));
    expectOk(await courses.save(written));
    return written.id;
  };
  const changeCourse = async (courseId: string, articleIds: readonly string[]): Promise<void> => {
    const found = (await courses.findById(courseId)).unwrap();
    expectOk(found.change({ title: 'Primeros pasos', description: 'd', articleIds, certificate: false }, ctx()));
    expectOk(await courses.save(found));
  };
  /** The course ends with an exam of one question, or its exam is turned off. */
  const examOf = async (courseId: string, articleId: string, enabled = true): Promise<void> => {
    const found = await exams.findById(courseId);
    const exam = found.isSome() ? found.unwrap() : Exam.initial({ kind: 'COURSE', id: courseId, productId: HELP });
    const question = { id: id('f1'), kind: 'TRUE_FALSE' as const, text: '¿Se cierra solo?', options: [], answer: false, reviewArticleId: articleId };
    expectOk(exam.change({ enabled, passMark: 80, attemptsPerDay: 3, shuffled: false, certificate: false, questions: [question] }, ctx()));
    expectOk(await exams.save(exam));
  };
  const passed = (courseId: string, contactId = ANA): Promise<void> => progress.pass({ id: ids.next(), contactId, productId: HELP, examId: courseId, number: 1, at: clock.now() });
  /** The customer completed the article, as it is published now. */
  const completed = async (articleId: string, actor: ActorRef = customer(), number = 1) => expectOk(await complete.execute({ actor, articleId, number }));
  const walked = async (courseId: string, actor: ActorRef = customer()) => {
    const { articles: heads, completedCount, finishedAt } = expectOk(await page.execute({ actor, courseId }));
    return [heads.map(({ title }) => title), completedCount, finishedAt];
  };
  /** What the academy says of each article that no topic has. */
  const completions = async (actor: ActorRef = customer()) => expectOk(await section.execute({ actor, sectionId: 'other' })).articles.map(({ title, completion }) => [title, completion]);
  const at = (minute: number): Date => new Date(Date.UTC(2027, 0, 3, 12, minute));

  describe('in the academy', () => {
    it('are there with how far the customer is, the ones they are in the middle of first and the finished ones last', async () => {
      const [enter, keys, invite] = [await article('Entrar'), await article('Claves'), await article('Invitar')];
      const [finished, untouched, half, other] = [await course('Básico', [enter]), await course('Zonas', [invite]), await course('Primeros pasos', [enter, keys]), await course('ábaco', [keys])];
      await completed(enter);
      expect((await academy.execute({ actor: customer() })).courses).toEqual([
        { id: half, title: 'Primeros pasos', description: 'Sobre Primeros pasos', audience: null, image: null, language: 'es', articleCount: 2, minutes: 2, completedCount: 1, finishedAt: null, exam: null, givesCertificate: false },
        expect.objectContaining({ id: other, completedCount: 0, finishedAt: null }),
        expect.objectContaining({ id: untouched, completedCount: 0, finishedAt: null }),
        { id: finished, title: 'Básico', description: 'Sobre Básico', audience: null, image: null, language: 'es', articleCount: 1, minutes: 1, completedCount: 1, finishedAt: at(0), exam: null, givesCertificate: false },
      ]);
    });

    it('say the exam they end with (ADR-0170 §6), and that the customer passed it, which puts them in the middle too', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const [untouched, begun, off] = [await course('Avanzado', [enter]), await course('Básico', [keys]), await course('Consultas', [keys])];
      for (const courseId of [untouched, begun]) await examOf(courseId, enter);
      await examOf(off, keys, false);
      await passed(begun);
      expect((await academy.execute({ actor: customer() })).courses.map((offered) => [offered.id, offered.finishedAt, offered.exam])).toEqual([
        [begun, null, { questionCount: 1, passMark: 80, passedAt: at(0) }],
        [untouched, null, { questionCount: 1, passMark: 80, passedAt: null }],
        [off, null, null],
      ]);
    });

    it('say whether finishing them gives a certificate: they say so, and their academy has a name (ADR-0170 §7, §8)', async () => {
      const enter = await article('Entrar');
      const courseIds = [await course('Con certificado', [enter], HELP, true), await course('Sin certificado', [enter])];
      const given = async () => [
        (await academy.execute({ actor: customer() })).courses.map(({ givesCertificate }) => givesCertificate),
        await Promise.all(courseIds.map(async (courseId) => expectOk(await page.execute({ actor: customer(), courseId })).givesCertificate)),
      ];
      expect(await given()).toEqual([[false, false], [false, false]]);
      const current = await settings.of(HELP);
      expectOk(current.change({ academyName: 'Academia' }, ctx()));
      expectOk(await settings.save(current));
      expect(await given()).toEqual([[true, false], [true, false]]);
    });

    it('are those of the products the customer reads, that have something to read', async () => {
      const [enter, invoice, foreign] = [await article('Entrar'), await article('Facturas', BILLING), await article('Ajeno', FOREIGN)];
      const [mine, theirs] = [await course('Uno', [enter]), await course('Dos', [invoice], BILLING)];
      await course('De otro', [foreign], FOREIGN);
      const empty = await article('Archivado');
      await course('Vacía', [empty]);
      await change(empty, (found) => expectOk(found.archive(ctx())));
      const seen = async (actor: ActorRef) => new Set((await academy.execute({ actor })).courses.map((offered) => offered.id));
      expect(await seen(customer())).toEqual(new Set([mine]));
      expect(await seen(ofGroup)).toEqual(new Set([mine, theirs]));
      expect(await seen(agent)).toEqual(new Set());
    });

    it('have one to go on with, whole: the first that is not finished', async () => {
      const [enter, keys, invite] = [await article('Entrar'), await article('Claves'), await article('Invitar')];
      const [first, begun] = [await course('Avanzado', [invite]), await course('Primeros pasos', [enter, keys])];
      const current = async (actor: ActorRef = customer()) => (await academy.execute({ actor })).current;
      const opened = async (courseId: string) => expectOk(await page.execute({ actor: customer(), courseId }));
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
      const courseId = await course('Primeros pasos', [enter, keys]);
      const told = { en: [['Sign in', 'en'], ['Claves', 'es']], es: [['Entrar', 'es'], ['Claves', 'es']] };
      for (const language of ['en', 'es'] as const) {
        expect((await academy.execute({ actor: customer(), language })).current?.articles.map((one) => [one.title, one.language])).toEqual(told[language]);
        expect(expectOk(await page.execute({ actor: customer(), courseId, language })).articles.map((one) => [one.title, one.language])).toEqual(told[language]);
      }
    });

    it('are told of in the language the customer reads, or else in the original one (ADR-0172 §5)', async () => {
      const enter = await article('Entrar');
      const [both, spanish] = [await course('Primeros pasos', [enter]), await course('Otro curso', [enter])];
      const found = (await courses.findById(both)).unwrap();
      expectOk(found.change({ ...found.toSnapshot().content, translations: [{ language: 'en', title: 'First steps', description: 'To begin' }] }, ctx()));
      expectOk(await courses.save(found));
      const told = async (language?: 'es' | 'en') => {
        const { courses: offered } = await academy.execute({ actor: customer(), language });
        const opened = await Promise.all([both, spanish].map(async (courseId) => expectOk(await page.execute({ actor: customer(), courseId, language }))));
        expect(new Map(offered.map(({ id: courseId, title }) => [courseId, title]))).toEqual(new Map(opened.map(({ id: courseId, title }) => [courseId, title])));
        return opened.map(({ title, language: of }) => [title, of]);
      };
      expect([await told('en'), await told()]).toEqual([[['First steps', 'en'], ['Otro curso', 'es']], [['Primeros pasos', 'es'], ['Otro curso', 'es']]]);
    });

    it('say of each article whether the customer completed it, wherever it is', async () => {
      const [enter] = [await article('Entrar'), await article('Claves')];
      await completed(enter);
      expect(await completions()).toEqual([['Claves', null], ['Entrar', { completedAt: at(0), updated: false }]]);
      expect(await completions(customer(BETO))).toEqual([['Claves', null], ['Entrar', null]]);
    });
  });

  /** ADR-0178. */
  describe('say what a customer wants to know before starting', () => {
    it('how long they take, all of it and each part, in the language they read', async () => {
      const [enter, keys, gone] = [await article('Entrar', HELP, 'palabra '.repeat(600)), await article('Claves'), await article('Retirado', HELP, 'palabra '.repeat(2000))];
      const courseId = await course('Primeros pasos', [enter, keys, gone]);
      const found = (await courses.findById(courseId)).unwrap();
      const sections = [{ title: 'Para entrar', translations: [], articleIds: [enter] }, { title: 'Lo demás', translations: [], articleIds: [keys, gone] }];
      expectOk(found.change({ ...found.toSnapshot().content, sections }, ctx()));
      expectOk(await courses.save(found));
      await change(gone, (removed) => expectOk(removed.archive(ctx())));
      const told = async (language?: 'es' | 'en') => {
        const [{ courses: [offered], current }, opened] = [await academy.execute({ actor: customer(), language }), expectOk(await page.execute({ actor: customer(), courseId, language }))];
        const { sections, articles: heads, minutes } = opened;
        expect([current?.minutes, current?.sections, current?.articles]).toEqual([minutes, sections, heads]);
        return [offered?.minutes, minutes, sections.map((one) => one.minutes), heads.map((one) => one.minutes)];
      };
      expect(await told()).toEqual([4, 4, [3, 1], [3, 1]]);
      await change(enter, (translated) => {
        expectOk(translated.saveTranslation('en', { title: 'Sign in', summary: 's', text: 'word '.repeat(1000) }, ctx()));
        expectOk(translated.publishTranslation('en', { original: translated.published?.number ?? 0, changeMatters: false }, ctx()));
      });
      expect([await told('en'), await told('es')]).toEqual([[6, 6, [5, 1], [5, 1]], [4, 4, [3, 1], [3, 1]]]);
    });

    it('who they are for, in the language of their title or not at all', async () => {
      const courseId = await course('Primeros pasos', [await article('Entrar')]);
      const write = async (audience: string, english: string): Promise<void> => {
        const found = (await courses.findById(courseId)).unwrap();
        expectOk(found.change({ ...found.toSnapshot().content, audience, translations: [{ language: 'en', title: 'First steps', description: 'To begin', audience: english }] }, ctx()));
        expectOk(await courses.save(found));
      };
      const told = async (language: 'es' | 'en') => {
        const [view, opened] = [await academy.execute({ actor: customer(), language }), expectOk(await page.execute({ actor: customer(), courseId, language }))];
        expect([view.courses[0]?.audience, view.current?.audience]).toEqual([opened.audience, opened.audience]);
        return [opened.title, opened.audience];
      };
      await write('Para quien trabaja en terreno', '');
      expect([await told('es'), await told('en')]).toEqual([['Primeros pasos', 'Para quien trabaja en terreno'], ['First steps', null]]);
      await write('Para quien trabaja en terreno', 'For site crews');
      expect(await told('en')).toEqual(['First steps', 'For site crews']);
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

    it('opened and as the one to go on with; none for a course that gives none, for which nothing is read', async () => {
      const enter = await article('Entrar');
      const gives = await course('Con certificado', [enter], HELP, true);
      const none = await course('Sin certificado', [enter]);
      await named();
      expect(expectOk(await page.execute({ actor: customer(), courseId: gives })).certificateLook).toEqual(look);
      expect((await academy.execute({ actor: customer() })).current?.certificateLook).toEqual(look);
      const read = vi.spyOn(settings, 'of');
      expect(expectOk(await page.execute({ actor: customer(), courseId: none })).certificateLook).toBeNull();
      expect(read).not.toHaveBeenCalled();
    });
  });

  /** ADR-0182 §2: the same in every language. */
  it('show the image that was chosen for them, in the academy and opened', async () => {
    const courseId = await course('Primeros pasos', [await article('Entrar')]);
    for (const image of [{ kind: 'DRAWING', drawing: 'PHONE', variant: 'FIRST' }, { kind: 'UPLOADED', imageId: courseId }] as const) {
      const found = (await courses.findById(courseId)).unwrap();
      expectOk(found.change({ ...found.toSnapshot().content, image, translations: [{ language: 'en', title: 'First steps', description: 'To begin' }] }, ctx()));
      expectOk(await courses.save(found));
      for (const language of ['es', 'en'] as const) {
        const view = await academy.execute({ actor: customer(), language });
        const opened = expectOk(await page.execute({ actor: customer(), courseId, language }));
        expect([view.courses[0]?.image, view.current?.image, opened.image]).toEqual([image, image, image]);
      }
    }
  });

  describe('the image that was uploaded for one', () => {
    const [SHOWN, PAST] = [id('f1'), id('f2')];
    const showing = async (courseId: string, image: CourseImage | null): Promise<string> => {
      const found = (await courses.findById(courseId)).unwrap();
      expectOk(found.change({ ...found.toSnapshot().content, image }, ctx()));
      expectOk(await courses.save(found));
      return courseId;
    };
    const see = (courseId: string, imageId = SHOWN, actor: ActorRef = customer()) => picture.execute({ actor, courseId, imageId });

    it('is read by who reads the course', async () => {
      const own = await showing(await course('Primeros pasos', [await article('Entrar')]), { kind: 'UPLOADED', imageId: SHOWN });
      const other = await showing(await course('Facturas', [await article('Facturar', BILLING)], BILLING), { kind: 'UPLOADED', imageId: SHOWN });
      expectOk(await see(own.toUpperCase(), SHOWN.toUpperCase()));
      expectOk(await see(other, SHOWN, ofGroup));
      expect(opened).toEqual([`${TEST_TENANT_ID}/${HELP}/${SHOWN}`, `${TEST_TENANT_ID}/${BILLING}/${SHOWN}`]);
    });

    it('is not found by anybody else, nor once it is not that of the course', async () => {
      const enter = await article('Entrar');
      const image = { kind: 'UPLOADED', imageId: SHOWN } as const;
      const [own, drawn, plain] = [await showing(await course('Uno', [enter]), image), await showing(await course('Dos', [enter]), { kind: 'DRAWING', drawing: 'TEAM', variant: 'SECOND' }), await course('Tres', [enter])];
      const foreign = await showing(await course('Otro', [await article('Ajeno', FOREIGN)], FOREIGN), image);
      const archived = await showing(await course('Viejo', [enter]), image);
      const found = (await courses.findById(archived)).unwrap();
      expectOk(found.archive(ctx()));
      expectOk(await courses.save(found));
      const gone = await article('Retirado');
      const empty = await showing(await course('Vacío', [gone]), image);
      await change(gone, (written) => expectOk(written.archive(ctx())));
      for (const [courseId, imageId] of [[own, PAST], [own, 'nada'], [drawn, SHOWN], [plain, SHOWN], [foreign, SHOWN], [archived, SHOWN], [empty, SHOWN], [SHOWN, SHOWN], ['nada', SHOWN]] as const) {
        expectErr(await see(courseId, imageId), ArticleImageNotFoundError);
      }
      expectErr(await see(own, SHOWN, agent), ArticleImageNotFoundError);
      expect(opened).toEqual([]);
    });
  });

  describe('opened', () => {
    it('are their articles in order, with what the customer completed', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const courseId = await course('Primeros pasos', [keys, enter]);
      await completed(enter);
      expect(expectOk(await page.execute({ actor: customer(), courseId: courseId.toUpperCase() }))).toEqual({
        id: courseId,
        title: 'Primeros pasos',
        description: 'Sobre Primeros pasos',
        audience: null,
        image: null,
        language: 'es',
        minutes: 2,
        completedCount: 1,
        finishedAt: null,
        exam: null,
        givesCertificate: false,
        certificateLook: null,
        articles: [
          { id: keys, title: 'Claves', summary: 'Sobre Claves', language: 'es', minutes: 1, hasVideo: false, completion: null },
          { id: enter, title: 'Entrar', summary: 'Sobre Entrar', language: 'es', minutes: 1, hasVideo: false, completion: { completedAt: at(0), updated: false } },
        ],
        sections: [],
      });
    });

    it('say which of their articles are told in a video, wherever the course is offered whole', async () => {
      const [read, watched] = [await article('Entrar'), await article('Claves', HELP, 't', { id: id('c9'), coverId: null })];
      const courseId = await course('Primeros pasos', [read, watched]);
      expect(expectOk(await page.execute({ actor: customer(), courseId })).articles.map(({ hasVideo }) => hasVideo)).toEqual([false, true]);
      await completed(read);
      expect((await academy.execute({ actor: customer() })).current?.articles.map(({ hasVideo }) => hasVideo)).toEqual([false, true]);
    });

    it('say the exam they end with, which is what is left once the articles are completed', async () => {
      const enter = await article('Entrar');
      const courseId = await course('Primeros pasos', [enter]);
      await examOf(courseId, enter);
      await completed(enter);
      const opened = async () => expectOk(await page.execute({ actor: customer(), courseId }));
      expect(await opened()).toMatchObject({ completedCount: 1, finishedAt: null, exam: { questionCount: 1, passMark: 80, passedAt: null } });
      clock.advance({ minutes: 1 });
      await passed(courseId);
      expect(await opened()).toMatchObject({ finishedAt: at(1), exam: { passedAt: at(1) } });
      await examOf(courseId, enter, false);
      expect(await opened()).toMatchObject({ finishedAt: at(0), exam: null });
    });

    it('are not found when they are not published, not of the customer, or empty', async () => {
      const [enter, empty] = [await article('Entrar'), await article('Archivado')];
      const draft = expectOk(Course.create({ productId: HELP, content: { title: 'Borrador', description: '', articleIds: [enter], certificate: false } }, ctx()));
      expectOk(await courses.save(draft));
      const [mine, foreign, nothing] = [await course('Uno', [enter]), await course('Dos', [await article('Ajeno', FOREIGN)], FOREIGN), await course('Vacía', [empty])];
      await change(empty, (found) => expectOk(found.archive(ctx())));
      for (const courseId of [draft.id, foreign, nothing, GROUP, 'nada']) expectErr(await page.execute({ actor: customer(), courseId }), CourseNotFoundError);
      expectErr(await page.execute({ actor: agent, courseId: mine }), CourseNotFoundError);
      expectErr(await page.execute({ actor: customer(ANA, BILLING), courseId: mine }), CourseNotFoundError);
      expectOk(await page.execute({ actor: ofGroup, courseId: mine }));
    });
  });

  /** ADR-0177 §2. */
  describe('in sections', () => {
    const writeSections = async (courseId: string, sections: readonly (readonly [string, readonly string[]])[]): Promise<void> => {
      const found = (await courses.findById(courseId)).unwrap();
      const written = sections.map(([title, articleIds]) => ({ title, translations: [], articleIds }));
      expectOk(found.change({ ...found.toSnapshot().content, articleIds: written.flatMap(({ articleIds }) => articleIds), sections: written }, ctx()));
      expectOk(await courses.save(found));
      await settle.execute({ productId: HELP, courseId, at: clock.now() });
    };

    it('keep the progress of everybody when they are added, renamed, taken away, or an article moves between them', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const courseId = await course('Primeros pasos', [enter, keys]);
      await completed(enter);
      await completed(enter, customer(BETO));
      await completed(keys, customer(BETO));
      const seen = async () => [await walked(courseId), await walked(courseId, customer(BETO)), await progress.finishersByCourse(HELP)];
      const before = await seen();
      clock.advance({ minutes: 1 });
      for (const sections of [[['Todo', [enter, keys]]], [['Para entrar', [enter]], ['Claves', [keys]]], [['Para entrar', []], ['Otra', [enter, keys]]]] as const) {
        await writeSections(courseId, sections);
        expect(await seen()).toEqual(before);
      }
      const found = (await courses.findById(courseId)).unwrap();
      expectOk(found.change({ ...found.toSnapshot().content, sections: [] }, ctx()));
      expectOk(await courses.save(found));
      expect(await seen()).toEqual(before);
    });

    it('say how much of each the customer did, in their language, without what they do not see', async () => {
      const [enter, keys, invite, soon] = [await article('Entrar'), await article('Claves'), await article('Invitar'), await article('Pronto')];
      await change(soon, (found) => expectOk(found.archive(ctx())));
      const courseId = await course('Primeros pasos', [enter, keys]);
      const found = (await courses.findById(courseId)).unwrap();
      const sections = [
        { title: 'Para entrar', translations: [{ language: 'en' as const, title: 'Signing in' }], articleIds: [enter, keys, soon] },
        { title: 'Tu equipo', translations: [], articleIds: [invite] },
        { title: 'Lo que viene', translations: [], articleIds: [] },
      ];
      expectOk(found.change({ ...found.toSnapshot().content, articleIds: [enter, keys, soon, invite], translations: [{ language: 'en', title: 'First steps', description: 'To begin' }], sections }, ctx()));
      expectOk(await courses.save(found));
      await completed(enter);
      const told = async (language?: 'es' | 'en') => [
        expectOk(await page.execute({ actor: customer(), courseId, language })).sections,
        (await academy.execute({ actor: customer(), language })).current?.sections,
      ];
      const rest = { title: 'Tu equipo', language: 'es', articleIds: [invite], minutes: 1, completedCount: 0 };
      const spanish = [{ title: 'Para entrar', language: 'es', articleIds: [enter, keys], minutes: 2, completedCount: 1 }, rest];
      const english = [{ title: 'Signing in', language: 'en', articleIds: [enter, keys], minutes: 2, completedCount: 1 }, rest];
      expect([await told(), await told('en')]).toEqual([[spanish, spanish], [english, english]]);
      // Whoever had finished it sees what they completed.
      await completed(keys);
      await completed(invite);
      const added = await article('Perfil');
      await writeSections(courseId, [['Para entrar', [enter, keys]], ['Tu equipo', [invite]], ['Perfil', [added]]]);
      expect((await told())[0]).toEqual([{ ...spanish[0], completedCount: 2 }, { ...rest, completedCount: 1 }]);
      expect(expectOk(await page.execute({ actor: customer(), courseId: await course('Sin secciones', [enter]) })).sections).toEqual([]);
    });
  });

  describe('completing an article', () => {
    it('counts in every course that has it, and finishes the ones where nothing is left', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const [both, one] = [await course('Las dos', [enter, keys]), await course('Una', [keys])];
      clock.advance({ minutes: 1 });
      expect(await completed(keys.toUpperCase())).toEqual({ completedAt: at(1), updated: false });
      expect([await walked(both), await walked(one)]).toEqual([[['Entrar', 'Claves'], 1, null], [['Claves'], 1, at(1)]]);
      clock.advance({ minutes: 1 });
      await completed(enter);
      expect(await walked(both)).toEqual([['Entrar', 'Claves'], 2, at(2)]);
      expect(await progress.finishersByCourse(HELP)).toEqual(new Map([[one, 1], [both, 1]]));
    });

    it('finishes a course without what nobody can read now', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const courseId = await course('Las dos', [enter, keys]);
      await change(keys, (found) => expectOk(found.archive(ctx())));
      await completed(enter);
      expect(await progress.finishersByCourse(HELP)).toEqual(new Map([[courseId, 1]]));
    });

    it('is the same when it is said again', async () => {
      const enter = await article('Entrar');
      await course('Una', [enter]);
      await completed(enter);
      clock.advance({ minutes: 5 });
      expect(await completed(enter)).toEqual({ completedAt: at(0), updated: false });
    });

    it('says that it changed since, until they complete what it says now', async () => {
      const enter = await article('Entrar');
      const courseId = await course('Una', [enter]);
      await completed(enter);
      const seen = async () => expectOk(await page.execute({ actor: customer(), courseId })).articles[0]?.completion;
      await republish(enter, false);
      expect(await seen()).toEqual({ completedAt: at(0), updated: false });
      await republish(enter, true);
      expect(await seen()).toEqual({ completedAt: at(0), updated: true });
      clock.advance({ minutes: 1 });
      expect(await completed(enter, customer(), 2)).toEqual({ completedAt: at(1), updated: true }); // they had the one before it open: they did not read the change
      clock.advance({ minutes: 1 });
      expect(await completed(enter, customer(), 3)).toEqual({ completedAt: at(2), updated: false });
      expect(await walked(courseId)).toEqual([['Entrar con tu correo'], 1, at(0)]); // the course was finished on the first day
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

  describe('when a course changes (ADR-0170 §5)', () => {
    it('is finished by whoever had completed all that is left, and by nobody else', async () => {
      const [enter, keys, invite] = [await article('Entrar'), await article('Claves'), await article('Invitar')];
      const [courseId, other] = [await course('Primeros pasos', [enter, keys]), await course('Otra', [enter, invite])];
      await completed(enter);
      await completed(keys, customer(BETO));
      await changeCourse(courseId, [enter]);
      await settle.execute({ productId: HELP, courseId, at: at(9) });
      expect([(await progress.of(ANA, [HELP])).courses, (await progress.of(BETO, [HELP])).courses]).toEqual([new Map([[courseId, at(9)]]), new Map()]);
      await settle.execute({ productId: HELP, courseId, at: at(10) }); // the event is delivered again
      expect((await progress.of(ANA, [HELP])).courses).toEqual(new Map([[courseId, at(9)]]));
      await change(invite, (found) => expectOk(found.archive(ctx())));
      await settle.execute({ productId: HELP, articleId: invite, at: at(11) });
      expect((await progress.of(ANA, [HELP])).courses).toEqual(new Map([[courseId, at(9)], [other, at(11)]]));
    });

    it('stays finished for who finished it, who does not see what is added; everybody else does', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const courseId = await course('Primeros pasos', [enter]);
      await completed(enter);
      await changeCourse(courseId, [enter, keys]);
      await settle.execute({ productId: HELP, courseId, at: at(9) });
      expect([await walked(courseId), await walked(courseId, customer(BETO))]).toEqual([[['Entrar'], 1, at(0)], [['Entrar', 'Claves'], 0, null]]);
    });

    it('is finished by nobody while it is not published, or has nothing to read', async () => {
      const enter = await article('Entrar');
      const courseId = await course('Primeros pasos', [enter]);
      await progress.complete({ id: ids.next(), contactId: ANA, productId: HELP, articleId: enter, number: 1, at: at(0) });
      const found = (await courses.findById(courseId)).unwrap();
      expectOk(found.archive(ctx()));
      expectOk(await courses.save(found));
      await settle.execute({ productId: HELP, courseId, at: at(9) });
      const empty = await course('Vacía', [enter]);
      await change(enter, (one) => expectOk(one.archive(ctx())));
      await settle.execute({ productId: HELP, courseId: empty, at: at(9) });
      expect(await progress.finishersByCourse(HELP)).toEqual(new Map());
    });
  });
});

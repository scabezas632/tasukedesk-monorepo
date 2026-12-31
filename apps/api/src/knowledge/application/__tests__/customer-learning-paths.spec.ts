import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeKnowledgeCustomers } from '../../../../test/fakes/fake-knowledge-customers.js';
import { InMemoryArticleRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryCertificateRepository } from '../../../../test/fakes/in-memory-certificate.repository.js';
import { InMemoryCourseRepository } from '../../../../test/fakes/in-memory-course.repository.js';
import { InMemoryExamRepository } from '../../../../test/fakes/in-memory-exam.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { InMemoryLearningPathRepository } from '../../../../test/fakes/in-memory-learning-path.repository.js';
import { InMemoryLearningProgressStore } from '../../../../test/fakes/in-memory-learning-progress.store.js';
import { lengthsOf } from '../../../../test/support/article-lengths.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { Article } from '../../domain/article.js';
import { certificateBrandOf } from '../../domain/certificate-brand.js';
import { Course } from '../../domain/course.js';
import { LearningPathNotFoundError } from '../../domain/learning-path.errors.js';
import { LearningPath } from '../../domain/learning-path.js';
import { GetAcademy } from '../customer-academy.js';
import { CompleteArticle, SettleCourses } from '../customer-courses.js';
import { GetCustomerLearningPath } from '../customer-learning-paths.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [HELP, BILLING, FOREIGN, GROUP, EDITH, ANA, BETO] = [id('aa'), id('ab'), id('ac'), id('b1'), id('e0'), id('e1'), id('e2')];

const customer = (contactId = ANA, productId = HELP): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });
const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, groupId: GROUP, companyScope: false };
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [{ productId: HELP, role: 'PRODUCT_ADMIN' }], teamIds: [] };

/** ADR-0177 §3: the paths of courses as a customer walks them. */
describe('the paths of a customer', () => {
  let articles: InMemoryArticleRepository;
  let courses: InMemoryCourseRepository;
  let learningPaths: InMemoryLearningPathRepository;
  let progress: InMemoryLearningProgressStore;
  let settings: InMemoryKnowledgeSettingsRepository;
  let clock: FakeClock;
  let academy: GetAcademy;
  let page: GetCustomerLearningPath;
  let complete: CompleteArticle;
  let settle: SettleCourses;
  const ids = new FakeIdGenerator();
  const ctx = () => new DefaultDomainContextFactory(clock, ids).create({ actor: agent });

  beforeEach(() => {
    [articles, courses, progress] = [new InMemoryArticleRepository(), new InMemoryCourseRepository(), new InMemoryLearningProgressStore()];
    [learningPaths, settings] = [new InMemoryLearningPathRepository(), new InMemoryKnowledgeSettingsRepository()];
    clock = new FakeClock(new Date('2027-01-03T12:00:00.000Z'));
    const customers = new FakeKnowledgeCustomers({ productIds: [HELP, BILLING], aliases: [] });
    const appearances = { appearanceOf: () => Promise.resolve(DEFAULT_PUBLIC_PAGE_APPEARANCE) };
    const readers = { markKnownIn: () => Promise.resolve() };
    const deps = { articles, lengths: lengthsOf(articles), courses, learningPaths, progress, exams: new InMemoryExamRepository(), settings, appearances, customers, clock, ids, readers };
    academy = new GetAcademy({ ...deps, certificates: new InMemoryCertificateRepository(), topics: { topicsOf: () => Promise.resolve([]) } });
    [page, complete, settle] = [new GetCustomerLearningPath(deps), new CompleteArticle(deps), new SettleCourses(deps)];
  });

  const article = async (title: string, productId = HELP, text = 't'): Promise<string> => {
    const written = expectOk(Article.create({ productId, content: { title, summary: 's', text, topicIds: [], language: 'es' } }, ctx()));
    expectOk(written.publish(ctx()));
    expectOk(await articles.save(written));
    return written.id;
  };
  const archiveArticle = async (articleId: string): Promise<void> => {
    const found = (await articles.findById(articleId)).unwrap();
    expectOk(found.archive(ctx()));
    expectOk(await articles.save(found));
  };
  const course = async (title: string, articleIds: readonly string[], productId = HELP): Promise<string> => {
    const written = expectOk(Course.create({ productId, content: { title, description: `Sobre ${title}`, articleIds, certificate: false } }, ctx()));
    expectOk(written.publish(ctx()));
    expectOk(await courses.save(written));
    return written.id;
  };
  const changeCourse = async (courseId: string, action: (course: Course) => void): Promise<void> => {
    const found = (await courses.findById(courseId)).unwrap();
    action(found);
    expectOk(await courses.save(found));
  };
  const words = (title: string, courseIds: readonly string[], certificate = false) => ({ title, description: `Sobre ${title}`, courseIds, certificate });
  const path = async (title: string, courseIds: readonly string[], { productId = HELP, certificate = false, published = true } = {}): Promise<string> => {
    const written = expectOk(LearningPath.create({ productId, content: words(title, courseIds, certificate) }, ctx()));
    if (published) expectOk(written.publish(ctx()));
    expectOk(await learningPaths.save(written));
    return written.id;
  };
  const changePath = async (learningPathId: string, action: (path: LearningPath) => void): Promise<void> => {
    const found = (await learningPaths.findById(learningPathId)).unwrap();
    action(found);
    expectOk(await learningPaths.save(found));
  };
  const completed = async (articleId: string, actor: ActorRef = customer()) => expectOk(await complete.execute({ actor, articleId, number: 1 }));
  const opened = async (learningPathId: string, actor: ActorRef = customer()) => expectOk(await page.execute({ actor, learningPathId }));
  /** The titles of the courses they see in it, how many they finished and the day they finished it. */
  const walked = async (learningPathId: string, actor: ActorRef = customer()) => {
    const { courses: seen, courseCount, completedCount, finishedAt } = await opened(learningPathId, actor);
    expect(courseCount).toBe(seen.length);
    return [seen.map(({ title }) => title), completedCount, finishedAt];
  };
  const kept = async (contactId = ANA) => (await progress.of(contactId, [HELP])).learningPaths;
  const at = (minute: number): Date => new Date(Date.UTC(2027, 0, 3, 12, minute));
  const tick = () => clock.advance({ minutes: 1 });

  it('are in the academy, the ones in the middle first and the finished ones last, of every product the customer reads', async () => {
    const [enter, keys, invite, bill] = [await article('Entrar'), await article('Claves'), await article('Invitar'), await article('Facturas', BILLING)];
    const [one, two, three, billing] = [await course('Uno', [enter]), await course('Dos', [keys]), await course('Tres', [invite]), await course('Cobros', [bill], BILLING)];
    const [done, untouched, half, theirs] = [await path('A', [one]), await path('B', [three]), await path('C', [one, two]), await path('D', [billing], { productId: BILLING })];
    await path('Borrador', [one], { published: false });
    await path('De otro', [await course('Ajeno', [await article('Ajeno', FOREIGN)], FOREIGN)], { productId: FOREIGN });
    await completed(enter);
    const view = await academy.execute({ actor: customer() });
    expect(view.learningPaths).toEqual([
      { id: half, title: 'C', description: 'Sobre C', language: 'es', courseCount: 2, minutes: 2, completedCount: 1, finishedAt: null, givesCertificate: false, courseIds: [one, two] },
      expect.objectContaining({ id: untouched, completedCount: 0, courseIds: [three] }),
      { id: done, title: 'A', description: 'Sobre A', language: 'es', courseCount: 1, minutes: 1, completedCount: 1, finishedAt: at(0), givesCertificate: false, courseIds: [one] },
    ]);
    expect((await academy.execute({ actor: ofGroup })).learningPaths.map((one) => one.id)).toEqual([half, untouched, theirs, done]);
    expect(view.current?.id).toBe((await academy.execute({ actor: customer() })).courses.find(({ finishedAt }) => finishedAt === null)?.id);
  });

  it('show the published courses with something to read, in their order, and are not there without one', async () => {
    const [enter, gone] = [await article('Entrar'), await article('Retirado')];
    const [first, empty, draft, second] = [await course('Uno', [enter]), await course('Vacío', [gone]), await course('Borrador', [enter]), await course('Dos', [enter])];
    const whole = await path('Todo', [second, empty, draft, first]);
    const nothing = await path('Nada', [empty, draft]);
    const unpublished = await path('Sin publicar', [first], { published: false });
    await archiveArticle(gone);
    await changeCourse(draft, (found) => expectOk(found.archive(ctx())));
    expect(await walked(whole)).toEqual([['Dos', 'Uno'], 0, null]);
    expect((await opened(whole)).courses[0]).toEqual({ id: second, title: 'Dos', description: 'Sobre Dos', audience: null, image: null, language: 'es', articleCount: 1, minutes: 1, completedCount: 0, finishedAt: null, exam: null, givesCertificate: false });
    expect((await academy.execute({ actor: customer() })).learningPaths.map((one) => one.id)).toEqual([whole]);
    for (const learningPathId of [nothing, unpublished, GROUP, 'nada']) expectErr(await page.execute({ actor: customer(), learningPathId }), LearningPathNotFoundError);
    expectErr(await page.execute({ actor: agent, learningPathId: whole }), LearningPathNotFoundError);
    expectErr(await page.execute({ actor: customer(ANA, FOREIGN), learningPathId: whole }), LearningPathNotFoundError);
  });

  it('take what the courses the customer sees in them do (ADR-0178 §1)', async () => {
    const [enter, keys, gone] = [await article('Entrar', HELP, 'palabra '.repeat(600)), await article('Claves'), await article('Retirado', HELP, 'palabra '.repeat(2000))];
    const [first, second, empty] = [await course('Uno', [enter, keys]), await course('Dos', [keys, gone]), await course('Vacío', [gone])];
    const whole = await path('Todo', [first, second, empty]);
    await archiveArticle(gone);
    const { minutes, courses: seen } = await opened(whole);
    expect([minutes, seen.map((one) => one.minutes)]).toEqual([5, [4, 1]]);
    expect((await academy.execute({ actor: customer() })).learningPaths[0]?.minutes).toBe(5);
  });

  it('are told of in the language of the customer, or else in the original one, and say how their certificate looks', async () => {
    const courseId = await course('Uno', [await article('Entrar')]);
    const learningPathId = await path('Ruta', [courseId], { certificate: true });
    await changePath(learningPathId, (found) => expectOk(found.change({ ...words('Ruta', [courseId], true), translations: [{ language: 'en', title: 'Path', description: 'About' }] }, ctx())));
    const told = async (language: 'es' | 'en') => {
      const view = expectOk(await page.execute({ actor: customer(), learningPathId, language }));
      expect((await academy.execute({ actor: customer(), language })).learningPaths[0]?.title).toBe(view.title);
      return [view.title, view.description, view.language, view.givesCertificate, view.certificateLook?.brand ?? null];
    };
    expect(await told('en')).toEqual(['Path', 'About', 'en', false, null]);
    const current = await settings.of(HELP);
    expectOk(current.change({ academyName: 'Academia' }, ctx()));
    expectOk(await settings.save(current));
    expect(await told('es')).toEqual(['Ruta', 'Sobre Ruta', 'es', true, certificateBrandOf(DEFAULT_PUBLIC_PAGE_APPEARANCE)]);
  });

  describe('are finished', () => {
    let enter: string;
    let keys: string;
    let one: string;
    let two: string;
    beforeEach(async () => {
      [enter, keys] = [await article('Entrar'), await article('Claves')];
      [one, two] = [await course('Uno', [enter]), await course('Dos', [keys])];
    });

    it('by marking as read the last article of their last course, on that day, each path that has it, and for good', async () => {
      const [both, again] = [await path('Las dos', [one, two]), await path('Otra', [two, one])];
      tick();
      await completed(enter);
      expect(await kept()).toEqual(new Map());
      tick();
      await completed(keys);
      expect(await kept()).toEqual(new Map([[both, at(2)], [again, at(2)]]));
      expect(await kept(BETO)).toEqual(new Map());
      tick();
      await completed(keys);
      const later = await course('Tres', [await article('Invitar')]);
      await changePath(both, (found) => expectOk(found.change(words('Las dos', [one, two, later]), ctx())));
      await settle.execute({ learningPathId: both, productId: HELP, at: clock.now() });
      expect(await walked(both)).toEqual([['Uno', 'Dos'], 2, at(2)]);
      expect(await walked(both, customer(BETO))).toEqual([['Uno', 'Dos', 'Tres'], 0, null]);
    });

    it('by an article that is archived, which leaves a course done or with nothing to read', async () => {
      const invite = await article('Invitar');
      await changeCourse(two, (found) => expectOk(found.change({ title: 'Dos', description: 'd', articleIds: [keys, invite], certificate: false }, ctx())));
      const three = await course('Tres', [await article('Retirado')]);
      const [both, emptied] = [await path('Las dos', [one, two]), await path('Con vacía', [one, three])];
      await completed(enter);
      await completed(keys);
      tick();
      await archiveArticle(invite);
      await settle.execute({ articleId: invite, productId: HELP, at: clock.now() });
      expect(await kept()).toEqual(new Map([[both, at(1)]])); // the day their course was settled
      const gone = (await courses.findById(three)).unwrap().articleIds[0] ?? '';
      await archiveArticle(gone);
      await settle.execute({ articleId: gone, productId: HELP, at: clock.now() });
      expect(await kept()).toEqual(new Map([[both, at(1)], [emptied, at(0)]]));
    });

    it('by an article taken out of a course', async () => {
      const invite = await article('Invitar');
      await changeCourse(two, (found) => expectOk(found.change({ title: 'Dos', description: 'd', articleIds: [keys, invite], certificate: false }, ctx())));
      const both = await path('Las dos', [one, two]);
      await completed(enter);
      await completed(keys);
      await changeCourse(two, (found) => expectOk(found.change({ title: 'Dos', description: 'd', articleIds: [keys], certificate: false }, ctx())));
      await settle.execute({ courseId: two, productId: HELP, at: clock.now() });
      expect(await kept()).toEqual(new Map([[both, at(0)]]));
    });

    it('by a course that is archived, and the same when it is said late or again', async () => {
      const both = await path('Las dos', [one, two]);
      await completed(enter);
      await changeCourse(two, (found) => expectOk(found.archive(ctx())));
      tick();
      const late = { courseId: two, productId: HELP, at: clock.now() };
      await settle.execute(late);
      await settle.execute(late);
      expect(await kept()).toEqual(new Map([[both, at(0)]]));
      expect(await progress.finishersByLearningPath(HELP)).toEqual(new Map([[both, 1]]));
    });

    it('by a course taken out of them, and by being published after their courses were finished', async () => {
      const [both, draft] = [await path('Las dos', [one, two]), await path('Después', [one], { published: false })];
      await completed(enter);
      await changePath(both, (found) => expectOk(found.change(words('Las dos', [one]), ctx())));
      await changePath(draft, (found) => expectOk(found.publish(ctx())));
      for (const learningPathId of [both, draft]) await settle.execute({ learningPathId, productId: HELP, at: clock.now() });
      expect(await kept()).toEqual(new Map([[both, at(0)], [draft, at(0)]]));
    });
  });
});

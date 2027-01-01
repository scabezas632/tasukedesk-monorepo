import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryArticleImageRepository } from '../../../../test/fakes/in-memory-article-file.repository.js';
import { InMemoryArticleRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryCertificateRepository } from '../../../../test/fakes/in-memory-certificate.repository.js';
import { InMemoryExamRepository } from '../../../../test/fakes/in-memory-exam.repository.js';
import { InMemoryCourseRepository } from '../../../../test/fakes/in-memory-course.repository.js';
import { InMemoryLearningProgressStore } from '../../../../test/fakes/in-memory-learning-progress.store.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { lengthsOf } from '../../../../test/support/article-lengths.js';
import { FROZEN_AT, officer } from '../../../../test/support/frozen-data.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError, InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { FROZEN_PERSON } from '../../../shared/kernel/frozen-data.js';
import { ArticleNotAllowedError, ArticleNotFoundError } from '../../domain/article.errors.js';
import { Article } from '../../domain/article.js';
import { newArticleFile } from '../../domain/article-file.js';
import { Certificate } from '../../domain/certificate.js';
import type { CertificateKind } from '../../domain/certificate.js';
import { Exam } from '../../domain/exam.js';
import { InvalidCourseError, CourseArchivedError, CourseLimitReachedError, CourseNotFoundError } from '../../domain/course.errors.js';
import { COURSE_CREATED, COURSE_PUBLISHED, COURSE_UPDATED, MAX_COURSES } from '../../domain/course.js';
import type { CourseContent } from '../../domain/course.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';
import { GetCourse, ListArticleCompleters, ListCourses, ListCourseCompleters } from '../course-reading.js';
import { ArchiveCourse, ChangeCourse, CreateCourse, PublishCourse, RestoreCourse } from '../course-writing.js';
import type { CourseWritingDeps } from '../course-writing.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, GHOST, EDITH, ANA, BETO, CARLA] = [id('aa'), id('ab'), id('af'), id('e0'), id('e1'), id('e2'), id('e3')];

const dojo = (role: KnowledgeRole, productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId, role }], teamIds: [] });
const desk = (role: ProductRole): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds: [] });
const editor = dojo('EDITOR');
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };
const others: ReadonlyArray<readonly [string, ActorRef]> = [['an author', dojo('AUTHOR')], ['a supervisor of Desk', desk('SUPERVISOR')], ['an editor of another product', dojo('EDITOR', OTHER_PRODUCT)], ['a customer', customer]];

/** ADR-0170 §5, §9: the courses of a product, which its editors put together, and who completed what. */
describe('the courses of a product', () => {
  let articles: InMemoryArticleRepository;
  let courses: InMemoryCourseRepository;
  let progress: InMemoryLearningProgressStore;
  let certificates: InMemoryCertificateRepository;
  let exams: InMemoryExamRepository;
  let images: InMemoryArticleImageRepository;
  let clock: FakeClock;
  let deps: CourseWritingDeps;
  let ids: FakeIdGenerator;
  const policy = new KnowledgeAccessPolicy();
  const contexts = () => new DefaultDomainContextFactory(clock, ids);
  const reading = () => ({ articles, lengths: lengthsOf(articles), courses, progress, certificates, exams, policy, names: { displayNamesOf: () => Promise.resolve(new Map([[EDITH, 'Edith Paz']])) } });
  const people = { namesOf: () => Promise.resolve(new Map([[ANA, { name: 'Ana Rivas', company: 'Constructora Uno' }], [BETO, { name: 'Beto Sosa', company: null }]])) };

  beforeEach(() => {
    [articles, courses, progress, certificates] = [new InMemoryArticleRepository(), new InMemoryCourseRepository(), new InMemoryLearningProgressStore(), new InMemoryCertificateRepository()];
    [exams, images] = [new InMemoryExamRepository(), new InMemoryArticleImageRepository()];
    [clock, ids] = [new FakeClock(new Date('2027-01-03T12:00:00.000Z')), new FakeIdGenerator()];
    const products = { findMany: (wanted: readonly string[]) => Promise.resolve([PRODUCT, OTHER_PRODUCT].filter((product) => wanted.includes(product)).map((product) => ({ id: product, name: product, active: true }))) };
    deps = { articles, courses, images, products, policy, unitOfWork: new InMemoryUnitOfWork(), contexts: contexts() };
  });

  const article = async (status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' = 'PUBLISHED', productId = PRODUCT, text = 't'): Promise<string> => {
    const ctx = contexts().create({ actor: editor });
    const written = expectOk(Article.create({ productId, content: { title: 'Entrar', summary: 's', text, topicIds: [], language: 'es' } }, ctx));
    if (status !== 'DRAFT') expectOk(written.publish(ctx));
    if (status === 'ARCHIVED') expectOk(written.archive(ctx));
    expectOk(await articles.save(written));
    return written.id;
  };
  const content = (articleIds: readonly string[] = [], overrides: Partial<CourseContent> = {}): CourseContent => ({ title: 'Primeros pasos', description: 'Para empezar.', audience: '', articleIds, certificate: false, language: 'es', translations: [], sections: [], image: null, ...overrides });
  const create = async (articleIds: readonly string[] = [], overrides: Partial<CourseContent> = {}): Promise<string> => expectOk(await new CreateCourse(deps).execute({ actor: editor, productId: PRODUCT, content: content(articleIds, overrides) })).courseId;
  const published = async (articleIds: readonly string[], overrides: Partial<CourseContent> = {}): Promise<string> => {
    const courseId = await create(articleIds, overrides);
    expectOk(await new PublishCourse(deps).execute({ actor: editor, courseId, expectedVersion: 1 }));
    return courseId;
  };
  const stored = async (courseId: string) => (await courses.findById(courseId)).unwrap().toSnapshot();

  describe('who puts them together', () => {
    it.each<[string, ActorRef]>([['an editor', editor], ['the administrator of the product', desk('PRODUCT_ADMIN')]])('is %s', async (_name, actor) => {
      const keys = await article();
      const { courseId, version } = expectOk(await new CreateCourse(deps).execute({ actor, productId: PRODUCT.toUpperCase(), content: content([keys.toUpperCase()]) }));
      expect([version, await stored(courseId)]).toEqual([1, expect.objectContaining({ productId: PRODUCT, status: 'DRAFT', content: content([keys]) })]);
      expect(expectOk(await new ChangeCourse(deps).execute({ actor, courseId: courseId.toUpperCase(), expectedVersion: 1, content: content([keys], { title: 'Otra' }) }))).toEqual({ version: 2 });
      expect(expectOk(await new PublishCourse(deps).execute({ actor, courseId, expectedVersion: 2 }))).toEqual({ version: 3 });
      expect(expectOk(await new ArchiveCourse(deps).execute({ actor, courseId, expectedVersion: 3 }))).toEqual({ version: 4 });
      expect(expectOk(await new RestoreCourse(deps).execute({ actor, courseId, expectedVersion: 4 }))).toEqual({ version: 5 });
      expect(await stored(courseId)).toMatchObject({ status: 'DRAFT', content: { title: 'Otra' } });
    });

    it.each(others)('is not %s, who is not even told that one exists', async (_name, actor) => {
      const courseId = await published([await article()]);
      const before = courses.outbox.length;
      expectErr(await new CreateCourse(deps).execute({ actor, productId: PRODUCT, content: content([], { title: '' }) }), ArticleNotAllowedError);
      expectErr(await new ChangeCourse(deps).execute({ actor, courseId, expectedVersion: 2, content: content() }), CourseNotFoundError);
      for (const Change of [PublishCourse, ArchiveCourse, RestoreCourse]) expectErr(await new Change(deps).execute({ actor, courseId, expectedVersion: 2 }), CourseNotFoundError);
      expectErr(await new ListCourses(reading()).execute({ actor, productId: PRODUCT }), ArticleNotAllowedError);
      expectErr(await new GetCourse(reading()).execute({ actor, courseId }), CourseNotFoundError);
      expect(courses.outbox).toHaveLength(before);
    });
  });

  describe('its articles', () => {
    it('are of the product, and none that is archived is added', async () => {
      for (const articleId of [await article('PUBLISHED', OTHER_PRODUCT), await article('ARCHIVED'), GHOST]) {
        expect(expectErr(await new CreateCourse(deps).execute({ actor: editor, productId: PRODUCT, content: content([articleId]) }), InvalidCourseError)).toMatchObject({ field: 'articleIds', reason: 'INVALID' });
      }
      expect(courses.outbox).toEqual([]);
    });

    it('may be drafts, and one that was archived since stays', async () => {
      const [keys, draft] = [await article(), await article('DRAFT')];
      const courseId = await create([keys, draft]);
      const old = (await articles.findById(keys)).unwrap();
      expectOk(old.archive(contexts().create({ actor: editor })));
      expectOk(await articles.save(old));
      expectOk(await new ChangeCourse(deps).execute({ actor: editor, courseId, expectedVersion: 1, content: content([draft, keys]) }));
      expect((await stored(courseId)).content.articleIds).toEqual([draft, keys]);
    });

    it('give the customers something to read before it is published, and after', async () => {
      const [keys, draft] = [await article(), await article('DRAFT')];
      const courseId = await create([draft]);
      expect(expectErr(await new PublishCourse(deps).execute({ actor: editor, courseId, expectedVersion: 1 }), InvalidCourseError)).toMatchObject({ field: 'articleIds', reason: 'NONE_PUBLISHED' });
      expectOk(await new ChangeCourse(deps).execute({ actor: editor, courseId, expectedVersion: 1, content: content([draft, keys]) }));
      expectOk(await new PublishCourse(deps).execute({ actor: editor, courseId, expectedVersion: 2 }));
      expect(expectErr(await new ChangeCourse(deps).execute({ actor: editor, courseId, expectedVersion: 3, content: content([draft]) }), InvalidCourseError)).toMatchObject({ field: 'articleIds', reason: 'NONE_PUBLISHED' });
      expect((await stored(courseId)).content.articleIds).toEqual([draft, keys]);
    });
  });

  /** ADR-0182 §2. */
  describe('its image, when it is an uploaded one', () => {
    const uploaded = async (productId = PRODUCT): Promise<string> => {
      const file = { ...newArticleFile(productId, contexts().create({ actor: editor })), width: 1600, height: 900, size: 3 };
      await images.add(file);
      return file.id;
    };
    const naming = (imageId: string): Partial<CourseContent> => ({ image: { kind: 'UPLOADED', imageId } });
    const change = (courseId: string, expectedVersion: number, overrides: Partial<CourseContent>) => new ChangeCourse(deps).execute({ actor: editor, courseId, expectedVersion, content: content([], overrides) });
    const usedAt = async (imageId: string) => (await images.find(PRODUCT, imageId)).unwrap().usedAt;

    it('is one of the images of its product, and nothing is written otherwise', async () => {
      const courseId = await create();
      for (const imageId of [await uploaded(OTHER_PRODUCT), GHOST]) {
        const made = await new CreateCourse(deps).execute({ actor: editor, productId: PRODUCT, content: content([], naming(imageId)) });
        for (const refused of [made, await change(courseId, 1, naming(imageId))]) expect(expectErr(refused, InvalidCourseError)).toMatchObject({ field: 'image', reason: 'IMAGE_NOT_FOUND' });
      }
      expect([(await stored(courseId)).content.image, courses.outbox.map(({ type }) => type)]).toEqual([null, [COURSE_CREATED]]);
    });

    it('is marked as used when it is chosen, and when another takes its place, so that who regrets it still has it a while', async () => {
      const [first, second] = [await uploaded(), await uploaded()];
      const begun = clock.now();
      clock.advance({ minutes: 1 });
      const courseId = await create([], naming(first));
      expect([await usedAt(first), await usedAt(second)]).toEqual([clock.now(), begun]);
      clock.advance({ minutes: 1 });
      expectOk(await change(courseId, 1, naming(second)));
      expect([await usedAt(first), await usedAt(second)]).toEqual([clock.now(), clock.now()]);
      clock.advance({ minutes: 1 });
      expectOk(await change(courseId, 2, { image: { kind: 'DRAWING', drawing: 'TEAM', variant: 'FIRST' } }));
      expect(await usedAt(second)).toEqual(clock.now());
      expect((await stored(courseId)).content.image).toEqual({ kind: 'DRAWING', drawing: 'TEAM', variant: 'FIRST' });
    });

    it('lets go of one that is no longer there', async () => {
      const gone = await uploaded();
      const courseId = await create([], naming(gone));
      await images.delete(gone);
      expectOk(await change(courseId, 1, { image: null }));
      expect((await stored(courseId)).content.image).toBeNull();
    });
  });

  it('needs a product that exists, and keeps a bounded number of them', async () => {
    expect(expectErr(await new CreateCourse(deps).execute({ actor: dojo('EDITOR', GHOST), productId: GHOST, content: content() }), InvalidCourseError)).toMatchObject({ field: 'productId', reason: 'INVALID' });
    for (let n = 0; n < MAX_COURSES; n += 1) await create();
    expect(expectErr(await new CreateCourse(deps).execute({ actor: editor, productId: PRODUCT, content: content() }), CourseLimitReachedError).limit).toBe(MAX_COURSES);
  });

  it('gives a conflict to whoever changes what somebody else changed, and answers the same version when nothing changes', async () => {
    const courseId = await create();
    expectOk(await new ChangeCourse(deps).execute({ actor: editor, courseId, expectedVersion: 1, content: content([], { title: 'La primera' }) }));
    expectErr(await new ChangeCourse(deps).execute({ actor: editor, courseId, expectedVersion: 1, content: content([], { title: 'La segunda' }) }), ConcurrencyError);
    expectErr(await new ArchiveCourse(deps).execute({ actor: editor, courseId, expectedVersion: 1 }), ConcurrencyError);
    expect(expectOk(await new ChangeCourse(deps).execute({ actor: editor, courseId, expectedVersion: 2, content: content([], { title: 'La primera' }) }))).toEqual({ version: 2 });
    expect(courses.outbox.map(({ type }) => type)).toEqual([COURSE_CREATED, COURSE_UPDATED]);
  });

  it('is not published while it is archived', async () => {
    const courseId = await create([await article()]);
    expectOk(await new ArchiveCourse(deps).execute({ actor: editor, courseId, expectedVersion: 1 }));
    expectErr(await new PublishCourse(deps).execute({ actor: editor, courseId, expectedVersion: 2 }), CourseArchivedError);
    expect(courses.outbox.map(({ type }) => type)).not.toContain(COURSE_PUBLISHED);
  });

  describe('as its editors see them', () => {
    it('are all of them, the last changed first, with how many people finished each', async () => {
      const keys = await article();
      const english = { language: 'en', title: 'First steps', description: 'To begin.', audience: '' } as const;
      const first = await published([keys], { translations: [english] });
      clock.advance({ minutes: 1 });
      const second = await create([], { title: 'Otra' });
      for (const contactId of [ANA, BETO]) await progress.complete({ id: ids.next(), contactId, productId: PRODUCT, articleId: keys, number: 1, at: clock.now() });
      await progress.finish({ productId: PRODUCT, courseId: first, articleIds: [keys], at: clock.now() });
      const by = { agentId: EDITH, displayName: 'Edith Paz' };
      expect(expectOk(await new ListCourses(reading()).execute({ actor: editor, productId: PRODUCT.toUpperCase() }))).toEqual([
        { id: second, status: 'DRAFT', title: 'Otra', languages: ['es'], articleIds: [], minutes: null, certificate: false, image: null, exam: null, finishers: 0, updatedAt: clock.now(), updatedBy: by },
        { id: first, status: 'PUBLISHED', title: 'Primeros pasos', languages: ['es', 'en'], articleIds: [keys], minutes: 1, certificate: false, image: null, exam: null, finishers: 2, updatedAt: new Date('2027-01-03T12:00:00.000Z'), updatedBy: by },
      ]);
      expect(expectOk(await new GetCourse(reading()).execute({ actor: editor, courseId: first.toUpperCase() }))).toEqual({
        id: first, productId: PRODUCT, version: 2, status: 'PUBLISHED', title: 'Primeros pasos', description: 'Para empezar.', audience: '', articleIds: [keys], certificate: false, language: 'es', translations: [english], sections: [], image: null, updatedAt: new Date('2027-01-03T12:00:00.000Z'), updatedBy: by,
      });
    });
  });

  /** ADR-0178. */
  it('say how long what the customers read of them takes, and who they are for', async () => {
    const [long, short, draft, archived] = [await article('PUBLISHED', PRODUCT, 'palabra '.repeat(600)), await article(), await article('DRAFT'), await article()];
    const whole = await published([long, short], { audience: 'Para quien trabaja en terreno' });
    const partly = await create([short, draft, archived]);
    const none = await create([draft]);
    const old = (await articles.findById(archived)).unwrap();
    expectOk(old.archive(contexts().create({ actor: editor })));
    expectOk(await articles.save(old));
    const listed = expectOk(await new ListCourses(reading()).execute({ actor: editor, productId: PRODUCT }));
    expect(new Map(listed.map(({ id: courseId, minutes }) => [courseId, minutes]))).toEqual(new Map([[whole, 4], [partly, 1], [none, null]]));
    expect(expectOk(await new GetCourse(reading()).execute({ actor: editor, courseId: whole })).audience).toBe('Para quien trabaja en terreno');
  });

  describe('what ends each of them', () => {
    const examOf = async (courseId: string, articleId: string, enabled: boolean): Promise<void> => {
      const ctx = contexts().create({ actor: editor });
      const found = await exams.findById(courseId);
      const exam = found.isSome() ? found.unwrap() : Exam.initial({ kind: 'COURSE', id: courseId, productId: PRODUCT });
      const question = { id: id('f1'), kind: 'TRUE_FALSE' as const, text: '¿Se cierra solo?', options: [], answer: false, reviewArticleId: articleId };
      expectOk(exam.change({ enabled, passMark: 80, attemptsPerDay: 3, shuffled: false, certificate: false, questions: [question] }, ctx));
      expectOk(await exams.save(exam));
    };

    it('is said in the list: whether it gives a certificate, and how many questions its exam asks while it is on (ADR-0170 §6, §7)', async () => {
      const keys = await article();
      const courseId = await published([keys], { certificate: true });
      await examOf(courseId, keys, true);
      const listed = async () => expectOk(await new ListCourses(reading()).execute({ actor: editor, productId: PRODUCT }))[0];
      expect(await listed()).toMatchObject({ certificate: true, exam: { questionCount: 1 } });
      await examOf(courseId, keys, false);
      expect(await listed()).toMatchObject({ certificate: true, exam: null });
    });
  });

  describe('who completed something', () => {
    let keys: string;
    let courseId: string;
    beforeEach(async () => {
      keys = await article();
      courseId = await published([keys]);
      for (const contactId of [ANA, BETO, CARLA]) {
        clock.advance({ minutes: 1 });
        await progress.complete({ id: ids.next(), contactId, productId: PRODUCT, articleId: keys, number: 1, at: clock.now() });
      }
      await progress.finish({ productId: PRODUCT, courseId, articleIds: [keys], at: clock.now(), contactId: ANA });
    });
    const ofArticle = () => new ListArticleCompleters({ ...reading(), people });
    const forCourse = () => new ListCourseCompleters({ ...reading(), people });
    const at = (minute: number): Date => new Date(Date.UTC(2027, 0, 3, 12, minute));

    it('is told to an editor by name and company, the last one first, a page at a time', async () => {
      expect(expectOk(await forCourse().execute({ actor: editor, courseId: courseId.toUpperCase() }))).toEqual({ total: 1, people: [{ contactId: ANA, name: 'Ana Rivas', company: 'Constructora Uno', completedAt: at(3), certificate: null }], nextCursor: null });
      const first = expectOk(await ofArticle().execute({ actor: editor, articleId: keys.toUpperCase(), limit: 2 }));
      // Somebody the contacts do not name any more is counted, and not told.
      expect(first).toEqual({ total: 3, people: [{ contactId: BETO, name: 'Beto Sosa', company: null, completedAt: at(2), certificate: null }], nextCursor: expect.any(String) as unknown });
      const second = expectOk(await ofArticle().execute({ actor: editor, articleId: keys, limit: 2, cursor: first.nextCursor ?? '' }));
      expect(second).toEqual({ total: 3, people: [{ contactId: ANA, name: 'Ana Rivas', company: 'Constructora Uno', completedAt: at(1), certificate: null }], nextCursor: null });
    });

    it('says the certificate each one has of it, and why it was annulled (ADR-0170 §7)', async () => {
      const issue = async (contactId: string, kind: CertificateKind, subjectId: string, reason?: string): Promise<string> => {
        const facts = { productId: PRODUCT, contactId, kind, subjectId, name: 'Ana Rivas', title: 'Entrar', academyName: 'Academia', signature: null, examNumber: null, earnedAt: at(1), earnedOn: '2027-01-01' };
        const certificate = expectOk(Certificate.issue(facts, contexts().create({ actor: customer })));
        if (reason !== undefined) expectOk(certificate.annul(reason, contexts().create({ actor: editor })));
        expectOk(await certificates.save(certificate));
        return certificate.id;
      };
      const [ofAna, ofBeto, finished] = [await issue(ANA, 'ARTICLE', keys), await issue(BETO, 'ARTICLE', keys, 'Se emitió por error.'), await issue(ANA, 'COURSE', courseId)];
      expect(expectOk(await ofArticle().execute({ actor: editor, articleId: keys })).people.map(({ contactId, certificate }) => [contactId, certificate])).toEqual([
        [BETO, { id: ofBeto, issuedAt: at(3), annulment: { at: at(3), reason: 'Se emitió por error.' } }],
        [ANA, { id: ofAna, issuedAt: at(3), annulment: null }],
      ]);
      expect(expectOk(await forCourse().execute({ actor: editor, courseId })).people.map(({ certificate }) => certificate?.id)).toEqual([finished]);
    });

    it('does not say who somebody is while their data are frozen, nor gives their certificate, except to the privacy officer (ADR-0191 §5)', async () => {
      const facts = { productId: PRODUCT, contactId: ANA, kind: 'COURSE' as const, subjectId: courseId, name: 'Ana Rivas', title: 'Entrar', academyName: 'Academia', signature: null, examNumber: null, earnedAt: at(1), earnedOn: '2027-01-01' };
      expectOk(await certificates.save(expectOk(Certificate.issue(facts, contexts().create({ actor: customer })))));
      const frozen = { namesOf: async () => new Map([...(await people.namesOf())].map(([id, known]) => [id, { ...known, frozenAt: FROZEN_AT }])) };
      const finishers = async (actor: ActorRef) => expectOk(await new ListCourseCompleters({ ...reading(), people: frozen }).execute({ actor, courseId })).people;
      expect(await finishers(editor)).toEqual([{ contactId: ANA, name: FROZEN_PERSON.displayName, company: null, completedAt: at(3), certificate: null, frozenAt: FROZEN_AT, contentWithheld: true }]);
      expect(await finishers(officer(editor))).toMatchObject([{ contactId: ANA, name: 'Ana Rivas', company: 'Constructora Uno', certificate: { annulment: null }, frozenAt: FROZEN_AT }]);
      expect((await finishers(officer(editor)))[0]).not.toHaveProperty('contentWithheld');
    });

    it('is not told to who only writes, nor to who has no role in it', async () => {
      expectErr(await ofArticle().execute({ actor: dojo('AUTHOR'), articleId: keys }), ArticleNotAllowedError);
      expectErr(await ofArticle().execute({ actor: desk('SUPERVISOR'), articleId: keys }), ArticleNotAllowedError);
      for (const actor of [dojo('EDITOR', OTHER_PRODUCT), customer]) expectErr(await ofArticle().execute({ actor, articleId: keys }), ArticleNotFoundError);
      for (const [, actor] of others) expectErr(await forCourse().execute({ actor, courseId }), CourseNotFoundError);
    });

    it.each<[string, { readonly limit?: number; readonly cursor?: string }]>([
      ['no rows', { limit: 0 }],
      ['too many rows', { limit: 101 }],
      ['half a row', { limit: 1.5 }],
      ['a cursor that is not one', { cursor: 'nada' }],
      ['a cursor of another list', { cursor: Buffer.from(JSON.stringify([ANA])).toString('base64url') }],
      ['a cursor with a day that is not one', { cursor: Buffer.from(JSON.stringify(['ayer', ANA])).toString('base64url') }],
      ['a cursor with a person that is not one', { cursor: Buffer.from(JSON.stringify([1, 'nadie'])).toString('base64url') }],
    ])('is not asked for %s', async (_name, page) => {
      expectErr(await ofArticle().execute({ actor: editor, articleId: keys, ...page }), InvalidListQueryError);
      expectErr(await forCourse().execute({ actor: editor, courseId, ...page }), InvalidListQueryError);
    });
  });
});

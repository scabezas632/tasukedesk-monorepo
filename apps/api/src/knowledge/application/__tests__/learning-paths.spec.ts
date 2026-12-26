import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryArticleRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryCertificateRepository } from '../../../../test/fakes/in-memory-certificate.repository.js';
import { InMemoryExamRepository } from '../../../../test/fakes/in-memory-exam.repository.js';
import { InMemoryLearningPathRepository } from '../../../../test/fakes/in-memory-learning-path.repository.js';
import { InMemoryLearningProgressStore } from '../../../../test/fakes/in-memory-learning-progress.store.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError, InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { ArticleNotAllowedError, ArticleNotFoundError } from '../../domain/article.errors.js';
import { Article } from '../../domain/article.js';
import { Certificate } from '../../domain/certificate.js';
import type { CertificateKind } from '../../domain/certificate.js';
import { Exam } from '../../domain/exam.js';
import { InvalidLearningPathError, LearningPathArchivedError, LearningPathLimitReachedError, LearningPathNotFoundError } from '../../domain/learning-path.errors.js';
import { LEARNING_PATH_CREATED, LEARNING_PATH_PUBLISHED, LEARNING_PATH_UPDATED, MAX_PATHS } from '../../domain/learning-path.js';
import type { LearningPathContent } from '../../domain/learning-path.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';
import { GetLearningPath, ListArticleCompleters, ListLearningPaths, ListPathCompleters } from '../learning-path-reading.js';
import { ArchiveLearningPath, ChangeLearningPath, CreateLearningPath, PublishLearningPath, RestoreLearningPath } from '../learning-path-writing.js';
import type { LearningPathWritingDeps } from '../learning-path-writing.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, GHOST, EDITH, ANA, BETO, CARLA] = [id('aa'), id('ab'), id('af'), id('e0'), id('e1'), id('e2'), id('e3')];

const dojo = (role: KnowledgeRole, productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId, role }], teamIds: [] });
const desk = (role: ProductRole): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds: [] });
const editor = dojo('EDITOR');
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };
const others: ReadonlyArray<readonly [string, ActorRef]> = [['an author', dojo('AUTHOR')], ['a supervisor of Desk', desk('SUPERVISOR')], ['an editor of another product', dojo('EDITOR', OTHER_PRODUCT)], ['a customer', customer]];

/** ADR-0170 §5, §9: the paths of a product, which its editors put together, and who completed what. */
describe('the learning paths of a product', () => {
  let articles: InMemoryArticleRepository;
  let paths: InMemoryLearningPathRepository;
  let progress: InMemoryLearningProgressStore;
  let certificates: InMemoryCertificateRepository;
  let exams: InMemoryExamRepository;
  let clock: FakeClock;
  let deps: LearningPathWritingDeps;
  let ids: FakeIdGenerator;
  const policy = new KnowledgeAccessPolicy();
  const contexts = () => new DefaultDomainContextFactory(clock, ids);
  const reading = () => ({ articles, paths, progress, certificates, exams, policy, names: { displayNamesOf: () => Promise.resolve(new Map([[EDITH, 'Edith Paz']])) } });
  const people = { namesOf: () => Promise.resolve(new Map([[ANA, { name: 'Ana Rivas', company: 'Constructora Uno' }], [BETO, { name: 'Beto Sosa', company: null }]])) };

  beforeEach(() => {
    [articles, paths, progress, certificates] = [new InMemoryArticleRepository(), new InMemoryLearningPathRepository(), new InMemoryLearningProgressStore(), new InMemoryCertificateRepository()];
    exams = new InMemoryExamRepository();
    [clock, ids] = [new FakeClock(new Date('2027-01-03T12:00:00.000Z')), new FakeIdGenerator()];
    const products = { findMany: (wanted: readonly string[]) => Promise.resolve([PRODUCT, OTHER_PRODUCT].filter((product) => wanted.includes(product)).map((product) => ({ id: product, name: product, active: true }))) };
    deps = { articles, paths, products, policy, unitOfWork: new InMemoryUnitOfWork(), contexts: contexts() };
  });

  const article = async (status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' = 'PUBLISHED', productId = PRODUCT): Promise<string> => {
    const ctx = contexts().create({ actor: editor });
    const written = expectOk(Article.create({ productId, content: { title: 'Entrar', summary: 's', text: 't', topicIds: [], language: 'es' } }, ctx));
    if (status !== 'DRAFT') expectOk(written.publish(ctx));
    if (status === 'ARCHIVED') expectOk(written.archive(ctx));
    expectOk(await articles.save(written));
    return written.id;
  };
  const content = (articleIds: readonly string[] = [], overrides: Partial<LearningPathContent> = {}): LearningPathContent => ({ title: 'Primeros pasos', description: 'Para empezar.', articleIds, certificate: false, language: 'es', translations: [], ...overrides });
  const create = async (articleIds: readonly string[] = [], overrides: Partial<LearningPathContent> = {}): Promise<string> => expectOk(await new CreateLearningPath(deps).execute({ actor: editor, productId: PRODUCT, content: content(articleIds, overrides) })).pathId;
  const published = async (articleIds: readonly string[], overrides: Partial<LearningPathContent> = {}): Promise<string> => {
    const pathId = await create(articleIds, overrides);
    expectOk(await new PublishLearningPath(deps).execute({ actor: editor, pathId, expectedVersion: 1 }));
    return pathId;
  };
  const stored = async (pathId: string) => (await paths.findById(pathId)).unwrap().toSnapshot();

  describe('who puts them together', () => {
    it.each<[string, ActorRef]>([['an editor', editor], ['the administrator of the product', desk('PRODUCT_ADMIN')]])('is %s', async (_name, actor) => {
      const keys = await article();
      const { pathId, version } = expectOk(await new CreateLearningPath(deps).execute({ actor, productId: PRODUCT.toUpperCase(), content: content([keys.toUpperCase()]) }));
      expect([version, await stored(pathId)]).toEqual([1, expect.objectContaining({ productId: PRODUCT, status: 'DRAFT', content: content([keys]) })]);
      expect(expectOk(await new ChangeLearningPath(deps).execute({ actor, pathId: pathId.toUpperCase(), expectedVersion: 1, content: content([keys], { title: 'Otra' }) }))).toEqual({ version: 2 });
      expect(expectOk(await new PublishLearningPath(deps).execute({ actor, pathId, expectedVersion: 2 }))).toEqual({ version: 3 });
      expect(expectOk(await new ArchiveLearningPath(deps).execute({ actor, pathId, expectedVersion: 3 }))).toEqual({ version: 4 });
      expect(expectOk(await new RestoreLearningPath(deps).execute({ actor, pathId, expectedVersion: 4 }))).toEqual({ version: 5 });
      expect(await stored(pathId)).toMatchObject({ status: 'DRAFT', content: { title: 'Otra' } });
    });

    it.each(others)('is not %s, who is not even told that one exists', async (_name, actor) => {
      const pathId = await published([await article()]);
      const before = paths.outbox.length;
      expectErr(await new CreateLearningPath(deps).execute({ actor, productId: PRODUCT, content: content([], { title: '' }) }), ArticleNotAllowedError);
      expectErr(await new ChangeLearningPath(deps).execute({ actor, pathId, expectedVersion: 2, content: content() }), LearningPathNotFoundError);
      for (const Change of [PublishLearningPath, ArchiveLearningPath, RestoreLearningPath]) expectErr(await new Change(deps).execute({ actor, pathId, expectedVersion: 2 }), LearningPathNotFoundError);
      expectErr(await new ListLearningPaths(reading()).execute({ actor, productId: PRODUCT }), ArticleNotAllowedError);
      expectErr(await new GetLearningPath(reading()).execute({ actor, pathId }), LearningPathNotFoundError);
      expect(paths.outbox).toHaveLength(before);
    });
  });

  describe('its articles', () => {
    it('are of the product, and none that is archived is added', async () => {
      for (const articleId of [await article('PUBLISHED', OTHER_PRODUCT), await article('ARCHIVED'), GHOST]) {
        expect(expectErr(await new CreateLearningPath(deps).execute({ actor: editor, productId: PRODUCT, content: content([articleId]) }), InvalidLearningPathError)).toMatchObject({ field: 'articleIds', reason: 'INVALID' });
      }
      expect(paths.outbox).toEqual([]);
    });

    it('may be drafts, and one that was archived since stays', async () => {
      const [keys, draft] = [await article(), await article('DRAFT')];
      const pathId = await create([keys, draft]);
      const old = (await articles.findById(keys)).unwrap();
      expectOk(old.archive(contexts().create({ actor: editor })));
      expectOk(await articles.save(old));
      expectOk(await new ChangeLearningPath(deps).execute({ actor: editor, pathId, expectedVersion: 1, content: content([draft, keys]) }));
      expect((await stored(pathId)).content.articleIds).toEqual([draft, keys]);
    });

    it('give the customers something to read before it is published, and after', async () => {
      const [keys, draft] = [await article(), await article('DRAFT')];
      const pathId = await create([draft]);
      expect(expectErr(await new PublishLearningPath(deps).execute({ actor: editor, pathId, expectedVersion: 1 }), InvalidLearningPathError)).toMatchObject({ field: 'articleIds', reason: 'NONE_PUBLISHED' });
      expectOk(await new ChangeLearningPath(deps).execute({ actor: editor, pathId, expectedVersion: 1, content: content([draft, keys]) }));
      expectOk(await new PublishLearningPath(deps).execute({ actor: editor, pathId, expectedVersion: 2 }));
      expect(expectErr(await new ChangeLearningPath(deps).execute({ actor: editor, pathId, expectedVersion: 3, content: content([draft]) }), InvalidLearningPathError)).toMatchObject({ field: 'articleIds', reason: 'NONE_PUBLISHED' });
      expect((await stored(pathId)).content.articleIds).toEqual([draft, keys]);
    });
  });

  it('needs a product that exists, and keeps a bounded number of them', async () => {
    expect(expectErr(await new CreateLearningPath(deps).execute({ actor: dojo('EDITOR', GHOST), productId: GHOST, content: content() }), InvalidLearningPathError)).toMatchObject({ field: 'productId', reason: 'INVALID' });
    for (let n = 0; n < MAX_PATHS; n += 1) await create();
    expect(expectErr(await new CreateLearningPath(deps).execute({ actor: editor, productId: PRODUCT, content: content() }), LearningPathLimitReachedError).limit).toBe(MAX_PATHS);
  });

  it('gives a conflict to whoever changes what somebody else changed, and answers the same version when nothing changes', async () => {
    const pathId = await create();
    expectOk(await new ChangeLearningPath(deps).execute({ actor: editor, pathId, expectedVersion: 1, content: content([], { title: 'La primera' }) }));
    expectErr(await new ChangeLearningPath(deps).execute({ actor: editor, pathId, expectedVersion: 1, content: content([], { title: 'La segunda' }) }), ConcurrencyError);
    expectErr(await new ArchiveLearningPath(deps).execute({ actor: editor, pathId, expectedVersion: 1 }), ConcurrencyError);
    expect(expectOk(await new ChangeLearningPath(deps).execute({ actor: editor, pathId, expectedVersion: 2, content: content([], { title: 'La primera' }) }))).toEqual({ version: 2 });
    expect(paths.outbox.map(({ type }) => type)).toEqual([LEARNING_PATH_CREATED, LEARNING_PATH_UPDATED]);
  });

  it('is not published while it is archived', async () => {
    const pathId = await create([await article()]);
    expectOk(await new ArchiveLearningPath(deps).execute({ actor: editor, pathId, expectedVersion: 1 }));
    expectErr(await new PublishLearningPath(deps).execute({ actor: editor, pathId, expectedVersion: 2 }), LearningPathArchivedError);
    expect(paths.outbox.map(({ type }) => type)).not.toContain(LEARNING_PATH_PUBLISHED);
  });

  describe('as its editors see them', () => {
    it('are all of them, the last changed first, with how many people finished each', async () => {
      const keys = await article();
      const english = { language: 'en', title: 'First steps', description: 'To begin.' } as const;
      const first = await published([keys], { translations: [english] });
      clock.advance({ minutes: 1 });
      const second = await create([], { title: 'Otra' });
      for (const contactId of [ANA, BETO]) await progress.complete({ id: ids.next(), contactId, productId: PRODUCT, articleId: keys, number: 1, at: clock.now() });
      await progress.finish({ productId: PRODUCT, pathId: first, articleIds: [keys], at: clock.now() });
      const by = { agentId: EDITH, displayName: 'Edith Paz' };
      expect(expectOk(await new ListLearningPaths(reading()).execute({ actor: editor, productId: PRODUCT.toUpperCase() }))).toEqual([
        { id: second, status: 'DRAFT', title: 'Otra', languages: ['es'], articleIds: [], certificate: false, exam: null, finishers: 0, updatedAt: clock.now(), updatedBy: by },
        { id: first, status: 'PUBLISHED', title: 'Primeros pasos', languages: ['es', 'en'], articleIds: [keys], certificate: false, exam: null, finishers: 2, updatedAt: new Date('2027-01-03T12:00:00.000Z'), updatedBy: by },
      ]);
      expect(expectOk(await new GetLearningPath(reading()).execute({ actor: editor, pathId: first.toUpperCase() }))).toEqual({
        id: first, productId: PRODUCT, version: 2, status: 'PUBLISHED', title: 'Primeros pasos', description: 'Para empezar.', articleIds: [keys], certificate: false, language: 'es', translations: [english], updatedAt: new Date('2027-01-03T12:00:00.000Z'), updatedBy: by,
      });
    });
  });

  describe('what ends each of them', () => {
    const examOf = async (pathId: string, articleId: string, enabled: boolean): Promise<void> => {
      const ctx = contexts().create({ actor: editor });
      const found = await exams.findById(pathId);
      const exam = found.isSome() ? found.unwrap() : Exam.initial({ kind: 'PATH', id: pathId, productId: PRODUCT });
      const question = { id: id('f1'), kind: 'TRUE_FALSE' as const, text: '¿Se cierra solo?', options: [], answer: false, reviewArticleId: articleId };
      expectOk(exam.change({ enabled, passMark: 80, attemptsPerDay: 3, shuffled: false, certificate: false, questions: [question] }, ctx));
      expectOk(await exams.save(exam));
    };

    it('is said in the list: whether it gives a certificate, and how many questions its exam asks while it is on (ADR-0170 §6, §7)', async () => {
      const keys = await article();
      const pathId = await published([keys], { certificate: true });
      await examOf(pathId, keys, true);
      const listed = async () => expectOk(await new ListLearningPaths(reading()).execute({ actor: editor, productId: PRODUCT }))[0];
      expect(await listed()).toMatchObject({ certificate: true, exam: { questionCount: 1 } });
      await examOf(pathId, keys, false);
      expect(await listed()).toMatchObject({ certificate: true, exam: null });
    });
  });

  describe('who completed something', () => {
    let keys: string;
    let pathId: string;
    beforeEach(async () => {
      keys = await article();
      pathId = await published([keys]);
      for (const contactId of [ANA, BETO, CARLA]) {
        clock.advance({ minutes: 1 });
        await progress.complete({ id: ids.next(), contactId, productId: PRODUCT, articleId: keys, number: 1, at: clock.now() });
      }
      await progress.finish({ productId: PRODUCT, pathId, articleIds: [keys], at: clock.now(), contactId: ANA });
    });
    const ofArticle = () => new ListArticleCompleters({ ...reading(), people });
    const ofPath = () => new ListPathCompleters({ ...reading(), people });
    const at = (minute: number): Date => new Date(Date.UTC(2027, 0, 3, 12, minute));

    it('is told to an editor by name and company, the last one first, a page at a time', async () => {
      expect(expectOk(await ofPath().execute({ actor: editor, pathId: pathId.toUpperCase() }))).toEqual({ total: 1, people: [{ contactId: ANA, name: 'Ana Rivas', company: 'Constructora Uno', completedAt: at(3), certificate: null }], nextCursor: null });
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
      const [ofAna, ofBeto, finished] = [await issue(ANA, 'ARTICLE', keys), await issue(BETO, 'ARTICLE', keys, 'Se emitió por error.'), await issue(ANA, 'PATH', pathId)];
      expect(expectOk(await ofArticle().execute({ actor: editor, articleId: keys })).people.map(({ contactId, certificate }) => [contactId, certificate])).toEqual([
        [BETO, { id: ofBeto, issuedAt: at(3), annulment: { at: at(3), reason: 'Se emitió por error.' } }],
        [ANA, { id: ofAna, issuedAt: at(3), annulment: null }],
      ]);
      expect(expectOk(await ofPath().execute({ actor: editor, pathId })).people.map(({ certificate }) => certificate?.id)).toEqual([finished]);
    });

    it('is not told to who only writes, nor to who has no role in it', async () => {
      expectErr(await ofArticle().execute({ actor: dojo('AUTHOR'), articleId: keys }), ArticleNotAllowedError);
      expectErr(await ofArticle().execute({ actor: desk('SUPERVISOR'), articleId: keys }), ArticleNotAllowedError);
      for (const actor of [dojo('EDITOR', OTHER_PRODUCT), customer]) expectErr(await ofArticle().execute({ actor, articleId: keys }), ArticleNotFoundError);
      for (const [, actor] of others) expectErr(await ofPath().execute({ actor, pathId }), LearningPathNotFoundError);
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
      expectErr(await ofPath().execute({ actor: editor, pathId, ...page }), InvalidListQueryError);
    });
  });
});

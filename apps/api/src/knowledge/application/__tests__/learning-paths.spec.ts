import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCertificateRepository } from '../../../../test/fakes/in-memory-certificate.repository.js';
import { InMemoryCourseRepository } from '../../../../test/fakes/in-memory-course.repository.js';
import { InMemoryLearningPathRepository } from '../../../../test/fakes/in-memory-learning-path.repository.js';
import { InMemoryLearningProgressStore } from '../../../../test/fakes/in-memory-learning-progress.store.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { ArticleNotAllowedError } from '../../domain/article.errors.js';
import { Course } from '../../domain/course.js';
import { InvalidLearningPathError, LearningPathLimitReachedError, LearningPathNotFoundError } from '../../domain/learning-path.errors.js';
import { MAX_PATHS } from '../../domain/learning-path.js';
import type { LearningPathContent } from '../../domain/learning-path.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';
import { GetLearningPath, ListLearningPathCompleters, ListLearningPaths } from '../learning-path-reading.js';
import { ArchiveLearningPath, ChangeLearningPath, CreateLearningPath, PublishLearningPath, RestoreLearningPath } from '../learning-path-writing.js';
import type { LearningPathWritingDeps } from '../learning-path-writing.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, GHOST, EDITH, ANA] = [id('aa'), id('ab'), id('af'), id('e0'), id('e1')];

const dojo = (role: KnowledgeRole, productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId, role }], teamIds: [] });
const desk = (role: ProductRole): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds: [] });
const editor = dojo('EDITOR');
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };
const others: ReadonlyArray<readonly [string, ActorRef]> = [['an author', dojo('AUTHOR')], ['a supervisor of Desk', desk('SUPERVISOR')], ['an editor of another product', dojo('EDITOR', OTHER_PRODUCT)], ['a customer', customer]];

/** ADR-0177 §3: the paths of a product, which its editors put together out of its courses, and who finished them. */
describe('the paths of a product', () => {
  let courses: InMemoryCourseRepository;
  let paths: InMemoryLearningPathRepository;
  let progress: InMemoryLearningProgressStore;
  let clock: FakeClock;
  let deps: LearningPathWritingDeps;
  let ids: FakeIdGenerator;
  const policy = new KnowledgeAccessPolicy();
  const contexts = () => new DefaultDomainContextFactory(clock, ids);
  const names = { displayNamesOf: () => Promise.resolve(new Map([[EDITH, 'Edith Paz']])) };
  const people = { namesOf: () => Promise.resolve(new Map([[ANA, { name: 'Ana Rivas', company: null }]])) };
  const reading = () => ({ learningPaths: paths, progress, policy, names, people, certificates: new InMemoryCertificateRepository() });

  beforeEach(() => {
    [courses, paths, progress] = [new InMemoryCourseRepository(), new InMemoryLearningPathRepository(), new InMemoryLearningProgressStore()];
    [clock, ids] = [new FakeClock(new Date('2027-01-03T12:00:00.000Z')), new FakeIdGenerator()];
    const products = { findMany: (wanted: readonly string[]) => Promise.resolve([PRODUCT, OTHER_PRODUCT].filter((product) => wanted.includes(product)).map((product) => ({ id: product, name: product, active: true }))) };
    deps = { learningPaths: paths, courses, products, policy, unitOfWork: new InMemoryUnitOfWork(), contexts: contexts() };
  });

  const course = async (status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' = 'PUBLISHED', productId = PRODUCT): Promise<string> => {
    const ctx = contexts().create({ actor: editor });
    const written = expectOk(Course.create({ productId, content: { title: 'Curso', description: 'd', articleIds: [id('a1')], certificate: false } }, ctx));
    if (status !== 'DRAFT') expectOk(written.publish(ctx));
    if (status === 'ARCHIVED') expectOk(written.archive(ctx));
    expectOk(await courses.save(written));
    return written.id;
  };
  const content = (courseIds: readonly string[] = [], overrides: Partial<LearningPathContent> = {}): LearningPathContent => ({ title: 'Ruta', description: 'Para empezar.', courseIds, certificate: false, language: 'es', translations: [], ...overrides });
  const create = async (courseIds: readonly string[] = [], overrides: Partial<LearningPathContent> = {}): Promise<string> => expectOk(await new CreateLearningPath(deps).execute({ actor: editor, productId: PRODUCT, content: content(courseIds, overrides) })).learningPathId;
  const stored = async (learningPathId: string) => (await paths.findById(learningPathId)).unwrap().toSnapshot();

  it.each<[string, ActorRef]>([['an editor', editor], ['the administrator of the product', desk('PRODUCT_ADMIN')]])('are put together, published, archived and restored by %s', async (_name, actor) => {
    const basics = await course();
    const { learningPathId, version } = expectOk(await new CreateLearningPath(deps).execute({ actor, productId: PRODUCT.toUpperCase(), content: content([basics.toUpperCase()]) }));
    expect(version).toBe(1);
    expect(expectOk(await new ChangeLearningPath(deps).execute({ actor, learningPathId, expectedVersion: 1, content: content([basics], { title: 'Otra' }) }))).toEqual({ version: 2 });
    expect(expectOk(await new PublishLearningPath(deps).execute({ actor, learningPathId, expectedVersion: 2 }))).toEqual({ version: 3 });
    expect(expectOk(await new ArchiveLearningPath(deps).execute({ actor, learningPathId, expectedVersion: 3 }))).toEqual({ version: 4 });
    expect(expectOk(await new RestoreLearningPath(deps).execute({ actor, learningPathId, expectedVersion: 4 }))).toEqual({ version: 5 });
    expect(await stored(learningPathId)).toMatchObject({ productId: PRODUCT, status: 'DRAFT', content: { title: 'Otra', courseIds: [basics] } });
  });

  it.each(others)('are not for %s, who is not even told that one exists', async (_name, actor) => {
    const learningPathId = await create();
    const before = paths.outbox.length;
    expectErr(await new CreateLearningPath(deps).execute({ actor, productId: PRODUCT, content: content() }), ArticleNotAllowedError);
    expectErr(await new ChangeLearningPath(deps).execute({ actor, learningPathId, expectedVersion: 1, content: content() }), LearningPathNotFoundError);
    for (const Change of [PublishLearningPath, ArchiveLearningPath, RestoreLearningPath]) expectErr(await new Change(deps).execute({ actor, learningPathId, expectedVersion: 1 }), LearningPathNotFoundError);
    expectErr(await new ListLearningPaths(reading()).execute({ actor, productId: PRODUCT }), ArticleNotAllowedError);
    expectErr(await new GetLearningPath(reading()).execute({ actor, learningPathId }), LearningPathNotFoundError);
    expectErr(await new ListLearningPathCompleters(reading()).execute({ actor, learningPathId }), LearningPathNotFoundError);
    expect(paths.outbox).toHaveLength(before);
  });

  it('take courses of their product that exist, and none that is archived is added', async () => {
    for (const courseId of [await course('PUBLISHED', OTHER_PRODUCT), await course('ARCHIVED'), GHOST]) {
      expect(expectErr(await new CreateLearningPath(deps).execute({ actor: editor, productId: PRODUCT, content: content([courseId]) }), InvalidLearningPathError)).toMatchObject({ field: 'courseIds', reason: 'INVALID' });
    }
    expect(paths.outbox).toEqual([]);
  });

  it('keep a course that was archived since', async () => {
    const [basics, more] = [await course(), await course('DRAFT')];
    const learningPathId = await create([basics, more]);
    const old = (await courses.findById(basics)).unwrap();
    expectOk(old.archive(contexts().create({ actor: editor })));
    expectOk(await courses.save(old));
    expectOk(await new ChangeLearningPath(deps).execute({ actor: editor, learningPathId, expectedVersion: 1, content: content([more, basics]) }));
    expect((await stored(learningPathId)).content.courseIds).toEqual([more, basics]);
  });

  it('have a published course before they are published, and after', async () => {
    const [basics, draft] = [await course(), await course('DRAFT')];
    const learningPathId = await create([draft]);
    expect(expectErr(await new PublishLearningPath(deps).execute({ actor: editor, learningPathId, expectedVersion: 1 }), InvalidLearningPathError)).toMatchObject({ field: 'courseIds', reason: 'NONE_PUBLISHED' });
    expectOk(await new ChangeLearningPath(deps).execute({ actor: editor, learningPathId, expectedVersion: 1, content: content([draft, basics]) }));
    expectOk(await new PublishLearningPath(deps).execute({ actor: editor, learningPathId, expectedVersion: 2 }));
    expect(expectErr(await new ChangeLearningPath(deps).execute({ actor: editor, learningPathId, expectedVersion: 3, content: content([draft]) }), InvalidLearningPathError)).toMatchObject({ reason: 'NONE_PUBLISHED' });
  });

  it('need a product that exists, and a product keeps a bounded number of them, archived ones included', async () => {
    expect(expectErr(await new CreateLearningPath(deps).execute({ actor: dojo('EDITOR', GHOST), productId: GHOST, content: content() }), InvalidLearningPathError)).toMatchObject({ field: 'productId', reason: 'INVALID' });
    expectOk(await new ArchiveLearningPath(deps).execute({ actor: editor, learningPathId: await create(), expectedVersion: 1 }));
    for (let n = 1; n < MAX_PATHS; n += 1) await create();
    expect(expectErr(await new CreateLearningPath(deps).execute({ actor: editor, productId: PRODUCT, content: content() }), LearningPathLimitReachedError).limit).toBe(MAX_PATHS);
  });

  it('give a conflict to whoever changes what somebody else changed', async () => {
    const learningPathId = await create();
    expectErr(await new ArchiveLearningPath(deps).execute({ actor: editor, learningPathId, expectedVersion: 0 }), ConcurrencyError);
  });

  it('are listed for their editors with how many finished each, whole when opened, and with who finished them', async () => {
    const basics = await course();
    const learningPathId = await create([basics]);
    await progress.complete({ id: ids.next(), contactId: ANA, productId: PRODUCT, articleId: id('a1'), number: 1, at: clock.now() });
    await progress.finish({ productId: PRODUCT, courseId: basics, articleIds: [id('a1')], at: clock.now() });
    await progress.finishPath({ productId: PRODUCT, learningPathId, courseIds: [basics] });
    const by = { agentId: EDITH, displayName: 'Edith Paz' };
    expect(expectOk(await new ListLearningPaths(reading()).execute({ actor: editor, productId: PRODUCT.toUpperCase() }))).toEqual([
      { id: learningPathId, status: 'DRAFT', title: 'Ruta', languages: ['es'], courseIds: [basics], certificate: false, finishers: 1, updatedAt: clock.now(), updatedBy: by },
    ]);
    expect(expectOk(await new GetLearningPath(reading()).execute({ actor: editor, learningPathId: learningPathId.toUpperCase() }))).toEqual({
      id: learningPathId, productId: PRODUCT, version: 1, status: 'DRAFT', title: 'Ruta', description: 'Para empezar.', courseIds: [basics], certificate: false, language: 'es', translations: [], updatedAt: clock.now(), updatedBy: by,
    });
    expect(expectOk(await new ListLearningPathCompleters(reading()).execute({ actor: editor, learningPathId }))).toEqual({ total: 1, people: [{ contactId: ANA, name: 'Ana Rivas', company: null, completedAt: clock.now(), certificate: null }], nextCursor: null });
  });
});

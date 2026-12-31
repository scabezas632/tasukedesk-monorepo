import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAcademyPortalRepository } from '../../../../test/fakes/in-memory-academy-portal.repository.js';
import { InMemoryArticleEditingStore } from '../../../../test/fakes/in-memory-article-editing.store.js';
import { InMemoryArticleCaptionsRepository, InMemoryArticleImageRepository, InMemoryArticleVideoRepository } from '../../../../test/fakes/in-memory-article-file.repository.js';
import { InMemoryArticleRepository, InMemoryArticleVersionRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { InMemoryCourseRepository } from '../../../../test/fakes/in-memory-course.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { lengthsOf } from '../../../../test/support/article-lengths.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { ArticleLimitReachedError, ArticleNotAllowedError, ArticleNotFoundError, ArticleNotPublishedError, ArticleWithoutChangesError, InvalidArticleError } from '../../domain/article.errors.js';
import { ARTICLE_CREATED, ARTICLE_PUBLISHED, MAX_ARTICLES } from '../../domain/article.js';
import type { ArticleContent } from '../../domain/article.js';
import type { KnowledgeSettingsChanges } from '../../domain/knowledge-settings.js';
import { Course } from '../../domain/course.js';
import { AcademyPages } from '../academy-pages.js';
import { AnnounceArticleEditing, LeaveArticleEditing } from '../article-editing.js';
import { GetArticle, GetArticleVersion, ListArticles, ListArticleVersions, ListKnowledgeTopics } from '../article-reading.js';
import { ChangeArticleReview, ListKnowledgeAuthors, RenewArticle } from '../article-review.js';
import { ArchiveArticle, CreateArticle, DiscardArticleDraft, PublishArticle, RestoreArticle, SaveArticleDraft } from '../article-writing.js';
import type { ArticleWritingDeps } from '../article-writing.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';
import type { KnowledgeAuthor } from '../ports/knowledge-author.directory.js';
import type { KnowledgeTopic } from '../ports/knowledge-topic.directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const OLD_TOPIC = '00000000-0000-7000-8000-0000000000c2';
const UNKNOWN = '00000000-0000-7000-8000-0000000000ff';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const LUIS = '00000000-0000-7000-8000-0000000000e2';
const DAY = 24 * 60; // minutes

const dojo = (role: KnowledgeRole, agentId = ANA, productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId, role }], teamIds: [] });
const desk = (role: ProductRole, agentId = ANA): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds: [] });
const author = dojo('AUTHOR');
const editor = dojo('EDITOR', LUIS);
const admin = desk('PRODUCT_ADMIN');
const reader = desk('VIEWER');
const outsider = dojo('EDITOR', LUIS, OTHER_PRODUCT);
const organizationAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: LUIS, tenantAdmin: true, memberships: [], teamIds: [] };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };

const content = (overrides: Partial<ArticleContent> = {}): ArticleContent => ({ title: 'Cambiar la clave', summary: 'Los pasos.', text: '# Pasos', topicIds: [TOPIC], language: 'es', video: null, captionsId: null, audioId: null, screen: null, ...overrides });

describe('the articles of a product (ADR-0170 §1, §9)', () => {
  let articles: InMemoryArticleRepository;
  let versions: InMemoryArticleVersionRepository;
  let editing: InMemoryArticleEditingStore;
  let clock: FakeClock;
  let topics: KnowledgeTopic[];
  let authors: KnowledgeAuthor[];
  let settings: InMemoryKnowledgeSettingsRepository;
  let courses: InMemoryCourseRepository;
  let deps: ArticleWritingDeps;
  const names = { displayNamesOf: (ids: readonly string[]) => Promise.resolve(new Map([[ANA, 'Ana Rivas'], [LUIS, 'Luis Mora']].filter(([id]) => ids.includes(id as string)) as Array<[string, string]>)) };
  const authorDirectory = { authorsOf: (productId: string) => Promise.resolve(productId === PRODUCT ? authors : []) };
  const topicDirectory = { topicsOf: (productId: string) => Promise.resolve(topics.filter((topic) => topic.productId === productId)) };

  beforeEach(() => {
    articles = new InMemoryArticleRepository();
    versions = new InMemoryArticleVersionRepository();
    editing = new InMemoryArticleEditingStore();
    settings = new InMemoryKnowledgeSettingsRepository();
    courses = new InMemoryCourseRepository();
    clock = new FakeClock(new Date('2026-12-24T12:00:00.000Z'));
    topics = [
      { id: TOPIC, productId: PRODUCT, name: 'Cuenta', parentTopicId: null, depth: 1, archived: false },
      { id: OLD_TOPIC, productId: PRODUCT, name: 'Antiguo', parentTopicId: null, depth: 1, archived: true },
    ];
    authors = [{ agentId: ANA, displayName: 'Ana Rivas' }, { agentId: LUIS, displayName: 'Luis Mora' }];
    deps = {
      articles,
      versions,
      files: { image: new InMemoryArticleImageRepository(), video: new InMemoryArticleVideoRepository(), captions: new InMemoryArticleCaptionsRepository() },
      topics: topicDirectory,
      authors: authorDirectory,
      products: { findMany: (ids) => Promise.resolve(ids.includes(PRODUCT) ? [{ id: PRODUCT, name: 'Mesa de ayuda', active: true }] : []) },
      policy: new KnowledgeAccessPolicy(),
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()),
    };
  });

  /** The same as it is told: with its video and its subtitles, of which there are none. */
  const told = () => ({ title: 'Cambiar la clave', summary: 'Los pasos.', text: '# Pasos', topicIds: [TOPIC], language: 'es', video: null, videos: [], captions: null });
  const reading = () => ({ articles, lengths: lengthsOf(articles), versions, videos: new InMemoryArticleVideoRepository(), captions: new InMemoryArticleCaptionsRepository(), topics: topicDirectory, authors: authorDirectory, settings, pages: new AcademyPages({ settings, portals: new InMemoryAcademyPortalRepository(), owners: { groupsWith: () => Promise.resolve([]) }, domains: [] }), courses, names, clock, policy: new KnowledgeAccessPolicy() });
  const presence = () => ({ articles, editing, names, clock, policy: new KnowledgeAccessPolicy() });
  const create = async (overrides: Partial<ArticleContent> = {}): Promise<string> => expectOk(await new CreateArticle(deps).execute({ actor: author, productId: PRODUCT, content: content(overrides) })).articleId;
  const versionOf = async (articleId: string): Promise<number> => (await articles.findById(articleId)).unwrap().version;
  const publish = async (articleId: string): Promise<void> => void expectOk(await new PublishArticle(deps).execute({ actor: editor, articleId, expectedVersion: await versionOf(articleId) }));

  describe('who writes and who publishes', () => {
    it.each<[string, ActorRef]>([['an author', author], ['an editor', editor], ['the product administrator', admin]])('%s writes a draft', async (_name, actor) => {
      const saved = expectOk(await new CreateArticle(deps).execute({ actor, productId: PRODUCT.toUpperCase(), content: content() }));
      expect(saved.version).toBe(1);
      expect((await articles.findById(saved.articleId)).unwrap().toSnapshot()).toMatchObject({ productId: PRODUCT, status: 'DRAFT', draft: content() });
      expect(articles.outbox.map((event) => event.type)).toEqual([ARTICLE_CREATED]);
    });

    it.each<[string, ActorRef]>([['somebody who only reads', reader], ['an editor of another product', outsider], ['the organization administrator without a role', organizationAdmin], ['a customer', customer]])(
      'refuses %s, before looking at what they wrote',
      async (_name, actor) => {
        expectErr(await new CreateArticle(deps).execute({ actor, productId: PRODUCT, content: content({ title: '' }) }), ArticleNotAllowedError);
        expect(articles.outbox).toEqual([]);
      },
    );

    it('lets an author save and discard a draft, and never publish, archive or restore', async () => {
      const articleId = await create();
      expect(expectOk(await new SaveArticleDraft(deps).execute({ actor: author, articleId, expectedVersion: 1, content: content({ title: 'Otra' }) }))).toEqual({ version: 2 });
      for (const Change of [PublishArticle, ArchiveArticle, RestoreArticle]) expectErr(await new Change(deps).execute({ actor: author, articleId, expectedVersion: 2 }), ArticleNotAllowedError);
      await publish(articleId);
      expectOk(await new SaveArticleDraft(deps).execute({ actor: author, articleId, expectedVersion: 3, content: content({ title: 'Tercera' }) }));
      expect(expectOk(await new DiscardArticleDraft(deps).execute({ actor: author, articleId, expectedVersion: 4 }))).toEqual({ version: 5 });
    });

    it('tells whoever only reads that a draft does not exist, and that a published article is not theirs to change', async () => {
      const articleId = await create();
      const save = (actor: ActorRef) => new SaveArticleDraft(deps).execute({ actor, articleId, expectedVersion: 1, content: content() });
      expectErr(await save(reader), ArticleNotFoundError);
      expectErr(await save(outsider), ArticleNotFoundError);
      await publish(articleId);
      expectErr(await save(reader), ArticleNotAllowedError);
      expectErr(await save(outsider), ArticleNotFoundError);
      expectErr(await new SaveArticleDraft(deps).execute({ actor: author, articleId: 'nada', expectedVersion: 1, content: content() }), ArticleNotFoundError);
    });
  });

  describe('what an article needs', () => {
    it('needs a product that exists', async () => {
      const elsewhere = dojo('AUTHOR', ANA, OTHER_PRODUCT);
      expect(expectErr(await new CreateArticle(deps).execute({ actor: elsewhere, productId: OTHER_PRODUCT, content: content({ topicIds: [] }) }), InvalidArticleError)).toMatchObject({ field: 'productId' });
    });

    it.each([['an archived topic', OLD_TOPIC], ['a topic of nobody', UNKNOWN]])('refuses %s', async (_name, topicId) => {
      expect(expectErr(await new CreateArticle(deps).execute({ actor: author, productId: PRODUCT, content: content({ topicIds: [topicId] }) }), InvalidArticleError)).toMatchObject({ field: 'topicIds', reason: 'INVALID' });
    });

    it('keeps a topic it already had when that topic is archived later', async () => {
      const articleId = await create();
      topics = topics.map((topic) => ({ ...topic, archived: true }));
      expectOk(await new SaveArticleDraft(deps).execute({ actor: author, articleId, expectedVersion: 1, content: content({ title: 'Otra' }) }));
    });

    it('needs a topic to be published, unless the product has none to choose', async () => {
      const articleId = await create({ topicIds: [] });
      expect(expectErr(await new PublishArticle(deps).execute({ actor: editor, articleId, expectedVersion: 1 }), InvalidArticleError)).toMatchObject({ field: 'topicIds', reason: 'REQUIRED' });
      expect((await articles.findById(articleId)).unwrap().isPublished).toBe(false);
      topics = topics.filter((topic) => topic.archived);
      expectOk(await new PublishArticle(deps).execute({ actor: editor, articleId, expectedVersion: 1 }));
    });

    it('keeps a bounded number per product', async () => {
      articles.countByProduct = () => Promise.resolve(MAX_ARTICLES);
      expect(expectErr(await new CreateArticle(deps).execute({ actor: author, productId: PRODUCT, content: content() }), ArticleLimitReachedError).limit).toBe(MAX_ARTICLES);
    });
  });

  describe('two people at once (ADR-0170 §1)', () => {
    it('gives the second one a conflict and leaves what the first one saved', async () => {
      const articleId = await create();
      expectOk(await new SaveArticleDraft(deps).execute({ actor: author, articleId, expectedVersion: 1, content: content({ title: 'La de Ana' }) }));
      expectErr(await new SaveArticleDraft(deps).execute({ actor: editor, articleId, expectedVersion: 1, content: content({ title: 'La de Luis' }) }), ConcurrencyError);
      expect((await articles.findById(articleId)).unwrap().toSnapshot().draft?.title).toBe('La de Ana');
    });

    it('never publishes a draft the editor did not read', async () => {
      const articleId = await create();
      expectOk(await new SaveArticleDraft(deps).execute({ actor: author, articleId, expectedVersion: 1, content: content({ title: 'Cambiada' }) }));
      expectErr(await new PublishArticle(deps).execute({ actor: editor, articleId, expectedVersion: 1 }), ConcurrencyError);
      expect(articles.outbox.map((event) => event.type)).not.toContain(ARTICLE_PUBLISHED);
    });

    it('answers the same version when nothing changed', async () => {
      const articleId = await create();
      expect(expectOk(await new SaveArticleDraft(deps).execute({ actor: author, articleId, expectedVersion: 1, content: content() }))).toEqual({ version: 1 });
    });

    it('says who else is editing it now, until they leave or stop saying so', async () => {
      const articleId = await create();
      const announce = (actor: ActorRef) => new AnnounceArticleEditing(presence()).execute({ actor, articleId });
      expect(expectOk(await announce(author))).toEqual([]);
      expect(expectOk(await announce(editor))).toEqual([{ agentId: ANA, displayName: 'Ana Rivas' }]);
      expectOk(await new LeaveArticleEditing(presence()).execute({ actor: author, articleId }));
      expect(expectOk(await announce(editor))).toEqual([]);
      expect(expectOk(await announce(author))).toEqual([{ agentId: LUIS, displayName: 'Luis Mora' }]);
      clock.advance({ seconds: 61 });
      expect(expectOk(await announce(author))).toEqual([]);
    });

    it('is only for those who write', async () => {
      const articleId = await create();
      expectErr(await new AnnounceArticleEditing(presence()).execute({ actor: reader, articleId }), ArticleNotFoundError);
      await publish(articleId);
      expectErr(await new AnnounceArticleEditing(presence()).execute({ actor: reader, articleId }), ArticleNotAllowedError);
      expectErr(await new LeaveArticleEditing(presence()).execute({ actor: outsider, articleId }), ArticleNotFoundError);
    });
  });

  describe('versions', () => {
    it('keeps every published version, as it was published', async () => {
      const articleId = await create();
      await publish(articleId);
      expectOk(await new SaveArticleDraft(deps).execute({ actor: author, articleId, expectedVersion: 2, content: content({ title: 'La segunda', text: '# Dos' }) }));
      clock.advance({ seconds: 60 });
      await publish(articleId);
      const listed = expectOk(await new ListArticleVersions(reading()).execute({ actor: author, articleId }));
      expect(listed).toEqual([
        { number: 2, language: 'es', title: 'La segunda', publishedAt: clock.now(), publishedBy: { agentId: LUIS, displayName: 'Luis Mora' } },
        { number: 1, language: 'es', title: 'Cambiar la clave', publishedAt: new Date('2026-12-24T12:00:00.000Z'), publishedBy: { agentId: LUIS, displayName: 'Luis Mora' } },
      ]);
      expect(expectOk(await new GetArticleVersion(reading()).execute({ actor: author, articleId, number: 1 }))).toMatchObject({ number: 1, content: told() });
      expectErr(await new GetArticleVersion(reading()).execute({ actor: author, articleId, number: 3 }), ArticleNotFoundError);
      expectErr(await new GetArticleVersion(reading()).execute({ actor: reader, articleId, number: 1 }), ArticleNotAllowedError);
      expectErr(await new ListArticleVersions(reading()).execute({ actor: reader, articleId }), ArticleNotAllowedError);
    });

    it('remembers which publication changed something that matters to who had completed it (ADR-0170 §5)', async () => {
      const articleId = await create();
      await publish(articleId);
      const again = async (text: string, changeMatters?: boolean): Promise<number> => {
        expectOk(await new SaveArticleDraft(deps).execute({ actor: author, articleId, expectedVersion: await versionOf(articleId), content: content({ text }) }));
        expectOk(await new PublishArticle(deps).execute({ actor: editor, articleId, expectedVersion: await versionOf(articleId), changeMatters }));
        return (await articles.findById(articleId)).unwrap().toSnapshot().mattersSince;
      };
      expect([await again('Dos'), await again('Tres', true), await again('Cuatro', false)]).toEqual([0, 3, 3]);
    });

    it('writes no version when there was nothing to publish', async () => {
      const articleId = await create();
      await publish(articleId);
      expectErr(await new PublishArticle(deps).execute({ actor: editor, articleId, expectedVersion: 2 }), ArticleWithoutChangesError);
      expect(await versions.listOf(articleId)).toHaveLength(1);
    });
  });

  describe('validity (ADR-0170 §3)', () => {
    const get = async (actor: ActorRef, articleId: string) => expectOk(await new GetArticle(reading()).execute({ actor, articleId }));
    const renew = async (actor: ActorRef, articleId: string) => new RenewArticle(deps).execute({ actor, articleId, expectedVersion: await versionOf(articleId) });
    const review = async (actor: ActorRef, articleId: string, ownerId: string, reviewOn: string | null) => new ChangeArticleReview(deps).execute({ actor, articleId, expectedVersion: await versionOf(articleId), ownerId, reviewOn });

    it('tells those who write who is in charge and when it is reviewed, and whoever only reads nothing of it', async () => {
      const articleId = await create();
      expect((await get(author, articleId)).review).toEqual({ owner: { agentId: ANA, displayName: 'Ana Rivas' }, on: null, state: null });
      await publish(articleId);
      expect((await get(author, articleId)).review).toEqual({ owner: { agentId: ANA, displayName: 'Ana Rivas' }, on: '2027-06-24', state: 'CURRENT' });
      expect((await get(reader, articleId)).review).toBeNull();
      const list = async (actor: ActorRef) => expectOk(await new ListArticles(reading()).execute({ actor, productId: PRODUCT }));
      clock.advance({ minutes: 200 * DAY });
      expect(await list(author)).toMatchObject([{ review: { owner: { agentId: ANA }, on: '2027-06-24', state: 'OVERDUE' } }]);
      expect(await list(reader)).toMatchObject([{ id: articleId, review: null }]);
    });

    it('is of nobody while the person in charge does not write in the product, and theirs again when they do', async () => {
      const articleId = await create();
      authors = authors.filter((person) => person.agentId !== ANA);
      expect((await get(editor, articleId)).review).toMatchObject({ owner: null });
      expect(expectOk(await new ListArticles(reading()).execute({ actor: editor, productId: PRODUCT }))).toMatchObject([{ review: { owner: null } }]);
      authors = [...authors, { agentId: ANA, displayName: 'Ana Rivas' }];
      expect((await get(editor, articleId)).review).toMatchObject({ owner: { agentId: ANA } });
    });

    it('lets the person in charge and any editor say it is still valid, and no other author', async () => {
      const articleId = await create();
      await publish(articleId);
      clock.advance({ minutes: 200 * DAY });
      const other = dojo('AUTHOR', LUIS);
      expectErr(await renew(other, articleId), ArticleNotAllowedError);
      expectErr(await renew(reader, articleId), ArticleNotAllowedError);
      expect(expectOk(await renew(author, articleId))).toEqual({ version: 3 });
      expect((await get(author, articleId)).review).toMatchObject({ on: '2028-01-12', state: 'CURRENT' });
      clock.advance({ minutes: DAY });
      expect(expectOk(await renew(editor, articleId))).toEqual({ version: 4 });
      expect(await new ListArticleVersions(reading()).execute({ actor: author, articleId }).then((result) => expectOk(result))).toHaveLength(1);
    });

    it('refuses to renew what is not published, and what somebody changed since it was read', async () => {
      const articleId = await create();
      expectErr(await renew(author, articleId), ArticleNotPublishedError);
      await publish(articleId);
      expectErr(await new RenewArticle(deps).execute({ actor: author, articleId, expectedVersion: 1 }), ConcurrencyError);
    });

    it('lets an editor name another person and another day, who has to write in the product', async () => {
      const articleId = await create();
      await publish(articleId);
      expectErr(await review(author, articleId, ANA, '2027-02-01'), ArticleNotAllowedError);
      expectOk(await review(editor, articleId, LUIS, '2027-02-01'));
      expect((await get(author, articleId)).review).toEqual({ owner: { agentId: LUIS, displayName: 'Luis Mora' }, on: '2027-02-01', state: 'CURRENT' });
      expect(expectErr(await review(editor, articleId, UNKNOWN, '2027-02-01'), InvalidArticleError)).toMatchObject({ field: 'ownerId', reason: 'INVALID' });
      expect(expectErr(await review(editor, articleId, LUIS, '2026-12-01'), InvalidArticleError)).toMatchObject({ field: 'reviewOn', reason: 'INVALID' });
    });

    it('gives an editor the people they may choose, and nobody else', async () => {
      const list = (actor: ActorRef) => new ListKnowledgeAuthors({ authors: authorDirectory, policy: new KnowledgeAccessPolicy() }).execute({ actor, productId: PRODUCT.toUpperCase() });
      expect(expectOk(await list(editor))).toEqual(authors);
      for (const actor of [author, reader, outsider, organizationAdmin, customer]) expectErr(await list(actor), ArticleNotAllowedError);
    });
  });

  describe('where the customers find it (ADR-0170 §1)', () => {
    const places = async (actor: ActorRef, articleId: string) => expectOk(await new GetArticle(reading()).execute({ actor, articleId })).places;
    const turnOn = async (changes: KnowledgeSettingsChanges): Promise<void> => {
      const own = await settings.of(PRODUCT);
      expectOk(own.change(changes, deps.contexts.create({ actor: admin })));
      expectOk(await settings.save(own));
    };
    const course = async (title: string, articleIds: readonly string[], state: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' = 'PUBLISHED'): Promise<string> => {
      const ctx = deps.contexts.create({ actor: editor });
      const made = expectOk(Course.create({ productId: PRODUCT, content: { title, description: 'En orden.', articleIds, certificate: false } }, ctx));
      if (state !== 'DRAFT') expectOk(made.publish(ctx));
      if (state === 'ARCHIVED') expectOk(made.archive(ctx));
      expectOk(await courses.save(made));
      return made.id;
    };
    const published = async (): Promise<string> => {
      const articleId = await create();
      await publish(articleId);
      return articleId;
    };

    it('tells whoever writes: in the widget, in the academy and in each published course that holds it, by title', async () => {
      const articleId = await published();
      const other = await published();
      await turnOn({ suggestsArticles: true, academyUrl: 'https://obrapro.example/academia' });
      const last = await course('Primeros pasos: etapa 10', [articleId]);
      const second = await course('Primeros pasos: etapa 2', [articleId]);
      const first = await course('Accesos', [other, articleId]);
      await course('Sin este', [other]);
      await course('En borrador', [articleId], 'DRAFT');
      await course('Archivada', [articleId], 'ARCHIVED');
      const expected = { widget: true, academy: true, courses: [{ id: first, title: 'Accesos' }, { id: second, title: 'Primeros pasos: etapa 2' }, { id: last, title: 'Primeros pasos: etapa 10' }] };
      expect(await places(author, articleId)).toEqual(expected);
      expect(await places(editor, articleId)).toEqual(expected);
    });

    it('says nowhere while the product offers no article and has no academy', async () => {
      expect(await places(author, await published())).toEqual({ widget: false, academy: false, courses: [] });
    });

    it('is not offered in the widget once its review passed, and is still in the academy', async () => {
      const articleId = await published();
      await turnOn({ suggestsArticles: true, academyUrl: 'https://obrapro.example/academia' });
      clock.advance({ minutes: 200 * DAY });
      expect(await places(author, articleId)).toMatchObject({ widget: false, academy: true });
    });

    it('says nothing to whoever only reads, nor of what is not published, and then reads neither the settings nor the courses', async () => {
      const draft = await create();
      const gone = await published();
      expectOk(await new ArchiveArticle(deps).execute({ actor: editor, articleId: gone, expectedVersion: await versionOf(gone) }));
      const live = await published();
      const untouched = () => Promise.reject(new Error('read'));
      const blind = new GetArticle({ ...reading(), settings: { of: untouched }, pages: { of: untouched }, courses: { listPublished: untouched } });
      for (const [actor, articleId] of [[reader, live], [author, draft], [author, gone]] as const) {
        expect(expectOk(await blind.execute({ actor, articleId })).places).toBeNull();
      }
    });
  });

  describe('what each one reads', () => {
    it('shows drafts, changes and archived articles to those who write, the last changed first', async () => {
      const first = await create({ title: 'Publicado' });
      await publish(first);
      clock.advance({ seconds: 1 });
      expectOk(await new SaveArticleDraft(deps).execute({ actor: author, articleId: first, expectedVersion: 2, content: content({ title: 'Con cambios' }) }));
      clock.advance({ seconds: 1 });
      const second = await create({ title: 'Borrador' });
      const listed = expectOk(await new ListArticles(reading()).execute({ actor: author, productId: PRODUCT }));
      expect(listed).toMatchObject([
        { id: second, status: 'DRAFT', title: 'Borrador', hasDraft: true, publishedAt: null, updatedBy: { displayName: 'Ana Rivas' } },
        { id: first, status: 'PUBLISHED', title: 'Con cambios', hasDraft: true, publishedAt: new Date('2026-12-24T12:00:00.000Z') },
      ]);
    });

    it('says how long what the customers read of each takes, whatever its draft says, and nothing of one they do not read (ADR-0178 §1)', async () => {
      const [read, archived] = [await create({ text: 'palabra '.repeat(600) }), await create()];
      await create({ title: 'Borrador' });
      for (const articleId of [read, archived]) await publish(articleId);
      expectOk(await new SaveArticleDraft(deps).execute({ actor: author, articleId: read, expectedVersion: 2, content: content({ text: 'Corto.' }) }));
      expectOk(await new ArchiveArticle(deps).execute({ actor: editor, articleId: archived, expectedVersion: 2 }));
      const listed = expectOk(await new ListArticles(reading()).execute({ actor: author, productId: PRODUCT }));
      expect(new Map(listed.map(({ id: articleId, minutes }) => [articleId, minutes]))).toEqual(new Map([[read, 3], [archived, null], [listed.find(({ status }) => status === 'DRAFT')?.id, null]]));
    });

    it('shows whoever only reads what is published, as it is published, and nothing about a draft', async () => {
      const articleId = await create();
      await create({ title: 'Borrador' });
      await publish(articleId);
      clock.advance({ seconds: 60 });
      expectOk(await new SaveArticleDraft(deps).execute({ actor: author, articleId, expectedVersion: 2, content: content({ title: 'Secreto' }) }));
      const at = new Date('2026-12-24T12:00:00.000Z');
      const by = { agentId: LUIS, displayName: 'Luis Mora' };
      expect(expectOk(await new ListArticles(reading()).execute({ actor: reader, productId: PRODUCT }))).toEqual([
        { id: articleId, status: 'PUBLISHED', title: 'Cambiar la clave', topicIds: [TOPIC], language: 'es', hasDraft: false, publishedAt: at, minutes: 1, updatedAt: at, updatedBy: by, review: null, translations: [] },
      ]);
      expect(expectOk(await new GetArticle(reading()).execute({ actor: reader, articleId }))).toMatchObject({ draft: null, published: { number: 1, content: told(), publishedBy: by }, updatedAt: at, updatedBy: by });
      expect(expectOk(await new GetArticle(reading()).execute({ actor: author, articleId }))).toMatchObject({ version: 3, draft: { title: 'Secreto' }, published: { number: 1 }, updatedBy: { displayName: 'Ana Rivas' } });
      expectOk(await new ArchiveArticle(deps).execute({ actor: editor, articleId, expectedVersion: 3 }));
      expectErr(await new GetArticle(reading()).execute({ actor: reader, articleId }), ArticleNotFoundError);
      expect(expectOk(await new ListArticles(reading()).execute({ actor: reader, productId: PRODUCT }))).toEqual([]);
    });

    it('answers nothing of a product to whoever has no role in it', async () => {
      const articleId = await create();
      await publish(articleId);
      for (const actor of [outsider, organizationAdmin, customer]) {
        expectErr(await new ListArticles(reading()).execute({ actor, productId: PRODUCT }), ArticleNotAllowedError);
        expectErr(await new GetArticle(reading()).execute({ actor, articleId }), ArticleNotFoundError);
        expectErr(await new ListKnowledgeTopics(reading()).execute({ actor, productId: PRODUCT }), ArticleNotAllowedError);
      }
    });

    it('gives whoever opens the product in Dojo its topics (S20), and says who is gone as nobody', async () => {
      expect(expectOk(await new ListKnowledgeTopics(reading()).execute({ actor: author, productId: PRODUCT }))).toEqual(topics);
      names.displayNamesOf = () => Promise.resolve(new Map<string, string>());
      await create();
      expect(expectOk(await new ListArticles(reading()).execute({ actor: author, productId: PRODUCT }))[0]?.updatedBy).toBeNull();
    });
  });
});

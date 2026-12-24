import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryArticleEditingStore } from '../../../../test/fakes/in-memory-article-editing.store.js';
import { InMemoryArticleImageRepository } from '../../../../test/fakes/in-memory-article-image.repository.js';
import { InMemoryArticleRepository, InMemoryArticleVersionRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { ArticleLimitReachedError, ArticleNotAllowedError, ArticleNotFoundError, ArticleWithoutChangesError, InvalidArticleError } from '../../domain/article.errors.js';
import { ARTICLE_CREATED, ARTICLE_PUBLISHED, MAX_ARTICLES } from '../../domain/article.js';
import type { ArticleContent } from '../../domain/article.js';
import { AnnounceArticleEditing, LeaveArticleEditing } from '../article-editing.js';
import { GetArticle, GetArticleVersion, ListArticles, ListArticleVersions, ListKnowledgeTopics } from '../article-reading.js';
import { ArchiveArticle, CreateArticle, DiscardArticleDraft, PublishArticle, RestoreArticle, SaveArticleDraft } from '../article-writing.js';
import type { ArticleWritingDeps } from '../article-writing.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';
import type { KnowledgeTopic } from '../ports/knowledge-topic.directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const OLD_TOPIC = '00000000-0000-7000-8000-0000000000c2';
const UNKNOWN = '00000000-0000-7000-8000-0000000000ff';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const LUIS = '00000000-0000-7000-8000-0000000000e2';

const dojo = (role: KnowledgeRole, agentId = ANA, productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId, role }], teamIds: [] });
const desk = (role: ProductRole, agentId = ANA): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds: [] });
const author = dojo('AUTHOR');
const editor = dojo('EDITOR', LUIS);
const admin = desk('PRODUCT_ADMIN');
const reader = desk('VIEWER');
const outsider = dojo('EDITOR', LUIS, OTHER_PRODUCT);
const organizationAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: LUIS, tenantAdmin: true, memberships: [], teamIds: [] };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };

const content = (overrides: Partial<ArticleContent> = {}): ArticleContent => ({ title: 'Cambiar la clave', summary: 'Los pasos.', text: '# Pasos', topicIds: [TOPIC], language: 'es', ...overrides });

describe('the articles of a product (ADR-0170 §1, §9)', () => {
  let articles: InMemoryArticleRepository;
  let versions: InMemoryArticleVersionRepository;
  let editing: InMemoryArticleEditingStore;
  let clock: FakeClock;
  let topics: KnowledgeTopic[];
  let deps: ArticleWritingDeps;
  const names = { displayNamesOf: (ids: readonly string[]) => Promise.resolve(new Map([[ANA, 'Ana Rivas'], [LUIS, 'Luis Mora']].filter(([id]) => ids.includes(id as string)) as Array<[string, string]>)) };
  const topicDirectory = { topicsOf: (productId: string) => Promise.resolve(topics.filter((topic) => topic.productId === productId)) };

  beforeEach(() => {
    articles = new InMemoryArticleRepository();
    versions = new InMemoryArticleVersionRepository();
    editing = new InMemoryArticleEditingStore();
    clock = new FakeClock(new Date('2026-12-24T12:00:00.000Z'));
    topics = [
      { id: TOPIC, productId: PRODUCT, name: 'Cuenta', parentTopicId: null, depth: 1, archived: false },
      { id: OLD_TOPIC, productId: PRODUCT, name: 'Antiguo', parentTopicId: null, depth: 1, archived: true },
    ];
    deps = {
      articles,
      versions,
      images: new InMemoryArticleImageRepository(),
      topics: topicDirectory,
      products: { findMany: (ids) => Promise.resolve(ids.includes(PRODUCT) ? [{ id: PRODUCT, name: 'Mesa de ayuda', active: true }] : []) },
      policy: new KnowledgeAccessPolicy(),
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()),
    };
  });

  const reading = () => ({ articles, versions, topics: topicDirectory, names, policy: new KnowledgeAccessPolicy() });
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
        { number: 2, title: 'La segunda', publishedAt: clock.now(), publishedBy: { agentId: LUIS, displayName: 'Luis Mora' } },
        { number: 1, title: 'Cambiar la clave', publishedAt: new Date('2026-12-24T12:00:00.000Z'), publishedBy: { agentId: LUIS, displayName: 'Luis Mora' } },
      ]);
      expect(expectOk(await new GetArticleVersion(reading()).execute({ actor: author, articleId, number: 1 }))).toMatchObject({ number: 1, content: content() });
      expectErr(await new GetArticleVersion(reading()).execute({ actor: author, articleId, number: 3 }), ArticleNotFoundError);
      expectErr(await new GetArticleVersion(reading()).execute({ actor: reader, articleId, number: 1 }), ArticleNotAllowedError);
      expectErr(await new ListArticleVersions(reading()).execute({ actor: reader, articleId }), ArticleNotAllowedError);
    });

    it('writes no version when there was nothing to publish', async () => {
      const articleId = await create();
      await publish(articleId);
      expectErr(await new PublishArticle(deps).execute({ actor: editor, articleId, expectedVersion: 2 }), ArticleWithoutChangesError);
      expect(await versions.listOf(articleId)).toHaveLength(1);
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

    it('shows whoever only reads what is published, as it is published, and nothing about a draft', async () => {
      const articleId = await create();
      await create({ title: 'Borrador' });
      await publish(articleId);
      clock.advance({ seconds: 60 });
      expectOk(await new SaveArticleDraft(deps).execute({ actor: author, articleId, expectedVersion: 2, content: content({ title: 'Secreto' }) }));
      const at = new Date('2026-12-24T12:00:00.000Z');
      const by = { agentId: LUIS, displayName: 'Luis Mora' };
      expect(expectOk(await new ListArticles(reading()).execute({ actor: reader, productId: PRODUCT }))).toEqual([
        { id: articleId, status: 'PUBLISHED', title: 'Cambiar la clave', topicIds: [TOPIC], language: 'es', hasDraft: false, publishedAt: at, updatedAt: at, updatedBy: by },
      ]);
      expect(expectOk(await new GetArticle(reading()).execute({ actor: reader, articleId }))).toMatchObject({ draft: null, published: { number: 1, content: content(), publishedBy: by }, updatedAt: at, updatedBy: by });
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

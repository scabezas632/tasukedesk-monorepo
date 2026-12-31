import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryArticleEditingStore } from '../../../../test/fakes/in-memory-article-editing.store.js';
import { InMemoryArticleCaptionsRepository, InMemoryArticleImageRepository, InMemoryArticleVideoRepository } from '../../../../test/fakes/in-memory-article-file.repository.js';
import { InMemoryArticleRepository, InMemoryArticleVersionRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { InMemoryCourseRepository } from '../../../../test/fakes/in-memory-course.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { lengthsOf } from '../../../../test/support/article-lengths.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { ArticleNotAllowedError, ArticleNotFoundError, ArticleNotPublishedError, InvalidArticleError } from '../../domain/article.errors.js';
import type { ArticleContent } from '../../domain/article.js';
import type { TranslationContent } from '../../domain/article-translation.js';
import { AnnounceArticleEditing } from '../article-editing.js';
import { GetArticle, GetArticleVersion, ListArticles, ListArticleVersions } from '../article-reading.js';
import { ConfirmArticleTranslation, DiscardArticleTranslation, PublishArticleTranslation, SaveArticleTranslation, WithdrawArticleTranslation } from '../article-translating.js';
import { CreateArticle, PublishArticle, SaveArticleDraft } from '../article-writing.js';
import type { ArticleWritingDeps } from '../article-writing.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const LUIS = '00000000-0000-7000-8000-0000000000e2';
const GONE = '00000000-0000-7000-8000-0000000000f9';

const dojo = (role: KnowledgeRole, agentId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role }], teamIds: [] });
const author = dojo('AUTHOR', ANA);
const editor = dojo('EDITOR', LUIS);
const reader: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'VIEWER' }], teamIds: [] };

const spanish = (overrides: Partial<ArticleContent> = {}): ArticleContent => ({ title: 'Cambiar la clave', summary: 'Los pasos.', text: '# Pasos', topicIds: [], language: 'es', video: null, captionsId: null, audioId: null, screen: null, ...overrides });
const english = (overrides: Partial<TranslationContent> = {}): TranslationContent => ({ title: 'Change the password', summary: 'The steps.', text: '# Steps', captionsId: null, audioId: null, screen: null, ...overrides });
/** The same as it is told: with the videos and the subtitles of that language, of which there are none. */
const told = () => ({ title: 'Change the password', summary: 'The steps.', text: '# Steps', videos: [], captions: null, audio: null, screen: null });

describe('an article in another language (ADR-0172 §4)', () => {
  let articles: InMemoryArticleRepository;
  let versions: InMemoryArticleVersionRepository;
  let editing: InMemoryArticleEditingStore;
  let clock: FakeClock;
  let deps: ArticleWritingDeps;
  const policy = new KnowledgeAccessPolicy();
  const people = [{ agentId: ANA, displayName: 'Ana Rivas' }, { agentId: LUIS, displayName: 'Luis Mora' }];
  const names = { displayNamesOf: (ids: readonly string[]) => Promise.resolve(new Map(people.filter(({ agentId }) => ids.includes(agentId)).map(({ agentId, displayName }) => [agentId, displayName]))) };
  const authors = { authorsOf: () => Promise.resolve(people) };
  const topics = { topicsOf: () => Promise.resolve([]) };

  beforeEach(() => {
    articles = new InMemoryArticleRepository();
    versions = new InMemoryArticleVersionRepository();
    editing = new InMemoryArticleEditingStore();
    clock = new FakeClock(new Date('2026-12-26T12:00:00.000Z'));
    deps = {
      articles,
      versions,
      files: { image: new InMemoryArticleImageRepository(), video: new InMemoryArticleVideoRepository(), captions: new InMemoryArticleCaptionsRepository() },
      topics,
      authors,
      products: { findMany: (ids) => Promise.resolve(ids.map((id) => ({ id, name: 'Mesa de ayuda', active: true }))) },
      policy,
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()),
    };
  });

  const reading = () => ({ articles, lengths: lengthsOf(articles), versions, videos: new InMemoryArticleVideoRepository(), captions: new InMemoryArticleCaptionsRepository(), topics, authors, settings: new InMemoryKnowledgeSettingsRepository(), pages: { of: () => Promise.resolve(null) }, courses: new InMemoryCourseRepository(), names, clock, policy });
  const versionOf = async (articleId: string): Promise<number> => (await articles.findById(articleId)).unwrap().version;
  const on = async (articleId: string) => ({ articleId, language: 'en' as const, expectedVersion: await versionOf(articleId) });
  const published = async (): Promise<string> => {
    const { articleId } = expectOk(await new CreateArticle(deps).execute({ actor: author, productId: PRODUCT, content: spanish() }));
    expectOk(await new PublishArticle(deps).execute({ actor: editor, articleId, expectedVersion: 1 }));
    return articleId;
  };
  const translate = async (articleId: string, content = english()): Promise<void> => void expectOk(await new SaveArticleTranslation(deps).execute({ actor: author, ...(await on(articleId)), content }));
  const inBoth = async (): Promise<string> => {
    const articleId = await published();
    await translate(articleId);
    expectOk(await new PublishArticleTranslation(deps).execute({ actor: editor, ...(await on(articleId)), original: 1 }));
    return articleId;
  };
  const publishAgain = async (articleId: string): Promise<void> => {
    expectOk(await new SaveArticleDraft(deps).execute({ actor: author, articleId, expectedVersion: await versionOf(articleId), content: spanish({ text: '# Pasos nuevos' }) }));
    expectOk(await new PublishArticle(deps).execute({ actor: editor, articleId, expectedVersion: await versionOf(articleId) }));
  };
  const get = async (actor: ActorRef, articleId: string) => expectOk(await new GetArticle(reading()).execute({ actor, articleId }));

  it('is written by an author and shown to the customers by an editor', async () => {
    const articleId = await published();
    expectErr(await new SaveArticleTranslation(deps).execute({ actor: reader, ...(await on(articleId)), content: english() }), ArticleNotAllowedError);
    await translate(articleId);
    const command = { ...(await on(articleId)), original: 1 };
    for (const Change of [PublishArticleTranslation, ConfirmArticleTranslation, WithdrawArticleTranslation]) expectErr(await new Change(deps).execute({ actor: author, ...command }), ArticleNotAllowedError);
    expectOk(await new PublishArticleTranslation(deps).execute({ actor: editor, ...command }));
    await translate(articleId, english({ title: 'Other' }));
    expectOk(await new DiscardArticleTranslation(deps).execute({ actor: author, ...(await on(articleId)) }));
    expectOk(await new WithdrawArticleTranslation(deps).execute({ actor: editor, ...(await on(articleId)) }));
    expect((await get(author, articleId)).translations).toMatchObject([{ language: 'en', draft: told(), published: null }]);
  });

  it('is not published before the original', async () => {
    const { articleId } = expectOk(await new CreateArticle(deps).execute({ actor: author, productId: PRODUCT, content: spanish() }));
    await translate(articleId);
    expectErr(await new PublishArticleTranslation(deps).execute({ actor: editor, ...(await on(articleId)), original: 1 }), ArticleNotPublishedError);
  });

  it('shows only files of the product', async () => {
    const articleId = await published();
    const save = new SaveArticleTranslation(deps).execute({ actor: author, ...(await on(articleId)), content: english({ text: `![One](attachment:${GONE})` }) });
    expect(expectErr(await save, InvalidArticleError)).toMatchObject({ field: 'text', reason: 'IMAGE_NOT_FOUND' });
  });

  it('keeps each publication as a version of the article, with its language and the topics of the original', async () => {
    const articleId = await inBoth();
    const listed = expectOk(await new ListArticleVersions(reading()).execute({ actor: author, articleId }));
    expect(listed).toMatchObject([{ number: 2, language: 'en', title: 'Change the password' }, { number: 1, language: 'es', title: 'Cambiar la clave' }]);
    expect(expectOk(await new GetArticleVersion(reading()).execute({ actor: author, articleId, number: 2 })).content).toEqual({ ...told(), topicIds: [], language: 'en', video: null });
  });

  describe('two people at once, one in each language', () => {
    it('lets both save what they wrote', async () => {
      const articleId = await inBoth();
      const expectedVersion = await versionOf(articleId);
      expectOk(await new SaveArticleDraft(deps).execute({ actor: author, articleId, expectedVersion, content: spanish({ title: 'La de Ana' }) }));
      expectOk(await new SaveArticleTranslation(deps).execute({ actor: editor, articleId, language: 'en', expectedVersion, content: english({ title: "Luis's" }) }));
      expect(await get(author, articleId)).toMatchObject({ draft: { title: 'La de Ana' }, translations: [{ draft: { title: "Luis's" } }] });
    });

    it('gives the second one in the same language a conflict', async () => {
      const articleId = await inBoth();
      const expectedVersion = await versionOf(articleId);
      const save = (actor: ActorRef, title: string) => new SaveArticleTranslation(deps).execute({ actor, articleId, language: 'en', expectedVersion, content: english({ title }) });
      expectOk(await save(author, "Ana's"));
      expectErr(await save(editor, "Luis's"), ConcurrencyError);
    });

    it('says who else is editing only to whoever is in the same one', async () => {
      const articleId = await published();
      const announce = (actor: ActorRef, language?: 'es' | 'en') => new AnnounceArticleEditing({ articles, editing, names, clock, policy }).execute({ actor, articleId, language });
      expectOk(await announce(author));
      expect(expectOk(await announce(editor, 'en'))).toEqual([]);
      expect(expectOk(await announce(editor, 'es'))).toEqual([people[0]]); // the original, said by its name
      expect(expectOk(await announce(author, 'en'))).toEqual([]);
    });
  });

  describe('«Por actualizar»', () => {
    const list = async (actor: ActorRef) => expectOk(await new ListArticles(reading()).execute({ actor, productId: PRODUCT }))[0]?.translations;

    it('is told to those who write, in the list and in the article, until it is published or confirmed', async () => {
      const articleId = await inBoth();
      expect(await list(author)).toEqual([{ language: 'en', hasDraft: false, published: true, outdated: false }]);
      await publishAgain(articleId);
      expect(await list(author)).toMatchObject([{ outdated: true }]);
      expect((await get(author, articleId)).translations).toMatchObject([{ outdated: true }]);
      expectOk(await new ConfirmArticleTranslation(deps).execute({ actor: editor, ...(await on(articleId)), original: 3 }));
      expect(await list(author)).toMatchObject([{ outdated: false }]);
      expect(await versions.listOf(articleId)).toHaveLength(3);
    });

    it('is not told to whoever only reads, nor that somebody is translating', async () => {
      const articleId = await published();
      await translate(articleId);
      expect([await list(reader), (await get(reader, articleId)).translations]).toEqual([[], []]);
      expectOk(await new PublishArticleTranslation(deps).execute({ actor: editor, ...(await on(articleId)), original: 1 }));
      await translate(articleId, english({ title: 'Other' }));
      await publishAgain(articleId);
      expect(await list(reader)).toEqual([{ language: 'en', hasDraft: false, published: true, outdated: false }]);
      expect((await get(reader, articleId)).translations).toMatchObject([{ language: 'en', draft: null, published: { number: 2, content: told(), publishedBy: people[1] }, outdated: false }]);
    });
  });

  it('is not found by whoever has no role in the product', async () => {
    const articleId = await published();
    const outsider: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: LUIS, tenantAdmin: true, memberships: [], teamIds: [] };
    expectErr(await new SaveArticleTranslation(deps).execute({ actor: outsider, ...(await on(articleId)), content: english() }), ArticleNotFoundError);
  });
});

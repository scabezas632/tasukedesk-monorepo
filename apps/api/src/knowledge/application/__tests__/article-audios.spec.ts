import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeKnowledgeCustomers } from '../../../../test/fakes/fake-knowledge-customers.js';
import { InMemoryArticleCaptionsRepository, InMemoryArticleImageRepository, InMemoryArticleVideoRepository } from '../../../../test/fakes/in-memory-article-file.repository.js';
import { InMemoryArticleVideoStore } from '../../../../test/fakes/in-memory-article-video.store.js';
import { InMemoryArticleRepository, InMemoryArticleVersionRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryCourseRepository } from '../../../../test/fakes/in-memory-course.repository.js';
import { InMemoryExamRepository } from '../../../../test/fakes/in-memory-exam.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { InMemoryLearningProgressStore } from '../../../../test/fakes/in-memory-learning-progress.store.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Some } from '../../../shared/kernel/result.js';
import type { TranslationDraft } from '../../domain/article-translation.js';
import { ArticleVideoNotFoundError } from '../../domain/article-video.errors.js';
import { newArticleVideo } from '../../domain/article-video.js';
import type { ArticleVideoVersion } from '../../domain/article-video.js';
import { InvalidArticleError } from '../../domain/article.errors.js';
import type { ArticleDraft } from '../../domain/article.js';
import { PublishArticleTranslation, SaveArticleTranslation } from '../article-translating.js';
import { WatchArticleVideo } from '../article-videos.js';
import { CreateArticle, PublishArticle, SaveArticleDraft } from '../article-writing.js';
import type { ArticleWritingDeps } from '../article-writing.js';
import { GetCustomerArticle, WatchCustomerArticleVideo } from '../customer-articles.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';
import { SweepUnusedArticleFiles } from '../sweep-unused-article-files.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const NOW = new Date('2026-12-25T12:00:00.000Z');
const VERSION: ArticleVideoVersion = { quality: '480p', width: 854, height: 480, size: 2000 };

const dojo = (role: KnowledgeRole): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role }], teamIds: [] });
const [author, editor] = [dojo('AUTHOR'), dojo('EDITOR')];
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };

describe('the video of an article heard in another language (ADR-0179 §6)', () => {
  const policy = new KnowledgeAccessPolicy();
  const customers = new FakeKnowledgeCustomers({ productIds: [PRODUCT], aliases: [] });
  let articles: InMemoryArticleRepository;
  let versions: InMemoryArticleVersionRepository;
  let courses: InMemoryCourseRepository;
  let videos: InMemoryArticleVideoRepository;
  let store: InMemoryArticleVideoStore;
  let clock: FakeClock;
  let writing: ArticleWritingDeps;
  let picture: string;

  const added = async (pictureOf?: string): Promise<string> => {
    const shown = pictureOf === undefined ? undefined : (await videos.find(PRODUCT, pictureOf)).unwrap();
    const made = expectOk(newArticleVideo({ productId: PRODUCT, duration: 90, versions: [VERSION] }, writing.contexts.create({ actor: author }), shown));
    await videos.add(made);
    await videos.markReady(made.id, clock.now());
    return made.id;
  };

  beforeEach(async () => {
    courses = new InMemoryCourseRepository();
    clock = new FakeClock(NOW);
    [articles, versions, videos, store] = [new InMemoryArticleRepository(), new InMemoryArticleVersionRepository(), new InMemoryArticleVideoRepository(), new InMemoryArticleVideoStore(clock)];
    writing = {
      articles,
      versions,
      files: { image: new InMemoryArticleImageRepository(), video: videos, captions: new InMemoryArticleCaptionsRepository() },
      topics: { topicsOf: () => Promise.resolve([]) },
      authors: { authorsOf: () => Promise.resolve([]) },
      products: { findMany: (asked) => Promise.resolve(asked.map((id) => ({ id, name: 'Mesa', active: true }))) },
      policy,
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()),
    };
    picture = await added();
  });

  const content = (id = picture): ArticleDraft => ({ title: 'Cambiar la clave', summary: 'Los pasos.', text: 'Hola', topicIds: [], language: 'es', video: { id, coverId: null } });
  const inEnglish = (change: Partial<TranslationDraft> = {}): TranslationDraft => ({ title: 'Change the password', summary: 'The steps.', text: 'Hello', ...change });
  const on = async (articleId: string) => ({ articleId, expectedVersion: (await articles.findById(articleId)).unwrap().version });
  const publish = async (articleId: string) => expectOk(await new PublishArticle(writing).execute({ actor: editor, ...(await on(articleId)) }));
  const saveEnglish = async (articleId: string, change: Partial<TranslationDraft>) => new SaveArticleTranslation(writing).execute({ actor: author, language: 'en', content: inEnglish(change), ...(await on(articleId)) });
  const publishEnglish = async (articleId: string) => {
    const original = (await articles.findById(articleId)).unwrap().published?.number ?? 0;
    return expectOk(await new PublishArticleTranslation(writing).execute({ actor: editor, language: 'en', original, ...(await on(articleId)) }));
  };
  const published = async (): Promise<string> => {
    const { articleId } = expectOk(await new CreateArticle(writing).execute({ actor: author, productId: PRODUCT, content: content() }));
    await publish(articleId);
    return articleId;
  };
  const drafted = async (articleId: string) => (await articles.findById(articleId)).unwrap().toSnapshot().translations[0]?.draft?.audioId;
  const audiosOf = async (articleId: string) =>
    expectOk(
      await new GetCustomerArticle({
        articles, customers, videos, captions: new InMemoryArticleCaptionsRepository(), topics: writing.topics,
        progress: new InMemoryLearningProgressStore(), exams: new InMemoryExamRepository(), settings: new InMemoryKnowledgeSettingsRepository(),
      }).execute({ actor: customer, articleId, language: 'es' }),
    ).video?.audios;
  const watched = (articleId: string, videoId: string) =>
    new WatchCustomerArticleVideo({ articles, customers, videos: new WatchArticleVideo({ videos, store: Some(store), policy, articles }) }).execute({ actor: customer, articleId, videoId });

  it('is one of the product, named by the translation, which keeps it when it says nothing of it', async () => {
    const [articleId, audio] = [await published(), await added(picture)];
    for (const gone of [randomUUID(), picture.replace(/^./, 'f')]) expect(expectErr(await saveEnglish(articleId, { audioId: gone }), InvalidArticleError)).toMatchObject({ field: 'audio', reason: 'AUDIO_NOT_FOUND' });
    expectOk(await saveEnglish(articleId, { audioId: audio.toUpperCase() }));
    expect(await drafted(articleId)).toBe(audio);
    expectOk(await saveEnglish(articleId, { title: 'Another' }));
    expect(await drafted(articleId)).toBe(audio);
    expectOk(await saveEnglish(articleId, { audioId: null }));
    expect(await drafted(articleId)).toBeNull();
  });

  it('is offered to a customer, whatever they read, once the translation is published', async () => {
    const [articleId, audio] = [await published(), await added(picture)];
    expectOk(await saveEnglish(articleId, { audioId: audio }));
    expect(await audiosOf(articleId)).toEqual([]);
    expectErr(await watched(articleId, audio), ArticleVideoNotFoundError);
    await publishEnglish(articleId);
    expect(await audiosOf(articleId)).toEqual([{ language: 'en', id: audio }]);
    expect(expectOk(await watched(articleId, audio))).toMatchObject({ id: audio, duration: 90, versions: [{ quality: '480p' }] });
  });

  it('is offered no more when the article shows another video, nor when it is a video of its own', async () => {
    const [articleId, audio] = [await published(), await added(picture)];
    expectOk(await saveEnglish(articleId, { audioId: audio }));
    await publishEnglish(articleId);
    expectOk(await new SaveArticleDraft(writing).execute({ actor: author, content: content(await added()), ...(await on(articleId)) }));
    expect(await audiosOf(articleId)).toHaveLength(1);
    await publish(articleId);
    expect(await audiosOf(articleId)).toEqual([]);
    expectOk(await saveEnglish(articleId, { audioId: await added() }));
    await publishEnglish(articleId);
    expect(await audiosOf(articleId)).toEqual([]);
  });

  it('is kept by the sweep while a translation, or a version of it, names it', async () => {
    const [articleId, before, now, unnamed] = [await published(), await added(picture), await added(picture), await added(picture)];
    expectOk(await saveEnglish(articleId, { audioId: before }));
    await publishEnglish(articleId);
    expectOk(await saveEnglish(articleId, { audioId: now }));
    await publishEnglish(articleId);
    clock.advance({ minutes: 8 * 24 * 60 });
    await new SweepUnusedArticleFiles({ kind: 'video', files: videos, articles, versions, courses, store, clock, logger: new FakeAppLogger() }).execute(TEST_TENANT_ID);
    expect(videos.all().map(({ id }) => id).sort()).toEqual([picture, before, now].sort());
    expect(videos.all().map(({ id }) => id)).not.toContain(unnamed);
  });
});

import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeKnowledgeCustomers } from '../../../../test/fakes/fake-knowledge-customers.js';
import { InMemoryArticleCaptionsRepository, InMemoryArticleImageRepository, InMemoryArticleVideoRepository } from '../../../../test/fakes/in-memory-article-file.repository.js';
import { InMemoryArticleRepository, InMemoryArticleVersionRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryCourseRepository } from '../../../../test/fakes/in-memory-course.repository.js';
import { InMemoryExamRepository } from '../../../../test/fakes/in-memory-exam.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { InMemoryLearningProgressStore } from '../../../../test/fakes/in-memory-learning-progress.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ArticleCaptionsNotFoundError, InvalidArticleCaptionsError } from '../../domain/article-captions.errors.js';
import { ArticleVideoNotFoundError } from '../../domain/article-video.errors.js';
import { newArticleVideo } from '../../domain/article-video.js';
import { ArticleNotAllowedError, InvalidArticleError } from '../../domain/article.errors.js';
import type { ArticleDraft } from '../../domain/article.js';
import type { TranslationDraft } from '../../domain/article-translation.js';
import { AddArticleCaptions, ReadArticleCaptions } from '../article-captions.js';
import { PublishArticleTranslation, SaveArticleTranslation } from '../article-translating.js';
import { ArchiveArticle, CreateArticle, PublishArticle, SaveArticleDraft } from '../article-writing.js';
import type { ArticleWritingDeps } from '../article-writing.js';
import { GetCustomerArticle, ReadCustomerArticleCaptions } from '../customer-articles.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';
import { NO_BYTES, SWEEP_UNUSED_FILES_TASKS, SweepUnusedArticleFiles, UNUSED_FILE_GRACE_MS } from '../sweep-unused-article-files.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const NOW = new Date('2026-12-29T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const CUES = [{ start: 0, end: 1500, text: 'Hola.' }, { start: 1500, end: 4000, text: 'Abre tu perfil.' }];

const dojo = (role: KnowledgeRole, productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId, role }], teamIds: [] });
const author = dojo('AUTHOR');
const editor = dojo('EDITOR');
const reader: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'VIEWER' }], teamIds: [] };
const outsider = dojo('EDITOR', OTHER_PRODUCT);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };
const foreigner: ActorRef = { ...customer, productId: OTHER_PRODUCT };

describe('the subtitles of the videos of the articles (ADR-0179 §5)', () => {
  let articles: InMemoryArticleRepository;
  let versions: InMemoryArticleVersionRepository;
  let courses: InMemoryCourseRepository;
  let videos: InMemoryArticleVideoRepository;
  let captions: InMemoryArticleCaptionsRepository;
  let scheduler: InMemoryScheduler;
  let clock: FakeClock;
  let writing: ArticleWritingDeps;
  let video: string;
  const policy = new KnowledgeAccessPolicy();

  const addedVideo = async (ready = true, productId = PRODUCT): Promise<string> => {
    const made = expectOk(newArticleVideo({ productId, duration: 90, versions: [{ quality: '480p', width: 854, height: 480, size: 10 }] }, writing.contexts.create({ actor: author })));
    await videos.add(made);
    if (ready) await videos.markReady(made.id, clock.now());
    return made.id;
  };

  beforeEach(async () => {
    courses = new InMemoryCourseRepository();
    clock = new FakeClock(NOW);
    [articles, versions, videos, captions] = [new InMemoryArticleRepository(), new InMemoryArticleVersionRepository(), new InMemoryArticleVideoRepository(), new InMemoryArticleCaptionsRepository()];
    const ids = new FakeIdGenerator();
    scheduler = new InMemoryScheduler(ids);
    writing = {
      articles,
      versions,
      files: { image: new InMemoryArticleImageRepository(), video: videos, captions },
      topics: { topicsOf: () => Promise.resolve([]) },
      authors: { authorsOf: () => Promise.resolve([]) },
      products: { findMany: (asked) => Promise.resolve(asked.map((id) => ({ id, name: 'Mesa', active: true }))) },
      policy,
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, ids),
    };
    video = await addedVideo();
  });

  const passDays = (days: number): void => clock.advance({ minutes: (days * DAY) / 60_000 });
  const add = (actor: ActorRef = author, videoId = video, cues = CUES, productId = PRODUCT) =>
    new AddArticleCaptions({ captions, videos, policy, scheduler, unitOfWork: writing.unitOfWork, contexts: writing.contexts }).execute({ actor, productId, videoId, cues });
  const added = async (videoId = video): Promise<string> => expectOk(await add(author, videoId)).id;
  const read = (actor: ActorRef, captionsId: string, videoId = video, productId = PRODUCT) => new ReadArticleCaptions({ captions, articles, policy }).execute({ actor, productId, videoId, captionsId });

  const content = (change: Partial<ArticleDraft> = {}): ArticleDraft => ({ title: 'Cambiar la clave', summary: 'Los pasos.', text: 'Hola', topicIds: [], language: 'es', video: { id: video, coverId: null }, ...change });
  const inEnglish = (change: Partial<TranslationDraft> = {}): TranslationDraft => ({ title: 'Change the password', summary: 'The steps.', text: 'Hello', ...change });
  const on = async (articleId: string) => ({ articleId, expectedVersion: (await articles.findById(articleId)).unwrap().version });
  const create = (change: Partial<ArticleDraft>) => new CreateArticle(writing).execute({ actor: author, productId: PRODUCT, content: content(change) });
  const save = async (articleId: string, change: Partial<ArticleDraft>) => new SaveArticleDraft(writing).execute({ actor: author, content: content(change), ...(await on(articleId)) });
  const publish = async (articleId: string) => expectOk(await new PublishArticle(writing).execute({ actor: editor, ...(await on(articleId)) }));
  const saveEnglish = async (articleId: string, change: Partial<TranslationDraft>) => new SaveArticleTranslation(writing).execute({ actor: author, language: 'en', content: inEnglish(change), ...(await on(articleId)) });
  const publishEnglish = async (articleId: string) => {
    const original = (await articles.findById(articleId)).unwrap().published?.number ?? 0;
    return expectOk(await new PublishArticleTranslation(writing).execute({ actor: editor, language: 'en', original, ...(await on(articleId)) }));
  };
  const published = async (change: Partial<ArticleDraft>): Promise<string> => {
    const { articleId } = expectOk(await create(change));
    await publish(articleId);
    return articleId;
  };

  describe('adding some', () => {
    it('keeps them for that video, says how many lines they have, and leaves the sweep scheduled, once', async () => {
      const head = expectOk(await add(author, video.toUpperCase(), CUES, PRODUCT.toUpperCase()));
      await added();
      expect(head).toEqual({ id: head.id, videoId: video, lines: 2 });
      expect(captions.all()[0]).toEqual({ id: head.id, productId: PRODUCT, videoId: video, cues: CUES, createdAt: NOW, createdBy: ANA, usedAt: NOW, removedAt: null });
      expect(scheduler.pending()).toMatchObject([{ type: SWEEP_UNUSED_FILES_TASKS.captions, payload: {}, runAt: new Date(NOW.getTime() + UNUSED_FILE_GRACE_MS) }]);
    });

    it.each<[string, ActorRef]>([['somebody who only reads', reader], ['an editor of another product', outsider], ['a customer', customer]])('refuses %s, and keeps nothing', async (_name, actor) => {
      expectErr(await add(actor), ArticleNotAllowedError);
      expect([captions.all(), scheduler.pending()]).toEqual([[], []]);
    });

    it('refuses those of a video that is not ready, of another product or of none, and those that break a rule', async () => {
      for (const id of [await addedVideo(false), await addedVideo(true, OTHER_PRODUCT), randomUUID(), 'nada']) expectErr(await add(author, id), ArticleVideoNotFoundError);
      expect(expectErr(await add(author, video, []), InvalidArticleCaptionsError)).toMatchObject({ reason: 'REQUIRED' });
      expect(captions.all()).toEqual([]);
    });
  });

  describe('named by an article', () => {
    it('are some of the product, in the original and in a translation', async () => {
      for (const gone of [randomUUID(), video]) {
        expect(expectErr(await create({ captionsId: gone }), InvalidArticleError)).toMatchObject({ field: 'captions', reason: 'CAPTIONS_NOT_FOUND' });
      }
      const mine = await added();
      const { articleId } = expectOk(await create({ captionsId: mine }));
      expect(expectErr(await saveEnglish(articleId, { captionsId: randomUUID() }), InvalidArticleError)).toMatchObject({ field: 'captions', reason: 'CAPTIONS_NOT_FOUND' });
      expectOk(await saveEnglish(articleId, { captionsId: await added() }));
    });

    it('stay when its video is replaced, so whoever changes it back has them', async () => {
      const { articleId } = expectOk(await create({ captionsId: await added() }));
      const before = (await articles.findById(articleId)).unwrap().toSnapshot().draft?.captionsId;
      expectOk(await save(articleId, { video: { id: await addedVideo(), coverId: null } }));
      expect((await articles.findById(articleId)).unwrap().toSnapshot().draft?.captionsId).toBe(before);
    });
  });

  describe('read by an agent', () => {
    it('are any of the product for whoever writes in it, and those an article shows its readers for whoever only reads', async () => {
      const mine = await added();
      expect(expectOk(await read(author, mine.toUpperCase(), video.toUpperCase(), PRODUCT.toUpperCase())).cues).toEqual(CUES);
      expectErr(await read(reader, mine), ArticleCaptionsNotFoundError);
      const { articleId } = expectOk(await create({ captionsId: mine }));
      expectErr(await read(reader, mine), ArticleCaptionsNotFoundError);
      await publish(articleId);
      expect(expectOk(await read(reader, mine)).cues).toEqual(CUES);
      for (const actor of [outsider, customer]) expectErr(await read(actor, mine), ArticleCaptionsNotFoundError);
    });

    it('are not found by another video, another product or what is not an id', async () => {
      const mine = await added();
      for (const [id, videoId, productId] of [[mine, await addedVideo(), PRODUCT], [mine, 'nada', PRODUCT], [mine, video, OTHER_PRODUCT], [randomUUID(), video, PRODUCT], ['nada', video, PRODUCT]] as const) {
        expectErr(await read(author, id, videoId, productId), ArticleCaptionsNotFoundError);
      }
    });
  });

  describe('offered to a customer', () => {
    const customers = new FakeKnowledgeCustomers({ productIds: [PRODUCT, OTHER_PRODUCT], aliases: [] });
    const opened = async (articleId: string, language?: 'es' | 'en') =>
      expectOk(await new GetCustomerArticle({ articles, customers, videos, captions, topics: writing.topics, progress: new InMemoryLearningProgressStore(), exams: new InMemoryExamRepository(), settings: new InMemoryKnowledgeSettingsRepository() }).execute({ actor: customer, articleId, language }));
    const readBy = (articleId: string, captionsId: string, actor: ActorRef = customer) => new ReadCustomerArticleCaptions({ articles, customers, captions }).execute({ actor, articleId, captionsId });

    it('are those of its video in every language it is published in, whichever they read', async () => {
      const [spanish, english] = [await added(), await added()];
      const articleId = await published({ captionsId: spanish });
      expectOk(await saveEnglish(articleId, { captionsId: english }));
      expect((await opened(articleId)).video).toEqual({ id: video, coverId: null, duration: 90, captions: [{ language: 'es', id: spanish }], audios: [] });
      expectErr(await readBy(articleId, english), ArticleCaptionsNotFoundError); // nobody published them yet
      await publishEnglish(articleId);
      for (const language of ['es', 'en'] as const) expect((await opened(articleId, language)).video?.captions).toEqual([{ language: 'es', id: spanish }, { language: 'en', id: english }]);
      for (const id of [spanish, english.toUpperCase()]) expect(expectOk(await readBy(articleId, id)).cues).toEqual(CUES);
    });

    it('are none of a video it had before, until the draft that has them again is published', async () => {
      const mine = await added();
      const articleId = await published({ captionsId: mine });
      expectOk(await save(articleId, { video: { id: await addedVideo(), coverId: null } }));
      expect((await opened(articleId)).video?.captions).toHaveLength(1);
      await publish(articleId);
      expect((await opened(articleId)).video?.captions).toEqual([]);
      expectErr(await readBy(articleId, mine), ArticleCaptionsNotFoundError);
      expectOk(await save(articleId, { video: null }));
      await publish(articleId);
      expect((await opened(articleId)).video).toBeNull();
    });

    it('are not found without an article they read, nor when they are of another one', async () => {
      const [mine, other] = [await added(), await added()];
      const articleId = await published({ captionsId: mine });
      await published({ captionsId: other });
      for (const [id, captionsId, actor] of [[articleId, other, customer], [articleId, randomUUID(), customer], [articleId, 'nada', customer], [randomUUID(), mine, customer], [articleId, mine, foreigner], [articleId, mine, author]] as const) {
        expectErr(await readBy(id, captionsId, actor), ArticleCaptionsNotFoundError);
      }
      expectOk(await new ArchiveArticle(writing).execute({ actor: editor, ...(await on(articleId)) }));
      expectErr(await readBy(articleId, mine), ArticleCaptionsNotFoundError);
    });
  });

  it('are swept a week after nobody named them, and kept while a draft, a publication, a translation or a version does', async () => {
    const [unnamed, before, now, translated] = [await added(), await added(), await added(), await added()];
    const articleId = await published({ captionsId: before });
    expectOk(await save(articleId, { captionsId: now }));
    expectOk(await saveEnglish(articleId, { captionsId: translated }));
    await publish(articleId);
    passDays(8);
    const logger = new FakeAppLogger();
    await new SweepUnusedArticleFiles({ kind: 'captions', files: captions, articles, versions, courses, store: NO_BYTES, clock, logger }).execute(TEST_TENANT_ID);
    expect(captions.all().map(({ id }) => id).sort()).toEqual([before, now, translated].sort());
    expect(captions.all().map(({ id }) => id)).not.toContain(unnamed);
    expect(logger.infos.map(({ event }) => event)).toEqual(['unused_article_captions_swept']);
  });
});

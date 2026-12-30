import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryArticleCaptionsRepository, InMemoryArticleImageRepository, InMemoryArticleVideoRepository } from '../../../../test/fakes/in-memory-article-file.repository.js';
import { InMemoryArticleVideoStore } from '../../../../test/fakes/in-memory-article-video.store.js';
import { InMemoryArticleRepository, InMemoryArticleVersionRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryCourseRepository } from '../../../../test/fakes/in-memory-course.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { ArticleVideoIncompleteError, ArticleVideoNotFoundError, ArticleVideosNotConfiguredError, InvalidArticleVideoError } from '../../domain/article-video.errors.js';
import type { ArticleVideoQuality, ArticleVideoVersion } from '../../domain/article-video.js';
import { ArticleNotAllowedError, InvalidArticleError } from '../../domain/article.errors.js';
import type { ArticleDraft, ShownVideo } from '../../domain/article.js';
import { AddressArticleVideoUpload, CompleteArticleVideo, shownVideosIn, StartArticleVideo, WatchArticleVideo } from '../article-videos.js';
import { CreateArticle, DiscardArticleDraft, PublishArticle, SaveArticleDraft } from '../article-writing.js';
import type { ArticleWritingDeps } from '../article-writing.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';
import { SWEEP_UNUSED_FILES_TASKS, SweepUnusedArticleFiles, UNUSED_FILE_GRACE_MS } from '../sweep-unused-article-files.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const NOW = new Date('2026-12-25T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const FULL: ArticleVideoVersion = { quality: '1080p', width: 1920, height: 1080, size: 9000 };
const LIGHT: ArticleVideoVersion = { quality: '480p', width: 854, height: 480, size: 2000 };

const dojo = (role: KnowledgeRole, productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId, role }], teamIds: [] });
const author = dojo('AUTHOR');
const editor = dojo('EDITOR');
const reader: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'VIEWER' }], teamIds: [] };
const outsider = dojo('EDITOR', OTHER_PRODUCT);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };

const showing = (id: string, coverId: string | null = null): ShownVideo => ({ id, coverId });

describe('the videos of the articles (ADR-0170 §1)', () => {
  let articles: InMemoryArticleRepository;
  let versions: InMemoryArticleVersionRepository;
  let courses: InMemoryCourseRepository;
  let videos: InMemoryArticleVideoRepository;
  let images: InMemoryArticleImageRepository;
  let store: InMemoryArticleVideoStore;
  let scheduler: InMemoryScheduler;
  let clock: FakeClock;
  let logger: FakeAppLogger;
  let writing: ArticleWritingDeps;
  const policy = new KnowledgeAccessPolicy();

  beforeEach(() => {
    courses = new InMemoryCourseRepository();
    clock = new FakeClock(NOW);
    [articles, versions, videos, store, logger] = [new InMemoryArticleRepository(), new InMemoryArticleVersionRepository(), new InMemoryArticleVideoRepository(), new InMemoryArticleVideoStore(clock), new FakeAppLogger()];
    images = new InMemoryArticleImageRepository();
    const ids = new FakeIdGenerator();
    scheduler = new InMemoryScheduler(ids);
    writing = {
      articles,
      versions,
      files: { image: images, video: videos, captions: new InMemoryArticleCaptionsRepository() },
      topics: { topicsOf: () => Promise.resolve([]) },
      authors: { authorsOf: () => Promise.resolve([]) },
      products: { findMany: (asked) => Promise.resolve([PRODUCT, OTHER_PRODUCT].filter((id) => asked.includes(id)).map((id) => ({ id, name: 'Mesa', active: true }))) },
      policy,
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, ids),
    };
  });

  const passDays = (days: number): void => clock.advance({ minutes: (days * DAY) / 60_000 });
  const deps = () => ({ videos, store: Some(store), policy, clock, articles });
  const start = (actor: ActorRef = author, productId = PRODUCT, change: { duration?: number; versions?: readonly ArticleVideoVersion[]; pictureOf?: string } = {}, kept: { store: ReturnType<typeof deps>['store'] | typeof None } = deps()) =>
    new StartArticleVideo({ ...deps(), ...kept, scheduler, products: writing.products, unitOfWork: writing.unitOfWork, contexts: writing.contexts }).execute({ actor, productId, duration: 360, versions: [FULL, LIGHT], ...change });
  const started = async (productId = PRODUCT): Promise<string> => expectOk(await start(dojo('AUTHOR', productId), productId)).id;
  const address = (videoId: string, quality: ArticleVideoQuality, actor: ActorRef = author, productId = PRODUCT) => new AddressArticleVideoUpload(deps()).execute({ actor, productId, videoId, quality });
  const complete = (videoId: string, actor: ActorRef = author, productId = PRODUCT) => new CompleteArticleVideo(deps()).execute({ actor, productId, videoId });
  const arrive = (videoId: string, ...arrived: ArticleVideoVersion[]): void => {
    for (const { quality, size } of arrived) store.arrive({ tenantId: TEST_TENANT_ID, videoId, quality }, size);
  };
  const ready = async (productId = PRODUCT): Promise<string> => {
    const id = await started(productId);
    arrive(id, FULL, LIGHT);
    expectOk(await complete(id, dojo('AUTHOR', productId), productId));
    return id;
  };
  const watching = () => new WatchArticleVideo(deps());
  const watch = (actor: ActorRef, videoId: string, productId = PRODUCT) => watching().execute({ actor, productId, videoId });

  const content = (video: ShownVideo | null): ArticleDraft => ({ title: 'Pagar una factura', summary: 'Los pasos.', text: 'Hola', topicIds: [], language: 'es', video });
  const create = (video: ShownVideo | null) => new CreateArticle(writing).execute({ actor: author, productId: PRODUCT, content: content(video) });
  const created = async (video: ShownVideo | null): Promise<string> => expectOk(await create(video)).articleId;
  const naming = async (articleId: string) => ({ articleId, expectedVersion: (await articles.findById(articleId)).unwrap().version });
  const save = async (articleId: string, video: ShownVideo | null) => new SaveArticleDraft(writing).execute({ actor: author, content: content(video), ...(await naming(articleId)) });
  const publish = async (articleId: string) => new PublishArticle(writing).execute({ actor: editor, ...(await naming(articleId)) });

  describe('announcing one', () => {
    it('keeps its row, which is not ready, and leaves the sweep scheduled, once, for when it may be unused', async () => {
      const { id } = expectOk(await start(author, PRODUCT.toUpperCase()));
      await started();
      expect(videos.all()[0]).toEqual({ id, productId: PRODUCT, pictureOf: null, duration: 360, versions: [FULL, LIGHT], readyAt: null, createdAt: NOW, createdBy: ANA, usedAt: NOW, removedAt: null });
      expect(scheduler.pending()).toMatchObject([{ type: SWEEP_UNUSED_FILES_TASKS.video, payload: {}, dedupeKey: SWEEP_UNUSED_FILES_TASKS.video, runAt: new Date(NOW.getTime() + UNUSED_FILE_GRACE_MS) }]);
    });

    it.each<[string, ActorRef]>([['somebody who only reads', reader], ['an editor of another product', outsider], ['a customer', customer]])('refuses %s, and keeps nothing', async (_name, actor) => {
      expectErr(await start(actor), ArticleNotAllowedError);
      expect([videos.all(), scheduler.pending()]).toEqual([[], []]);
    });

    it('refuses one that breaks a rule, a product that does not exist and an installation that keeps no videos', async () => {
      expect(expectErr(await start(author, PRODUCT, { duration: 1801 }), InvalidArticleVideoError)).toMatchObject({ field: 'duration', reason: 'TOO_LONG' });
      const unknown = randomUUID();
      expect(expectErr(await start(dojo('AUTHOR', unknown), unknown), InvalidArticleError)).toMatchObject({ field: 'productId', reason: 'INVALID' });
      expectErr(await start(author, PRODUCT, {}, { store: None }), ArticleVideosNotConfiguredError);
      expectErr(await start(reader, PRODUCT, {}, { store: None }), ArticleNotAllowedError);
      expect(videos.all()).toEqual([]);
    });
  });

  it('takes one with the sound of another language only for a video of the product that is ready, and is not that itself (ADR-0179 §6)', async () => {
    const picture = await ready();
    const heard = expectOk(await start(author, PRODUCT, { pictureOf: picture.toUpperCase() })).id;
    expect(videos.all().find(({ id }) => id === heard)).toMatchObject({ pictureOf: picture, readyAt: null });
    expect(expectErr(await start(author, PRODUCT, { pictureOf: picture, duration: 359 }), InvalidArticleVideoError)).toMatchObject({ field: 'duration', reason: 'INVALID' });
    arrive(heard, FULL, LIGHT);
    expectOk(await complete(heard));
    for (const pictureOf of [heard, await started(), await ready(OTHER_PRODUCT), randomUUID(), 'nada']) expectErr(await start(author, PRODUCT, { pictureOf }), ArticleVideoNotFoundError);
    expect(videos.all().filter((video) => video.pictureOf !== null)).toHaveLength(1);
  });

  describe('sending its versions', () => {
    it('gives whoever writes in the product where to send each version, of the size that was announced', async () => {
      const id = await started();
      expect(expectOk(await address(id.toUpperCase(), '480p', author, PRODUCT.toUpperCase()))).toEqual({
        method: 'PUT',
        url: `https://videos.example.test/${TEST_TENANT_ID}/${id}/480p?send=2000`,
        headers: { 'content-type': 'video/mp4' },
        expiresAt: new Date(NOW.getTime() + 60 * 60 * 1000),
      });
    });

    it('gives none of a version that was not announced, of a video that is ready, of another product or of nobody', async () => {
      const [id, theirs, done] = [await started(), await started(OTHER_PRODUCT), await ready()];
      expectErr(await address(id, '720p'), ArticleVideoNotFoundError);
      for (const other of [theirs, done, randomUUID(), 'nada']) expectErr(await address(other, '480p'), ArticleVideoNotFoundError);
      for (const actor of [reader, outsider, customer]) expectErr(await address(id, '480p', actor), ArticleNotAllowedError);
    });

    it('is ready once every version arrived as it was announced, and only then', async () => {
      const id = await started();
      arrive(id, FULL);
      expectErr(await complete(id), ArticleVideoIncompleteError);
      arrive(id, { ...LIGHT, size: 1999 });
      expectErr(await complete(id), ArticleVideoIncompleteError);
      expect(videos.all()[0]?.readyAt).toBeNull();
      arrive(id, LIGHT);
      expectOk(await complete(id));
      expect(videos.all()[0]?.readyAt).toEqual(NOW);
      passDays(1);
      expectOk(await complete(id)); // said again, it is the same
      expect(videos.all()[0]?.readyAt).toEqual(NOW);
    });

    it('is completed only by whoever writes in its product', async () => {
      const id = await started();
      arrive(id, FULL, LIGHT);
      for (const actor of [reader, outsider, customer]) expectErr(await complete(id, actor), ArticleNotAllowedError);
      expectErr(await complete(id, dojo('AUTHOR', OTHER_PRODUCT), OTHER_PRODUCT), ArticleVideoNotFoundError);
      expect(videos.all()[0]?.readyAt).toBeNull();
    });
  });

  describe('naming it in an article', () => {
    it('takes a video of the product that is ready, and marks it as used', async () => {
      const id = await ready();
      passDays(3);
      const articleId = await created(showing(id));
      expect(videos.all()[0]?.usedAt).toEqual(clock.now());
      passDays(1);
      expectOk(await publish(articleId));
      expect(videos.all()[0]?.usedAt).toEqual(clock.now());
    });

    it('refuses one that did not arrive yet, of another product, being deleted or of nobody, and saves nothing', async () => {
      const [pending, theirs, going] = [await started(), await ready(OTHER_PRODUCT), await ready()];
      await videos.markRemoved({ id: going, usedAt: NOW }, NOW);
      const articleId = await created(null);
      for (const other of [pending, theirs, going, randomUUID()]) {
        const refusal = { field: 'video', reason: 'VIDEO_NOT_FOUND' };
        expect(expectErr(await create(showing(other)), InvalidArticleError)).toMatchObject(refusal);
        expect(expectErr(await save(articleId, showing(other)), InvalidArticleError)).toMatchObject(refusal);
      }
      expect((await naming(articleId)).expectedVersion).toBe(1);
    });

    it('keeps for a while the video of a draft that drops it, or that is discarded', async () => {
      const [shown, dropped] = [await ready(), await ready()];
      const usedAt = () => videos.all().find((video) => video.id === dropped)?.usedAt;
      const articleId = await created(showing(dropped));
      passDays(3);
      expectOk(await save(articleId, showing(shown)));
      expect(usedAt()).toEqual(clock.now());
      expectOk(await publish(articleId));
      expectOk(await save(articleId, showing(dropped)));
      passDays(3);
      expectOk(await new DiscardArticleDraft(writing).execute({ actor: author, ...(await naming(articleId)) }));
      expect(usedAt()).toEqual(clock.now());
    });

    it('takes an image of the product as its cover, marks it as used, and refuses one that is not', async () => {
      const [video, cover] = [await ready(), randomUUID()];
      await images.add({ id: cover, productId: PRODUCT, width: 1280, height: 720, size: 10, createdAt: NOW, createdBy: ANA, usedAt: NOW, removedAt: null });
      passDays(3);
      const articleId = await created(showing(video, cover));
      expect(images.all()[0]?.usedAt).toEqual(clock.now());
      const refusal = { field: 'video', reason: 'IMAGE_NOT_FOUND' };
      expect(expectErr(await create(showing(video, randomUUID())), InvalidArticleError)).toMatchObject(refusal);
      expect(expectErr(await save(articleId, showing(video, randomUUID())), InvalidArticleError)).toMatchObject(refusal);
    });

    it('says how long the ones some articles show last, and that one that is gone is none', async () => {
      const [one, other] = [await ready(), expectOk(await start(author, PRODUCT, { duration: 61 })).id];
      arrive(other, FULL, LIGHT);
      expectOk(await complete(other));
      const [shown, another, gone] = [showing(other, ANA), showing(one), showing(randomUUID())];
      const viewOf = await shownVideosIn(videos, PRODUCT, [shown, another, gone, null, undefined]);
      expect([viewOf(shown), viewOf(another)]).toEqual([{ id: other, coverId: ANA, duration: 61 }, { id: one, coverId: null, duration: 360 }]);
      expect([viewOf(gone), viewOf(null), viewOf(undefined)]).toEqual([null, null, null]);
    });
  });

  describe('watching it', () => {
    it('gives whoever writes in the product any video of it that is ready, each version with its address', async () => {
      const [id, pending] = [await ready(), await started()];
      const at = (quality: string) => ({ method: 'GET', url: `https://videos.example.test/${TEST_TENANT_ID}/${id}/${quality}?watch`, headers: {}, expiresAt: new Date(NOW.getTime() + 60 * 60 * 1000) });
      expect(expectOk(await watch(author, id.toUpperCase(), PRODUCT.toUpperCase()))).toEqual({ id, duration: 360, versions: [{ ...FULL, address: at('1080p') }, { ...LIGHT, address: at('480p') }] });
      expectErr(await watch(author, pending), ArticleVideoNotFoundError);
    });

    it('gives whoever only reads one a published article shows now, and tells the same of every other one', async () => {
      const [shown, drafted, nowhere, theirs] = [await ready(), await ready(), await ready(), await ready(OTHER_PRODUCT)];
      const articleId = await created(showing(shown));
      expectErr(await watch(reader, shown), ArticleVideoNotFoundError); // still a draft
      expectOk(await publish(articleId));
      expectOk(await save(articleId, showing(drafted)));
      expectOk(await watch(reader, shown));
      const refusals = [];
      for (const id of [drafted, nowhere, theirs, randomUUID(), 'nada']) refusals.push(expectErr(await watch(reader, id), ArticleVideoNotFoundError));
      expect(new Set(refusals.map((refusal) => JSON.stringify([refusal.code, refusal.message, refusal.problemField]))).size).toBe(1);
      for (const actor of [outsider, customer]) expectErr(await watch(actor, shown), ArticleVideoNotFoundError);
    });

    it('answers by the product alone what its customers may watch', async () => {
      const [shown, drafted] = [await ready(), await ready()];
      expectOk(await publish(await created(showing(shown))));
      await created(showing(drafted));
      expect((await watching().published(TEST_TENANT_ID, PRODUCT, shown)).isOk()).toBe(true);
      expectErr(await watching().published(TEST_TENANT_ID, PRODUCT, drafted), ArticleVideoNotFoundError);
      expectErr(await watching().published(TEST_TENANT_ID, OTHER_PRODUCT, shown), ArticleVideoNotFoundError);
    });

    it('has none to give once the installation keeps no videos', async () => {
      const id = await ready();
      expectErr(await new WatchArticleVideo({ ...deps(), store: None }).execute({ actor: author, productId: PRODUCT, videoId: id }), ArticleVideoNotFoundError);
    });
  });

  describe('the sweep of those nobody names', () => {
    const sweep = () => new SweepUnusedArticleFiles({ kind: 'video', files: videos, articles, versions, courses, store, clock, logger }).execute(TEST_TENANT_ID);
    const kept = (): string[] => videos.all().map((video) => video.id).sort();

    it('deletes, after a week, one that no article names and one that never arrived whole, with every version', async () => {
      const [unused, half] = [await ready(), await started()];
      arrive(half, FULL);
      passDays(8);
      expect(await sweep()).toEqual({ kind: 'RESCHEDULED', runAt: new Date(clock.now().getTime() + DAY) });
      expect([kept(), store.keys()]).toEqual([[], []]);
      expect(logger.infos).toEqual([{ event: 'unused_article_videos_swept', fields: { checked: 2, deleted: 2 } }]);
      expect(unused).not.toBe(half);
    });

    it('never deletes one that a draft, what is published or a kept version names, however old', async () => {
      const [drafted, published, replaced] = [await ready(), await ready(), await ready()];
      const articleId = await created(showing(replaced));
      expectOk(await publish(articleId));
      expectOk(await save(articleId, showing(published)));
      expectOk(await publish(articleId));
      expectOk(await save(articleId, showing(drafted)));
      passDays(400);
      await sweep();
      expect(kept()).toEqual([drafted, published, replaced].sort());
      expect(store.keys()).toHaveLength(6);
    });

    it('says in the log, by its id, one the store could not delete, and finishes it the next day', async () => {
      const id = await ready();
      passDays(8);
      store.failDeletes = true;
      await sweep();
      expect(logger.warnings).toEqual([{ event: 'article_video_delete_failed', fields: { productId: PRODUCT, videoId: id } }]);
      expect(kept()).toEqual([id]);
      store.failDeletes = false;
      await sweep();
      expect([kept(), store.keys()]).toEqual([[], []]);
    });

    it('leaves everything as it is while the installation has no store for them, and looks again the next day', async () => {
      const id = await ready();
      passDays(8);
      const without = new SweepUnusedArticleFiles({ kind: 'video', files: videos, articles, versions, courses, store: undefined, clock, logger });
      expect(await without.execute(TEST_TENANT_ID)).toEqual({ kind: 'RESCHEDULED', runAt: new Date(clock.now().getTime() + DAY) });
      expect(videos.all()).toMatchObject([{ id, removedAt: null }]);
      expect([logger.infos, logger.warnings]).toEqual([[], []]);
    });
  });
});

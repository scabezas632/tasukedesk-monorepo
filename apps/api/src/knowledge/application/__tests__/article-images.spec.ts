import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryArticleCaptionsRepository, InMemoryArticleImageRepository, InMemoryArticleVideoRepository } from '../../../../test/fakes/in-memory-article-file.repository.js';
import { InMemoryArticleImageStore } from '../../../../test/fakes/in-memory-article-image.store.js';
import { InMemoryArticleRepository, InMemoryArticleVersionRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryCourseRepository } from '../../../../test/fakes/in-memory-course.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import { ArticleImageNotFoundError, InvalidArticleImageError } from '../../domain/article-image.errors.js';
import { ArticleNotAllowedError, InvalidArticleError } from '../../domain/article.errors.js';
import type { ArticleContent } from '../../domain/article.js';
import { Course } from '../../domain/course.js';
import { ReadArticleImage, UploadArticleImage } from '../article-images.js';
import { ArchiveArticle, CreateArticle, DiscardArticleDraft, PublishArticle, SaveArticleDraft } from '../article-writing.js';
import type { ArticleWritingDeps } from '../article-writing.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';
import type { ArticleImageNormalizer } from '../ports/article-images.js';
import { SWEEP_BATCH, SWEEP_INTERVAL_MS, SWEEP_UNUSED_FILES_TASKS, SweepUnusedArticleFiles, UNUSED_FILE_GRACE_MS } from '../sweep-unused-article-files.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const NOW = new Date('2026-12-24T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

const dojo = (role: KnowledgeRole, productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId, role }], teamIds: [] });
const author = dojo('AUTHOR');
const editor = dojo('EDITOR');
const reader: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'VIEWER' }], teamIds: [] };
const outsider = dojo('EDITOR', OTHER_PRODUCT);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };

/** Keeps the bytes as they are; a zero first is an image it cannot read. */
const normalizer: ArticleImageNormalizer = {
  normalize: (bytes) => Promise.resolve(bytes[0] === 0 ? Err(new InvalidArticleImageError('UNREADABLE')) : Ok({ bytes, width: 800, height: 600 })),
};
const showing = (...ids: string[]): string => ids.map((id) => `![Foto](attachment:${id})`).join('\n\n');

describe('the images of the articles (ADR-0170 §1)', () => {
  let articles: InMemoryArticleRepository;
  let versions: InMemoryArticleVersionRepository;
  let courses: InMemoryCourseRepository;
  let images: InMemoryArticleImageRepository;
  let store: InMemoryArticleImageStore;
  let scheduler: InMemoryScheduler;
  let clock: FakeClock;
  let logger: FakeAppLogger;
  let writing: ArticleWritingDeps;
  const policy = new KnowledgeAccessPolicy();

  beforeEach(() => {
    courses = new InMemoryCourseRepository();
    [articles, versions, images, store] = [new InMemoryArticleRepository(), new InMemoryArticleVersionRepository(), new InMemoryArticleImageRepository(), new InMemoryArticleImageStore()];
    const ids = new FakeIdGenerator();
    scheduler = new InMemoryScheduler(ids);
    clock = new FakeClock(NOW);
    logger = new FakeAppLogger();
    writing = {
      articles,
      versions,
      files: { image: images, video: new InMemoryArticleVideoRepository(), captions: new InMemoryArticleCaptionsRepository() },
      topics: { topicsOf: () => Promise.resolve([]) },
      authors: { authorsOf: () => Promise.resolve([]) },
      products: { findMany: (asked) => Promise.resolve([PRODUCT, OTHER_PRODUCT].filter((id) => asked.includes(id)).map((id) => ({ id, name: 'Mesa', active: true }))) },
      policy,
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, ids),
    };
  });

  const passDays = (days: number): void => clock.advance({ minutes: (days * DAY) / 60_000 });
  const upload = (actor: ActorRef = author, productId = PRODUCT, bytes = Uint8Array.of(7, 7, 7)) =>
    new UploadArticleImage({ images, store, normalizer, scheduler, products: writing.products, policy, unitOfWork: writing.unitOfWork, contexts: writing.contexts }).execute({ actor, productId, bytes });
  const uploaded = async (productId = PRODUCT): Promise<string> => expectOk(await upload(dojo('AUTHOR', productId), productId)).id;
  const reading = () => new ReadArticleImage({ articles, images, store, policy, logger });
  const read = (actor: ActorRef, imageId: string, productId = PRODUCT) => reading().execute({ actor, productId, imageId });
  const content = (text: string): ArticleContent => ({ title: 'Cambiar la clave', summary: 'Los pasos.', text, topicIds: [], language: 'es', video: null, captionsId: null, audioId: null, screen: null });
  const create = (text: string) => new CreateArticle(writing).execute({ actor: author, productId: PRODUCT, content: content(text) });
  const created = async (text: string): Promise<string> => expectOk(await create(text)).articleId;
  const naming = async (articleId: string) => ({ articleId, expectedVersion: (await articles.findById(articleId)).unwrap().version });
  const save = async (articleId: string, text: string) => new SaveArticleDraft(writing).execute({ actor: author, content: content(text), ...(await naming(articleId)) });
  const publish = async (articleId: string) => new PublishArticle(writing).execute({ actor: editor, ...(await naming(articleId)) });
  const usedAt = async (imageId: string): Promise<Date> => (await images.find(PRODUCT, imageId)).unwrap().usedAt;

  describe('uploading one', () => {
    it('keeps the row and the bytes, and answers the measures to whoever writes in the product', async () => {
      const image = expectOk(await upload(author, PRODUCT.toUpperCase()));
      expect(image).toEqual({ id: image.id, width: 800, height: 600 });
      expect(images.all()).toEqual([{ ...image, productId: PRODUCT, size: 3, createdAt: NOW, createdBy: ANA, usedAt: NOW, removedAt: null }]);
      expect(store.keys()).toEqual([`${TEST_TENANT_ID}/${image.id}`]);
    });

    it.each<[string, ActorRef]>([['somebody who only reads', reader], ['an editor of another product', outsider], ['a customer', customer]])('refuses %s, and keeps nothing', async (_name, actor) => {
      expectErr(await upload(actor), ArticleNotAllowedError);
      expect([images.all(), store.keys(), scheduler.pending()]).toEqual([[], [], []]);
    });

    it('refuses a product that does not exist, which a role naming it does not prove, and an image that cannot be read', async () => {
      const unknown = randomUUID();
      expect(expectErr(await upload(dojo('AUTHOR', unknown), unknown), InvalidArticleError)).toMatchObject({ field: 'productId', reason: 'INVALID' });
      expectErr(await upload(author, PRODUCT, Uint8Array.of(0)), InvalidArticleImageError);
      expect([images.all(), store.keys()]).toEqual([[], []]);
    });

    it('leaves the sweep scheduled, once, for when the image may be unused', async () => {
      await uploaded();
      await uploaded();
      expect(scheduler.pending()).toMatchObject([{ type: SWEEP_UNUSED_FILES_TASKS.image, payload: {}, dedupeKey: SWEEP_UNUSED_FILES_TASKS.image, runAt: new Date(NOW.getTime() + UNUSED_FILE_GRACE_MS) }]);
    });

    it('never leaves bytes without a row: when the store fails, the row is left for the sweep to delete what may have been written', async () => {
      store.failPuts = true;
      await expect(upload()).rejects.toThrow('unavailable');
      expect(images.all()).toMatchObject([{ removedAt: NOW }]);
      expect(scheduler.pending()).toHaveLength(1);
    });
  });

  describe('saving an article that shows them', () => {
    it('takes the images of the product and marks them as used', async () => {
      const id = await uploaded();
      passDays(3);
      const articleId = await created(showing(id));
      expect(await usedAt(id)).toEqual(clock.now());
      passDays(1);
      expectOk(await publish(articleId));
      expect(await usedAt(id)).toEqual(clock.now());
    });

    it('refuses an image of another product, one that does not exist and one being deleted, and saves nothing', async () => {
      const [mine, theirs, going] = [await uploaded(), await uploaded(OTHER_PRODUCT), await uploaded()];
      await images.markRemoved({ id: going, usedAt: NOW }, NOW);
      const articleId = await created('Hola');
      for (const other of [theirs, going, randomUUID()]) {
        const refusal = { field: 'text', reason: 'IMAGE_NOT_FOUND' };
        expect(expectErr(await create(showing(mine, other)), InvalidArticleError)).toMatchObject(refusal);
        expect(expectErr(await save(articleId, showing(mine, other)), InvalidArticleError)).toMatchObject(refusal);
      }
      expect(await articles.countByProduct(PRODUCT)).toBe(1);
      expect((await naming(articleId)).expectedVersion).toBe(1);
    });

    it('refuses to publish a draft whose image is gone', async () => {
      const id = await uploaded();
      const articleId = await created(showing(id));
      await images.delete(id);
      expect(expectErr(await publish(articleId), InvalidArticleError)).toMatchObject({ field: 'text', reason: 'IMAGE_NOT_FOUND' });
    });

    it('keeps for a while an image a draft stops showing, and never refuses to drop one that is gone', async () => {
      const [dropped, gone] = [await uploaded(), await uploaded()];
      const articleId = await created(showing(dropped, gone));
      await images.delete(gone);
      passDays(30);
      expectOk(await save(articleId, 'Sin fotos'));
      expect(await usedAt(dropped)).toEqual(clock.now());
    });
  });

  it('keeps for a while the images of a draft that is discarded, and never refuses that for one that is gone', async () => {
    const [shown, dropped, gone] = [await uploaded(), await uploaded(), await uploaded()];
    const articleId = await created(showing(shown));
    expectOk(await publish(articleId));
    expectOk(await save(articleId, showing(shown, dropped, gone)));
    await images.delete(gone);
    passDays(30);
    expectOk(await new DiscardArticleDraft(writing).execute({ actor: author, ...(await naming(articleId)) }));
    expect(await usedAt(dropped)).toEqual(clock.now());
  });

  describe('reading one', () => {
    it('shows whoever writes in the product any image of it, also one no article names', async () => {
      const id = await uploaded();
      const { size, content: bytes } = expectOk(await read(author, id.toUpperCase(), PRODUCT.toUpperCase()));
      const parts: number[] = [];
      for await (const part of bytes) parts.push(...part);
      expect([size, parts]).toEqual([3, [7, 7, 7]]);
    });

    it('shows whoever only reads an image a published article shows now, and tells the same of every other one', async () => {
      const [shown, replaced, drafted, nowhere, theirs] = [await uploaded(), await uploaded(), await uploaded(), await uploaded(), await uploaded(OTHER_PRODUCT)];
      const articleId = await created(showing(replaced));
      expectOk(await publish(articleId));
      expectOk(await read(reader, replaced));
      expectOk(await save(articleId, showing(shown)));
      expectErr(await read(reader, shown), ArticleImageNotFoundError); // still a draft
      expectOk(await publish(articleId));
      expectOk(await save(articleId, showing(shown, drafted)));

      expectOk(await read(reader, shown));
      const refusals = [];
      for (const id of [replaced, drafted, nowhere, theirs, randomUUID(), 'nada']) refusals.push(expectErr(await read(reader, id), ArticleImageNotFoundError));
      expect(new Set(refusals.map((refusal) => JSON.stringify([refusal.code, refusal.message, refusal.problemField]))).size).toBe(1);
      expect(logger.lines()).toEqual([]);

      expectOk(await new ArchiveArticle(writing).execute({ actor: editor, ...(await naming(articleId)) }));
      expectErr(await read(reader, shown), ArticleImageNotFoundError);
    });

    it('tells whoever has no role in the product, and a customer here, that there is none', async () => {
      const id = await uploaded();
      expectOk(await publish(await created(showing(id))));
      for (const actor of [outsider, customer]) expectErr(await read(actor, id), ArticleImageNotFoundError);
      expectErr(await read(outsider, id, OTHER_PRODUCT), ArticleImageNotFoundError); // it is not of that product
    });

    it('answers by the product alone what its customers may see', async () => {
      const [shown, drafted] = [await uploaded(), await uploaded()];
      expectOk(await publish(await created(showing(shown))));
      await created(showing(drafted));
      expect((await reading().published(TEST_TENANT_ID, PRODUCT, shown)).isOk()).toBe(true);
      expectErr(await reading().published(TEST_TENANT_ID, PRODUCT, drafted), ArticleImageNotFoundError);
      expectErr(await reading().published(TEST_TENANT_ID, OTHER_PRODUCT, shown), ArticleImageNotFoundError);
    });

    it('says in the log, by its id, that the bytes of an image are missing', async () => {
      const id = await uploaded();
      await store.delete(TEST_TENANT_ID, id);
      expectErr(await read(author, id), ArticleImageNotFoundError);
      expect(logger.warnings).toEqual([{ event: 'article_image_content_missing', fields: { imageId: id } }]);
    });
  });

  describe('the sweep of those nobody names', () => {
    const sweep = () => new SweepUnusedArticleFiles({ kind: 'image', files: images, articles, versions, courses, store, clock, logger }).execute(TEST_TENANT_ID);
    const kept = (): string[] => images.all().map((image) => image.id).sort();

    it('deletes an image seven days after it was last used, its bytes and its row, and looks again a day later', async () => {
      const id = await uploaded();
      passDays(7);
      expect(await sweep()).toEqual({ kind: 'RESCHEDULED', runAt: new Date(clock.now().getTime() + SWEEP_INTERVAL_MS) });
      expect(kept()).toEqual([id]);
      clock.advance({ seconds: 1 });
      await sweep();
      expect([kept(), store.keys()]).toEqual([[], []]);
      expect(logger.infos).toEqual([{ event: 'unused_article_images_swept', fields: { checked: 1, deleted: 1 } }]);
    });

    it('never deletes one a draft, a published article, an archived one or a kept version names, however old', async () => {
      const [drafted, published, archived, kept1, unused] = [await uploaded(), await uploaded(), await uploaded(), await uploaded(), await uploaded()];
      const changing = await created(showing(kept1));
      expectOk(await publish(changing));
      expectOk(await save(changing, showing(published)));
      expectOk(await publish(changing)); // the first version still names `kept1`
      expectOk(await save(changing, showing(drafted)));
      const old = await created(showing(archived));
      expectOk(await new ArchiveArticle(writing).execute({ actor: editor, ...(await naming(old)) }));
      passDays(400);
      await sweep();
      expect(kept()).toEqual([drafted, published, archived, kept1].sort());
      expect(store.keys()).not.toContain(`${TEST_TENANT_ID}/${unused}`);
    });

    it('never deletes the one a course shows, whatever its state (ADR-0182 §2)', async () => {
      const [drafted, archived, dropped] = [await uploaded(), await uploaded(), await uploaded()];
      const course = async (imageId: string, change?: (course: Course) => void): Promise<void> => {
        const made = expectOk(Course.create({ productId: PRODUCT, content: { title: 'Uno', description: '', articleIds: [], certificate: false, image: { kind: 'UPLOADED', imageId } } }, writing.contexts.create({ actor: editor })));
        change?.(made);
        expectOk(await courses.save(made));
      };
      await course(drafted);
      await course(archived, (made) => expectOk(made.archive(writing.contexts.create({ actor: editor }))));
      await course(dropped, (made) => expectOk(made.change({ title: 'Uno', description: '', articleIds: [], certificate: false, image: null }, writing.contexts.create({ actor: editor }))));
      passDays(8);
      await sweep();
      expect(kept()).toEqual([drafted, archived].sort());
    });

    it('gives an image a while more from the last time it was seen in use, so dropping it can be undone', async () => {
      const id = await uploaded();
      const articleId = await created(showing(id));
      expectOk(await publish(articleId));
      expectOk(await save(articleId, showing(id, id)));
      passDays(30);
      await sweep();
      expect(await usedAt(id)).toEqual(clock.now());
      expectOk(await new DiscardArticleDraft(writing).execute({ actor: author, ...(await naming(articleId)) }));
      expect(kept()).toEqual([id]);
    });

    it('finishes what an earlier run marked and could not delete', async () => {
      const id = await uploaded();
      passDays(8);
      store.failDeletes = true;
      expect(await sweep()).toEqual({ kind: 'RESCHEDULED', runAt: new Date(clock.now().getTime() + DAY) });
      expect(images.all()).toMatchObject([{ id, removedAt: clock.now() }]);
      expect(logger.warnings).toEqual([{ event: 'article_image_delete_failed', fields: { productId: PRODUCT, imageId: id } }]);
      expect(logger.infos).toEqual([{ event: 'unused_article_images_swept', fields: { checked: 1, deleted: 0 } }]);
      store.failDeletes = false;
      await sweep();
      expect([kept(), store.keys()]).toEqual([[], []]);
    });

    it('deletes the others when one cannot be deleted, and does not try it again at once', async () => {
      const ids: string[] = [];
      for (let i = 0; i < SWEEP_BATCH; i += 1) ids.push(await uploaded());
      passDays(8);
      store.failDeletes = ids[0] ?? '';
      expect(await sweep()).toEqual({ kind: 'RESCHEDULED', runAt: new Date(clock.now().getTime() + DAY) });
      expect(images.all().map((image) => image.id)).toEqual([ids[0]]);
      expect(store.keys()).toHaveLength(1);
    });

    it('goes on at once when there is more than one batch', async () => {
      for (let i = 0; i <= SWEEP_BATCH; i += 1) await uploaded();
      passDays(8);
      expect(await sweep()).toEqual({ kind: 'RESCHEDULED', runAt: clock.now() });
      expect(kept()).toHaveLength(1);
      expect(await sweep()).toEqual({ kind: 'RESCHEDULED', runAt: new Date(clock.now().getTime() + DAY) });
      expect(kept()).toEqual([]);
    });
  });
});

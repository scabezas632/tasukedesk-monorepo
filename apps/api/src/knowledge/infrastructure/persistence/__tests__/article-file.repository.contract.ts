import { randomUUID } from 'node:crypto';
import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ArticleCaptions } from '../../../domain/article-captions.js';
import type { ArticleCaptionsRepository } from '../../../domain/article-captions.repository.js';
import type { ArticleFile } from '../../../domain/article-file.js';
import type { ArticleFileRepository } from '../../../domain/article-file.repository.js';
import type { ArticleImage } from '../../../domain/article-image.js';
import type { ArticleVideo } from '../../../domain/article-video.js';
import type { ArticleVideoRepository } from '../../../domain/article-video.repository.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const VIDEO = '00000000-0000-7000-8000-0000000000d1';
const day = (of: number): Date => new Date(Date.UTC(2026, 11, of, 12));

const file = (): ArticleFile => ({ id: randomUUID(), productId: PRODUCT, createdAt: day(1), createdBy: '00000000-0000-7000-8000-0000000000e1', usedAt: day(1), removedAt: null });
export const articleImage = (overrides: Partial<ArticleFile> = {}): ArticleImage => ({ ...file(), width: 800, height: 600, size: 1234, ...overrides });
export const articleVideo = (overrides: Partial<ArticleVideo> = {}): ArticleVideo => ({
  ...file(),
  pictureOf: null,
  duration: 360,
  versions: [{ quality: '1080p', width: 1920, height: 1080, size: 200_000_000 }, { quality: '480p', width: 854, height: 480, size: 50_000_000 }],
  readyAt: day(1),
  ...overrides,
});

export const articleCaptions = (overrides: Partial<ArticleFile> = {}): ArticleCaptions => ({
  ...file(),
  videoId: VIDEO,
  cues: [{ start: 0, end: 1500, text: 'Hola.' }, { start: 1500, end: 4000, text: 'Dos\nrenglones.' }],
  ...overrides,
});

/** The suite every store of the rows of the files that the articles name must pass, whatever the kind (ADR-0170 §1). */
export function articleFileRepositoryContract<F extends ArticleFile>(make: () => Promise<ArticleFileRepository<F>>, fileOf: (overrides?: Partial<ArticleFile>) => F): void {
  let files: ArticleFileRepository<F>;
  beforeEach(async () => {
    files = await make();
  });
  const added = async (overrides: Partial<ArticleFile> = {}): Promise<F> => {
    const one = fileOf(overrides);
    await files.add(one);
    return one;
  };
  const idsOf = (rows: readonly ArticleFile[]): string[] => rows.map((row) => row.id);

  it('reads a file back in its product and its organization only', async () => {
    const one = await added({ createdBy: null });
    expect((await files.find(PRODUCT.toUpperCase(), one.id.toUpperCase())).unwrap()).toEqual(one);
    expect((await files.find(OTHER_PRODUCT, one.id)).isNone()).toBe(true);
    expect((await files.find(PRODUCT, randomUUID())).isNone()).toBe(true);
    expect((await files.find(PRODUCT, 'nada')).isNone()).toBe(true);
    expect((await inTenant(OTHER_TENANT_ID, () => files.find(PRODUCT, one.id))).isNone()).toBe(true);
  });

  it('marks the files a save names as used, and answers those the product does not have', async () => {
    const [mine, theirs, going] = [await added(), await added({ productId: OTHER_PRODUCT }), await added({ removedAt: day(2) })];
    const unknown = randomUUID();
    expect(await files.use(PRODUCT, [mine.id], day(5))).toEqual([]);
    expect((await files.find(PRODUCT, mine.id)).unwrap().usedAt).toEqual(day(5));
    expect(await files.use(PRODUCT, [mine.id, theirs.id, going.id, unknown], day(3))).toEqual([theirs.id, going.id, unknown]);
    expect((await files.find(PRODUCT, mine.id)).unwrap().usedAt).toEqual(day(5)); // never goes back
    expect((await files.find(OTHER_PRODUCT, theirs.id)).unwrap().usedAt).toEqual(day(1));
    expect(await files.use(PRODUCT, [], day(5))).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => files.use(PRODUCT, [mine.id], day(9)))).toEqual([mine.id]);
  });

  it('finds the files nobody named for long, the oldest first, at most as many as asked', async () => {
    const [second, first, recent] = [await added({ usedAt: day(2) }), await added({ usedAt: day(1) }), await added({ usedAt: day(8) })];
    await added({ usedAt: day(1), removedAt: day(3) });
    expect(idsOf(await files.unusedSince(day(8), 10))).toEqual([first.id, second.id]);
    expect(idsOf(await files.unusedSince(day(9), 10))).toContain(recent.id);
    expect(idsOf(await files.unusedSince(day(8), 1))).toEqual([first.id]);
    expect(await inTenant(OTHER_TENANT_ID, () => files.unusedSince(day(9), 10))).toEqual([]);
  });

  it('marks a file as being deleted once, and never one an article took since it was read', async () => {
    const [one, taken] = [await added(), await added()];
    await files.use(PRODUCT, [taken.id], day(5));
    expect(await files.markRemoved(taken, day(9))).toBe(false);
    expect(await inTenant(OTHER_TENANT_ID, () => files.markRemoved(one, day(9)))).toBe(false);
    expect(await files.markRemoved(one, day(9))).toBe(true);
    expect(await files.markRemoved(one, day(10))).toBe(false);
    expect((await files.find(PRODUCT, one.id)).isNone()).toBe(true);
    expect(await files.removed(10)).toEqual([{ ...one, removedAt: day(9) }]);
    await files.delete(one.id);
    expect(await files.removed(10)).toEqual([]);
    expect((await files.find(PRODUCT, taken.id)).isSome()).toBe(true);
  });
}

/** What the rows of the videos do besides: a video is announced before it arrives. */
export function articleVideoRepositoryContract(make: () => Promise<ArticleVideoRepository>): void {
  let videos: ArticleVideoRepository;
  beforeEach(async () => {
    videos = await make();
  });
  const added = async (overrides: Partial<ArticleVideo> = {}): Promise<ArticleVideo> => {
    const video = articleVideo(overrides);
    await videos.add(video);
    return video;
  };

  it('gives an article a video only once it is ready', async () => {
    const video = await added({ readyAt: null });
    expect((await videos.find(PRODUCT, video.id)).unwrap()).toEqual(video);
    expect(await videos.use(PRODUCT, [video.id], day(5))).toEqual([video.id]);
    expect((await videos.find(PRODUCT, video.id)).unwrap().usedAt).toEqual(day(1));
    expect(await inTenant(OTHER_TENANT_ID, () => videos.markReady(video.id, day(2)))).toBe(false);
    expect(await videos.markReady(video.id, day(2))).toBe(true);
    expect((await videos.find(PRODUCT, video.id)).unwrap()).toEqual({ ...video, readyAt: day(2) });
    expect(await videos.use(PRODUCT, [video.id], day(5))).toEqual([]);
  });

  it('says that a video is ready once, and never of one that is being deleted', async () => {
    const [video, going] = [await added({ readyAt: null }), await added({ readyAt: null, removedAt: day(2) })];
    expect(await videos.markReady(video.id, day(2))).toBe(true);
    expect(await videos.markReady(video.id, day(4))).toBe(true);
    expect((await videos.find(PRODUCT, video.id)).unwrap().readyAt).toEqual(day(2));
    expect(await videos.markReady(going.id, day(4))).toBe(false);
    expect((await videos.removed(10)).map((row) => row.readyAt)).toEqual([null]);
    expect(await videos.markReady(randomUUID(), day(4))).toBe(false);
  });

  it('keeps whose picture one has (ADR-0179 §6)', async () => {
    const audio = await added({ pictureOf: VIDEO });
    expect(await videos.ready(PRODUCT, [audio.id])).toEqual([audio]);
  });

  it('finds, of the videos asked for, those the product has ready', async () => {
    const [mine, theirs, going, pending] = [await added(), await added({ productId: OTHER_PRODUCT }), await added({ removedAt: day(2) }), await added({ readyAt: null })];
    const asked = [mine.id.toUpperCase(), theirs.id, going.id, pending.id, randomUUID(), 'nada'];
    expect(await videos.ready(PRODUCT.toUpperCase(), asked)).toEqual([mine]);
    expect(await videos.ready(PRODUCT, [])).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => videos.ready(PRODUCT, asked))).toEqual([]);
  });
}

/** What the rows of the subtitles do besides (ADR-0179 §5): they are told without being read. */
export function articleCaptionsRepositoryContract(make: () => Promise<ArticleCaptionsRepository>): void {
  it('tells, of the subtitles asked for, those the product has: of which video, and how many lines', async () => {
    const captions = await make();
    const [mine, theirs, going] = [articleCaptions(), articleCaptions({ productId: OTHER_PRODUCT }), articleCaptions({ removedAt: day(2) })];
    for (const one of [mine, theirs, going]) await captions.add(one);
    const asked = [mine.id.toUpperCase(), theirs.id, going.id, randomUUID(), 'nada'];
    expect(await captions.heads(PRODUCT.toUpperCase(), asked)).toEqual([{ id: mine.id, videoId: VIDEO, lines: 2 }]);
    expect(await captions.heads(PRODUCT, [])).toEqual([]);
    expect(await captions.read(PRODUCT.toUpperCase(), asked)).toEqual([mine]);
    expect(await captions.read(PRODUCT, [])).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => captions.read(PRODUCT, asked))).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => captions.heads(PRODUCT, asked))).toEqual([]);
  });
}

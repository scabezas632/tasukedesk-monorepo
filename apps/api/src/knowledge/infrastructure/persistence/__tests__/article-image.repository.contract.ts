import { randomUUID } from 'node:crypto';
import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ArticleImage } from '../../../domain/article-image.js';
import type { ArticleImageRepository } from '../../../domain/article-image.repository.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const day = (of: number): Date => new Date(Date.UTC(2026, 11, of, 12));

export const articleImage = (overrides: Partial<ArticleImage> = {}): ArticleImage => ({
  id: randomUUID(),
  productId: PRODUCT,
  width: 800,
  height: 600,
  size: 1234,
  createdAt: day(1),
  createdBy: '00000000-0000-7000-8000-0000000000e1',
  usedAt: day(1),
  removedAt: null,
  ...overrides,
});

/** The suite the in-memory and the Mongo rows of the images must pass (ADR-0170 §1). */
export function articleImageRepositoryContract(make: () => Promise<ArticleImageRepository>): void {
  let images: ArticleImageRepository;
  beforeEach(async () => {
    images = await make();
  });
  const added = async (overrides: Partial<ArticleImage> = {}): Promise<ArticleImage> => {
    const image = articleImage(overrides);
    await images.add(image);
    return image;
  };
  const idsOf = (rows: readonly ArticleImage[]): string[] => rows.map((row) => row.id);

  it('reads an image back in its product and its organization only', async () => {
    const image = await added({ createdBy: null });
    expect((await images.find(PRODUCT.toUpperCase(), image.id.toUpperCase())).unwrap()).toEqual(image);
    expect((await images.find(OTHER_PRODUCT, image.id)).isNone()).toBe(true);
    expect((await images.find(PRODUCT, randomUUID())).isNone()).toBe(true);
    expect((await images.find(PRODUCT, 'nada')).isNone()).toBe(true);
    expect((await inTenant(OTHER_TENANT_ID, () => images.find(PRODUCT, image.id))).isNone()).toBe(true);
  });

  it('marks the images a save names as used, and answers those the product does not have', async () => {
    const [mine, theirs, going] = [await added(), await added({ productId: OTHER_PRODUCT }), await added({ removedAt: day(2) })];
    const unknown = randomUUID();
    expect(await images.use(PRODUCT, [mine.id], day(5))).toEqual([]);
    expect((await images.find(PRODUCT, mine.id)).unwrap().usedAt).toEqual(day(5));
    expect(await images.use(PRODUCT, [mine.id, theirs.id, going.id, unknown], day(3))).toEqual([theirs.id, going.id, unknown]);
    expect((await images.find(PRODUCT, mine.id)).unwrap().usedAt).toEqual(day(5)); // never goes back
    expect((await images.find(OTHER_PRODUCT, theirs.id)).unwrap().usedAt).toEqual(day(1));
    expect(await images.use(PRODUCT, [], day(5))).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => images.use(PRODUCT, [mine.id], day(9)))).toEqual([mine.id]);
  });

  it('finds the images nobody named for long, the oldest first, at most as many as asked', async () => {
    const [second, first, recent] = [await added({ usedAt: day(2) }), await added({ usedAt: day(1) }), await added({ usedAt: day(8) })];
    await added({ usedAt: day(1), removedAt: day(3) });
    expect(idsOf(await images.unusedSince(day(8), 10))).toEqual([first.id, second.id]);
    expect(idsOf(await images.unusedSince(day(9), 10))).toContain(recent.id);
    expect(idsOf(await images.unusedSince(day(8), 1))).toEqual([first.id]);
    expect(await inTenant(OTHER_TENANT_ID, () => images.unusedSince(day(9), 10))).toEqual([]);
  });

  it('marks an image as being deleted once, and never one an article took since it was read', async () => {
    const [image, taken] = [await added(), await added()];
    await images.use(PRODUCT, [taken.id], day(5));
    expect(await images.markRemoved(taken, day(9))).toBe(false);
    expect(await inTenant(OTHER_TENANT_ID, () => images.markRemoved(image, day(9)))).toBe(false);
    expect(await images.markRemoved(image, day(9))).toBe(true);
    expect(await images.markRemoved(image, day(10))).toBe(false);
    expect((await images.find(PRODUCT, image.id)).isNone()).toBe(true);
    expect(await images.removed(10)).toEqual([{ ...image, removedAt: day(9) }]);
    await images.delete(image.id);
    expect(await images.removed(10)).toEqual([]);
    expect((await images.find(PRODUCT, taken.id)).isSome()).toBe(true);
  });
}

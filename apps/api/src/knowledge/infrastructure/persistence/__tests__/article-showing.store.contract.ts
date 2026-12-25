import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ArticleShowingStore } from '../../../application/ports/article-showing.store.js';

export interface ArticleShowingWorld {
  readonly showings: ArticleShowingStore;
  reset(): Promise<void>;
}

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, KEYS, INVITE] = [id('aa'), id('ab'), id('a1'), id('a2')];
const at = (time: string): Date => new Date(`2026-12-24T${time}.000Z`);

/** The suite the in-memory and the Mongo store of how many times the articles were shown must pass (ADR-0170 §4). */
export function articleShowingStoreContract(make: () => Promise<ArticleShowingWorld>): void {
  let world: ArticleShowingWorld;
  let next = 0;
  const show = (articleIds: readonly string[], time: string, productId = PRODUCT): Promise<void> =>
    world.showings.add({ productId, at: at(time), articles: articleIds.map((articleId) => ({ id: id((0xc0 + (next++ % 64)).toString(16)), articleId })) });
  const counted = (from: string, to: string, productId = PRODUCT): Promise<ReadonlyMap<string, number>> => world.showings.countByArticle(productId, { from: at(from), to: at(to) });

  beforeEach(async () => {
    next = 0;
    world = await make();
    await world.reset();
  });

  it('adds up how many times each article was shown', async () => {
    await show([KEYS, INVITE], '09:00:00');
    await show([KEYS], '09:59:59');
    await show([KEYS], '14:30:00');
    expect(await counted('00:00:00', '23:00:00')).toEqual(new Map([[KEYS, 3], [INVITE, 1]]));
    await show([], '15:00:00');
    expect(await counted('15:00:00', '16:00:00')).toEqual(new Map());
  });

  it('counts by the hour: the first one of the period, not the one it ends at', async () => {
    await show([KEYS], '09:00:00');
    await show([KEYS], '10:00:00');
    await show([KEYS], '11:00:00');
    expect(await counted('10:00:00', '11:00:00')).toEqual(new Map([[KEYS, 1]]));
  });

  it('counts everybody who is shown the article at once', async () => {
    await Promise.all(Array.from({ length: 12 }, () => show([KEYS], '09:00:00')));
    expect(await counted('09:00:00', '10:00:00')).toEqual(new Map([[KEYS, 12]]));
  });

  it('is of one product and one organization', async () => {
    await show([KEYS], '09:00:00');
    expect(await counted('09:00:00', '10:00:00', OTHER_PRODUCT)).toEqual(new Map());
    expect(await inTenant(OTHER_TENANT_ID, () => counted('09:00:00', '10:00:00'))).toEqual(new Map());
    await inTenant(OTHER_TENANT_ID, () => show([KEYS], '09:00:00'));
    expect(await counted('09:00:00', '10:00:00')).toEqual(new Map([[KEYS, 1]]));
  });
}

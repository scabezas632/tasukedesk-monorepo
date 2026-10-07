import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import type { TopicReader } from '../../../application/ports/topic.reader.js';
import { Topic } from '../../../domain/topic.js';
import type { TopicRepository } from '../../../domain/topic.repository.js';

export interface TopicReaderWorld {
  readonly reader: TopicReader;
  readonly repository: TopicRepository;
  reset(): Promise<void>;
}

export const PRODUCT_A = '00000000-0000-7000-8000-0000000000aa';
export const PRODUCT_B = '00000000-0000-7000-8000-0000000000bb';

/** The suite both the in-memory and the Mongo topic reader must pass (tdd-workflow, contract tests). */
export function topicReaderContract(make: () => Promise<TopicReaderWorld>): void {
  let world: TopicReaderWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', reason: 'test' } });
  });

  /** Stores a topic; the ids the generator hands out grow, so each one is newer than the one before. Answers its id. */
  const seed = async (productId: string, name: string, archived = false): Promise<string> => {
    const topic = expectOk(Topic.create({ productId, name }, ctx));
    if (archived) expectOk(topic.archive(ctx));
    expectOk(await world.repository.save(topic));
    return topic.id;
  };
  const idsOf = async (criteria: { productId: string; after?: string; limit: number }): Promise<string[]> => (await world.reader.page(criteria)).map((row) => row.id);

  describe('TopicReader contract', () => {
    it('lists the topics of a product newest first, a page at a time, each one once', async () => {
      const [a, b, c, d, e] = [await seed(PRODUCT_A, 'A'), await seed(PRODUCT_A, 'B'), await seed(PRODUCT_A, 'C'), await seed(PRODUCT_A, 'D'), await seed(PRODUCT_A, 'E')];
      expect(await idsOf({ productId: PRODUCT_A, limit: 2 })).toEqual([e, d]);
      expect(await idsOf({ productId: PRODUCT_A, limit: 2, after: d })).toEqual([c, b]);
      expect(await idsOf({ productId: PRODUCT_A, limit: 2, after: b })).toEqual([a]);
      expect(await idsOf({ productId: PRODUCT_A, limit: 10 })).toEqual([e, d, c, b, a]);
      expect(await idsOf({ productId: PRODUCT_A, limit: 10, after: a })).toEqual([]);
    });

    it('answers the same page whatever is created between two pages: the order is the id, which no write changes', async () => {
      const [a, b, c] = [await seed(PRODUCT_A, 'A'), await seed(PRODUCT_A, 'B'), await seed(PRODUCT_A, 'C')];
      expect(await idsOf({ productId: PRODUCT_A, limit: 1 })).toEqual([c]);
      await seed(PRODUCT_A, 'Newer');
      expect(await idsOf({ productId: PRODUCT_A, limit: 5, after: c })).toEqual([b, a]);
    });

    it('lists only the topics of the product it is asked for', async () => {
      const a = await seed(PRODUCT_A, 'A');
      const b = await seed(PRODUCT_B, 'B');
      expect(await idsOf({ productId: PRODUCT_A, limit: 10 })).toEqual([a]);
      expect(await idsOf({ productId: PRODUCT_B, limit: 10 })).toEqual([b]);
      expect(await idsOf({ productId: '00000000-0000-7000-8000-0000000000cc', limit: 10 })).toEqual([]);
    });

    it('says what a topic is: its name and whether it is archived, and the archived ones are listed too', async () => {
      const active = await seed(PRODUCT_A, 'Facturación');
      const archived = await seed(PRODUCT_A, 'Acceso', true);
      const rows = await world.reader.page({ productId: PRODUCT_A, limit: 10 });
      expect(rows).toEqual([
        { id: archived, productId: PRODUCT_A, name: 'Acceso', archived: true },
        { id: active, productId: PRODUCT_A, name: 'Facturación', archived: false },
      ]);
      expect(Object.keys(rows[0] ?? {}).sort()).toEqual(['archived', 'id', 'name', 'productId']);
    });

    it('answers nothing, instead of failing, for a product or a cursor that is not an id (the store has UUIDs and would throw)', async () => {
      await seed(PRODUCT_A, 'A');
      expect(await idsOf({ productId: 'ada@example.test', limit: 5 })).toEqual([]);
      expect(await idsOf({ productId: PRODUCT_A, after: 'not-an-id', limit: 5 })).toEqual([]);
    });
  });
}

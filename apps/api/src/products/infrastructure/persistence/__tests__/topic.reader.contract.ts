import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import type { TopicReader } from '../../../application/ports/topic.reader.js';
import { TopicTree } from '../../../domain/topic-tree.js';
import type { TopicTreeRepository } from '../../../domain/topic-tree.repository.js';
import { OTHER_TENANT_ID, inTenant, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';

export interface TopicReaderWorld {
  readonly reader: TopicReader;
  readonly repository: TopicTreeRepository;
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
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });

  /** Stores a topic in the tree of its product; the ids the generator hands out grow, so each one is newer than the one before. Answers its id. */
  const seed = async (productId: string, name: string, archived = false, parentTopicId: string | null = null): Promise<string> => {
    const found = await world.repository.findByProduct(productId);
    const tree = found.isSome() ? found.unwrap() : expectOk(TopicTree.plant(productId));
    const id = expectOk(tree.addTopic({ name, parentTopicId }, ctx));
    if (archived) expectOk(tree.archiveTopic(id, ctx));
    expectOk(await world.repository.save(tree));
    return id;
  };
  const idsOf = async (criteria: { productId: string; after?: string; limit: number }): Promise<string[]> => (await world.reader.page(criteria)).map((row) => row.id);

  // What a customer may choose from (ADR-0042, ADR-0044 route): the ACTIVE topics of the product of their token, each with its parent and depth; nothing archived.
  describe('activeOfProduct (the customer topics)', () => {
    it('answers the active topics of the product with their parent and depth, and none of the archived ones or of another product', async () => {
      const root = await seed(PRODUCT_A, 'Aplicación móvil');
      const child = await seed(PRODUCT_A, 'Inicio de sesión', false, root);
      await seed(PRODUCT_A, 'Archivado', true);
      await seed(PRODUCT_B, 'Otro producto');
      const rows = await world.reader.activeOfProduct(PRODUCT_A);
      expect([...rows].sort((a, b) => a.depth - b.depth)).toEqual([
        { id: root, productId: PRODUCT_A, parentTopicId: null, depth: 1, name: 'Aplicación móvil', archived: false },
        { id: child, productId: PRODUCT_A, parentTopicId: root, depth: 2, name: 'Inicio de sesión', archived: false },
      ]);
    });

    it('answers nothing for a product without topics or a value that is not an id', async () => {
      expect(await world.reader.activeOfProduct(PRODUCT_B)).toEqual([]);
      expect(await world.reader.activeOfProduct('not-an-id')).toEqual([]);
    });
  });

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

    it('says what a topic is: its name, its parent, its depth and whether it is archived, and the archived ones are listed too', async () => {
      const root = await seed(PRODUCT_A, 'Aplicación Mobile');
      const child = await seed(PRODUCT_A, 'Problema de Login', false, root);
      const archived = await seed(PRODUCT_A, 'Android', true, child);
      const rows = await world.reader.page({ productId: PRODUCT_A, limit: 10 });
      expect(rows).toEqual([
        { id: archived, productId: PRODUCT_A, parentTopicId: child, depth: 3, name: 'Android', archived: true },
        { id: child, productId: PRODUCT_A, parentTopicId: root, depth: 2, name: 'Problema de Login', archived: false },
        { id: root, productId: PRODUCT_A, parentTopicId: null, depth: 1, name: 'Aplicación Mobile', archived: false },
      ]);
      expect(Object.keys(rows[0] ?? {}).sort()).toEqual(['archived', 'depth', 'id', 'name', 'parentTopicId', 'productId']);
    });

    it('answers the depth a topic has now: a move changes it', async () => {
      const [mobile, web] = [await seed(PRODUCT_A, 'Aplicación Mobile'), await seed(PRODUCT_A, 'Portal Web')];
      const login = await seed(PRODUCT_A, 'Problema de Login', false, mobile);
      const tree = (await world.repository.findByProduct(PRODUCT_A)).unwrap();
      expectOk(tree.moveTopic(mobile, web, ctx));
      expectOk(await world.repository.save(tree));
      const depths = (await world.reader.page({ productId: PRODUCT_A, limit: 10 })).map((row) => [row.id, row.depth]);
      expect(depths).toEqual([[login, 3], [web, 1], [mobile, 2]]);
    });

    it('answers nothing, instead of failing, for a product or a cursor that is not an id (the store has UUIDs and would throw)', async () => {
      await seed(PRODUCT_A, 'A');
      expect(await idsOf({ productId: 'ada@example.test', limit: 5 })).toEqual([]);
      expect(await idsOf({ productId: PRODUCT_A, after: 'not-an-id', limit: 5 })).toEqual([]);
    });

    it('lists only the topics of the tenant of the context (ADR-0030)', async () => {
      await seed(PRODUCT_A, 'Aplicación móvil');
      expect(await inTenant(OTHER_TENANT_ID, () => idsOf({ productId: PRODUCT_A, limit: 10 }))).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.reader.activeOfProduct(PRODUCT_A))).toEqual([]);
      expect(await idsOf({ productId: PRODUCT_A, limit: 10 })).toHaveLength(1);
    });
  });
}

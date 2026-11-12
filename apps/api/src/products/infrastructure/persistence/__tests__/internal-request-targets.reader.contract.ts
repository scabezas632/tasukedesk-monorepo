import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import type { InternalRequestTargetsReader } from '../../../application/ports/internal-request-targets.reader.js';
import { Product } from '../../../domain/product.js';
import type { ProductRepository } from '../../../domain/product.repository.js';
import { TopicTree } from '../../../domain/topic-tree.js';
import type { TopicTreeRepository } from '../../../domain/topic-tree.repository.js';

export interface InternalRequestTargetsReaderWorld {
  readonly reader: InternalRequestTargetsReader;
  readonly products: ProductRepository;
  readonly trees: TopicTreeRepository;
  reset(): Promise<void>;
}

/** The suite both the in-memory and the Mongo reader of the internal request targets must pass (tdd-workflow, contract tests). */
export function internalRequestTargetsReaderContract(make: () => Promise<InternalRequestTargetsReaderWorld>): void {
  let world: InternalRequestTargetsReaderWorld;
  let contexts: DefaultDomainContextFactory;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    // One generator for both tenants: an id is never handed out twice, whichever tenant asks.
    contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    ctx = contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });

  const aProduct = async (prefix: string, options: { receives: boolean; active?: boolean }): Promise<string> => {
    const created = expectOk(Product.create({ name: `Product ${prefix}`, prefix, timeZone: 'America/Santiago' }, ctx));
    created.configureInternalRequests(options.receives, ctx);
    const product = options.active === false ? Product.fromSnapshot({ ...created.toSnapshot(), active: false }) : created;
    expectOk(await world.products.save(product));
    return product.id;
  };
  const topicsOf = async (productId: string, topics: ReadonlyArray<{ name: string; archived?: boolean }>): Promise<string[]> => {
    const tree = expectOk(TopicTree.plant(productId));
    const ids: string[] = [];
    for (const topic of topics) {
      const id = expectOk(tree.addTopic({ name: topic.name, parentTopicId: null }, ctx));
      if (topic.archived === true) expectOk(tree.archiveTopic(id, ctx));
      ids.push(id);
    }
    expectOk(await world.trees.save(tree));
    return ids;
  };
  const byId = <T extends { id: string }>(rows: readonly T[]): T[] => [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));

  describe('InternalRequestTargetsReader contract', () => {
    it('answers the active products that receive internal requests, with their name and their active topics with parent and depth', async () => {
      const ti = await aProduct('TI', { receives: true });
      const [accesses, vpn] = await topicsOf(ti, [{ name: 'Accesos' }, { name: 'VPN' }, { name: 'Archivado', archived: true }]);
      const billing = await aProduct('FAC', { receives: true });
      await aProduct('IBU', { receives: false });
      await aProduct('OLD', { receives: true, active: false });

      const rows = byId(await world.reader.list());
      expect(rows.map(({ id, name }) => ({ id, name }))).toEqual(byId([{ id: ti, name: 'Product TI' }, { id: billing, name: 'Product FAC' }]));
      const tiTopics = rows.find((row) => row.id === ti)?.topics ?? [];
      expect(byId(tiTopics).map(({ id, name, parentTopicId, depth }) => ({ id, name, parentTopicId, depth }))).toEqual(
        byId([
          { id: accesses as string, name: 'Accesos', parentTopicId: null, depth: 1 },
          { id: vpn as string, name: 'VPN', parentTopicId: null, depth: 1 },
        ]),
      );
      expect(rows.find((row) => row.id === billing)?.topics).toEqual([]);
    });

    it('keeps the parent and the depth of a nested topic', async () => {
      const ti = await aProduct('TI', { receives: true });
      const tree = expectOk(TopicTree.plant(ti));
      const parent = expectOk(tree.addTopic({ name: 'Accesos', parentTopicId: null }, ctx));
      const child = expectOk(tree.addTopic({ name: 'VPN', parentTopicId: parent }, ctx));
      expectOk(await world.trees.save(tree));
      const [row] = await world.reader.list();
      expect(row?.topics.find((topic) => topic.id === child)).toMatchObject({ parentTopicId: parent, depth: 2, name: 'VPN' });
    });

    it('answers nothing when no product receives them', async () => {
      await aProduct('IBU', { receives: false });
      expect(await world.reader.list()).toEqual([]);
    });

    it('never answers a product of another tenant, nor its topics', async () => {
      const mine = await aProduct('TI', { receives: true });
      await inTenant(OTHER_TENANT_ID, async () => {
        const otherCtx = contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: OTHER_TENANT_ID, reason: 'test' } }));
        const theirs = expectOk(Product.create({ name: 'Their TI', prefix: 'OTI', timeZone: 'America/Santiago' }, otherCtx));
        theirs.configureInternalRequests(true, otherCtx);
        expectOk(await world.products.save(theirs));
        const tree = expectOk(TopicTree.plant(mine)); // a tree of B forged under A's product id
        expectOk(tree.addTopic({ name: 'Canary', parentTopicId: null }, otherCtx));
        expectOk(await world.trees.save(tree));
      });
      const rows = await world.reader.list();
      expect(rows.map((row) => row.id)).toEqual([mine]);
      expect(rows[0]?.topics).toEqual([]);
    });
  });
}

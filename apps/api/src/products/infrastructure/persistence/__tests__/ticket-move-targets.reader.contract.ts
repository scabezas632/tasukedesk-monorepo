import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import type { TicketMoveTargetsReader } from '../../../application/ports/ticket-move-targets.reader.js';
import { Product } from '../../../domain/product.js';
import type { ProductRepository } from '../../../domain/product.repository.js';
import { Team } from '../../../domain/team.js';
import type { TeamRepository } from '../../../domain/team.repository.js';
import { TopicTree } from '../../../domain/topic-tree.js';
import type { TopicTreeRepository } from '../../../domain/topic-tree.repository.js';

export interface TicketMoveTargetsReaderWorld {
  readonly reader: TicketMoveTargetsReader;
  readonly products: ProductRepository;
  readonly teams: TeamRepository;
  readonly trees: TopicTreeRepository;
  reset(): Promise<void>;
}

/** The suite both the in-memory and the Mongo reader of the destinations of a move must pass (tdd-workflow, contract tests). */
export function ticketMoveTargetsReaderContract(make: () => Promise<TicketMoveTargetsReaderWorld>): void {
  let world: TicketMoveTargetsReaderWorld;
  let contexts: DefaultDomainContextFactory;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    // One generator for both tenants: an id is never handed out twice, whichever tenant asks.
    contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    ctx = contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });

  const aProduct = async (prefix: string, options: { helpDesk?: boolean; otherTeam?: boolean; active?: boolean } = {}): Promise<string> => {
    const created = expectOk(Product.create({ name: `Product ${prefix}`, prefix, timeZone: 'America/Santiago' }, ctx));
    const product = options.active === false ? Product.fromSnapshot({ ...created.toSnapshot(), active: false }) : created;
    expectOk(await world.products.save(product));
    if (options.helpDesk !== false) expectOk(await world.teams.save(expectOk(Team.create({ productId: product.id, name: `${prefix} help desk`, level: 1 }, ctx))));
    if (options.otherTeam === true) expectOk(await world.teams.save(expectOk(Team.create({ productId: product.id, name: `${prefix} specialists`, level: 2 }, ctx))));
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

  describe('TicketMoveTargetsReader contract', () => {
    it('answers the active products with their help desk, with their name and their active topics with parent and depth', async () => {
      const portal = await aProduct('POR', { otherTeam: true });
      const [accesses, vpn] = await topicsOf(portal, [{ name: 'Accesos' }, { name: 'VPN' }, { name: 'Archivado', archived: true }]);
      const billing = await aProduct('FAC');
      await aProduct('SMA', { helpDesk: false, otherTeam: true }); // only a level-2 team: it takes no tickets
      await aProduct('OLD', { active: false });

      const rows = byId(await world.reader.list());
      expect(rows.map(({ id, name }) => ({ id, name }))).toEqual(byId([{ id: portal, name: 'Product POR' }, { id: billing, name: 'Product FAC' }]));
      const portalTopics = rows.find((row) => row.id === portal)?.topics ?? [];
      expect(byId(portalTopics).map(({ id, name, parentTopicId, depth }) => ({ id, name, parentTopicId, depth }))).toEqual(
        byId([
          { id: accesses as string, name: 'Accesos', parentTopicId: null, depth: 1 },
          { id: vpn as string, name: 'VPN', parentTopicId: null, depth: 1 },
        ]),
      );
      expect(rows.find((row) => row.id === billing)?.topics).toEqual([]);
    });

    it('keeps the parent and the depth of a nested topic', async () => {
      const portal = await aProduct('POR');
      const tree = expectOk(TopicTree.plant(portal));
      const parent = expectOk(tree.addTopic({ name: 'Accesos', parentTopicId: null }, ctx));
      const child = expectOk(tree.addTopic({ name: 'VPN', parentTopicId: parent }, ctx));
      expectOk(await world.trees.save(tree));
      const [row] = await world.reader.list();
      expect(row?.topics.find((topic) => topic.id === child)).toMatchObject({ parentTopicId: parent, depth: 2, name: 'VPN' });
    });

    it('answers nothing when no product takes tickets', async () => {
      await aProduct('SMA', { helpDesk: false });
      expect(await world.reader.list()).toEqual([]);
    });

    it('never answers a product of another tenant, its help desk nor its topics', async () => {
      const mine = await aProduct('POR', { helpDesk: false });
      await inTenant(OTHER_TENANT_ID, async () => {
        const otherCtx = contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: OTHER_TENANT_ID, reason: 'test' } }));
        expectOk(await world.products.save(expectOk(Product.create({ name: 'Their Portal', prefix: 'OPO', timeZone: 'America/Santiago' }, otherCtx))));
        // A help desk and a tree of B forged under A's product id: only the tenancy keeps them from A.
        expectOk(await world.teams.save(expectOk(Team.create({ productId: mine, name: 'Forged help desk', level: 1 }, otherCtx))));
        const tree = expectOk(TopicTree.plant(mine));
        expectOk(tree.addTopic({ name: 'Canary', parentTopicId: null }, otherCtx));
        expectOk(await world.trees.save(tree));
      });
      expect(await world.reader.list()).toEqual([]);
      expectOk(await world.teams.save(expectOk(Team.create({ productId: mine, name: 'POR help desk', level: 1 }, ctx))));
      const rows = await world.reader.list();
      expect(rows.map((row) => row.id)).toEqual([mine]);
      expect(rows[0]?.topics).toEqual([]);
    });
  });
}

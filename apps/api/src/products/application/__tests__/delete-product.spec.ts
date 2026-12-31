import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductGroupRepository } from '../../../../test/in-memory/in-memory-product-group.repository.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTeamReader } from '../../../../test/in-memory/in-memory-team.reader.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err } from '../../../shared/kernel/result.js';
import type { DomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ProductActiveError, ProductAdministrationNotAllowedError, ProductHasTicketsError, ProductNotFoundError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { ProductGroupMemberNotFoundError } from '../../domain/product-group.errors.js';
import { ProductGroup } from '../../domain/product-group.js';
import { Team } from '../../domain/team.js';
import { DeleteProduct, PRODUCT_USAGE_LIMIT } from '../delete-product.js';
import type { DeleteProductReferences } from '../delete-product.js';
import { GetProductUsages } from '../get-product-usages.js';
import { ProductDataErasers } from '../ports/product-data-eraser.js';
import type { ProductDataCounts, ProductDataEraser, ProductErasureTarget } from '../ports/product-data-eraser.js';
import { ProductCreationPolicy } from '../product-creation.policy.js';

const ADMIN_ID = '00000000-0000-7000-8000-00000000ad01';
const PRODUCT_ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';
const UNKNOWN = '00000000-0000-7000-8000-0000000000ee';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000b2';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';

/** An eraser of one context, as the use case sees it: what it counts, what it was asked to erase and the follow-up it hands back. */
class FakeEraser implements ProductDataEraser {
  readonly erased: ProductErasureTarget[] = [];
  readonly followedUp: string[] = [];

  constructor(
    readonly name: string,
    private readonly counts: ProductDataCounts,
    private readonly withFollowUp = false,
  ) {}

  count(): Promise<ProductDataCounts> {
    return Promise.resolve(this.counts);
  }

  erase(target: ProductErasureTarget): Promise<(() => Promise<void>) | undefined> {
    this.erased.push(target);
    return Promise.resolve(this.withFollowUp ? () => Promise.resolve(void this.followedUp.push(target.productId)) : undefined);
  }
}

describe('deleting a product without tickets (ADR-0115 §3)', () => {
  let products: InMemoryProductRepository;
  let groups: InMemoryProductGroupRepository;
  let teams: InMemoryTeamRepository;
  let contexts: DomainContextFactory;
  let erasers: ProductDataErasers;
  let contacts: FakeEraser;
  let files: FakeEraser;
  let tickets: number;
  let escalations: number;
  let askedTeams: readonly string[];
  let deleteProduct: DeleteProduct;
  let usages: GetProductUsages;
  let productId: string;
  let teamId: string;
  const tenantAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] };
  const productAdmin = (): ActorRef => ({
    type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: PRODUCT_ADMIN_ID, tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }], teamIds: [],
  });

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    groups = new InMemoryProductGroupRepository();
    teams = new InMemoryTeamRepository();
    contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    [tickets, escalations, askedTeams] = [0, 0, []];
    erasers = new ProductDataErasers();
    contacts = new FakeEraser('contacts', { contacts: 3 });
    files = new FakeEraser('products', { teams: 1, statuses: 5, widgetLogos: 2 }, true);
    erasers.register(files);
    erasers.register(contacts);
    const references: DeleteProductReferences = {
      tickets: { countOfProduct: (_, limit) => Promise.resolve(Math.min(tickets, limit)) },
      escalations: {
        countRelating: (_, teamIds, limit) => {
          askedTeams = teamIds;
          return Promise.resolve(Math.min(escalations, limit));
        },
      },
      teams: new InMemoryTeamReader(teams),
      erasers,
      groups,
    };
    const members = { listWithAnyRole: () => Promise.resolve([{ id: PRODUCT_ADMIN_ID, name: 'Pat Admin' }]) };
    deleteProduct = new DeleteProduct(products, references, new ProductCreationPolicy(), new InMemoryUnitOfWork(), contexts);
    usages = new GetProductUsages(products, references, members, new ProductCreationPolicy());
    const ctx = contexts.create({ actor: tenantAdmin });
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
    product.deactivate(ctx); // ADR-0115 §3: only an inactive product is deleted
    expectOk(await products.save(product));
    productId = product.id;
    const team = expectOk(Team.create({ productId, name: 'Mesa de ayuda', level: 1 }, ctx));
    expectOk(await teams.save(team));
    teamId = team.id;
    products.outbox.length = 0;
  });

  it('erases every context data of the product with one event, the product id only, then runs the follow-ups', async () => {
    expectOk(await deleteProduct.execute({ actor: tenantAdmin, productId: productId.toUpperCase() }));
    const target = { tenantId: TEST_TENANT_ID, productId };
    expect(contacts.erased).toEqual([target]);
    expect(files.erased).toEqual([target]);
    expect(files.followedUp).toEqual([productId]);
    expect(askedTeams).toEqual([teamId]);
    expect(products.outbox.map((e) => [e.type, e.payload, e.actor])).toEqual([['products.product-deleted', { productId }, { type: 'AGENT', id: ADMIN_ID }]]);
  });

  /** A group with the given members and one alias per member product (ADR-0116 §4, §6), its events already flushed. */
  const seedGroup = async (name: string, members: readonly string[]): Promise<{ groupId: string; aliasIds: string[] }> => {
    const ctx = contexts.create({ actor: tenantAdmin });
    const group = expectOk(ProductGroup.create({ name }, ctx));
    for (const member of members) expectOk(group.addMember(member, ctx));
    const aliasIds = members.map((member, i) => expectOk(group.addAlias({ productId: member, topicId: TOPIC, label: `${name} ${i}` }, ctx)));
    expectOk(await groups.save(group));
    groups.outbox.length = 0;
    return { groupId: group.id, aliasIds };
  };
  const groupOf = async (groupId: string): Promise<ProductGroup> => (await groups.findById(groupId)).unwrap();

  describe('with product groups (ADR-0116 §10)', () => {
    it('takes the product out of every group it is a member of, with its aliases, in the same unit of work, and answers their ids', async () => {
      const portal = await seedGroup('Portal', [productId, OTHER_PRODUCT]);
      const app = await seedGroup('App', [productId]);
      const { removedAliasIds } = expectOk(await deleteProduct.execute({ actor: tenantAdmin, productId }));
      expect(removedAliasIds).toEqual([portal.aliasIds[0], app.aliasIds[0]]);
      const [portalNow, appNow] = [await groupOf(portal.groupId), await groupOf(app.groupId)];
      expect([portalNow.members, portalNow.aliases.map((alias) => alias.id)]).toEqual([[OTHER_PRODUCT], [portal.aliasIds[1]]]);
      expect([appNow.members, appNow.aliases]).toEqual([[], []]);
      expect(groups.outbox.map((e) => [e.type, e.payload])).toEqual([
        ['products.product-group-member-removed', { groupId: portal.groupId, productId, removedAliasIds: [portal.aliasIds[0]] }],
        ['products.product-group-member-removed', { groupId: app.groupId, productId, removedAliasIds: [app.aliasIds[0]] }],
      ]);
    });

    it('writes every group, a member or not, so a concurrent add of the product to one conflicts instead of naming a deleted product', async () => {
      const { groupId } = await seedGroup('Other', [OTHER_PRODUCT]);
      const before = (await groupOf(groupId)).version;
      expect(expectOk(await deleteProduct.execute({ actor: tenantAdmin, productId })).removedAliasIds).toEqual([]);
      expect((await groupOf(groupId)).version).toBe(before + 1);
      expect(groups.outbox).toEqual([]);
    });

    describe('when a group refuses to let the product go', () => {
      afterEach(() => vi.restoreAllMocks());

      it('answers the group error and deletes nothing, instead of deleting the product with the group still naming it', async () => {
        const { groupId } = await seedGroup('Portal', [productId]);
        vi.spyOn(ProductGroup.prototype, 'removeMember').mockReturnValueOnce(Err(new ProductGroupMemberNotFoundError(groupId)));
        expectErr(await deleteProduct.execute({ actor: tenantAdmin, productId }), ProductGroupMemberNotFoundError);
        expect((await products.findById(productId)).isSome()).toBe(true);
        expect(products.outbox).toEqual([]);
      });
    });

    it('leaves the groups when the delete is refused', async () => {
      const { groupId } = await seedGroup('Portal', [productId]);
      tickets = 1;
      expectErr(await deleteProduct.execute({ actor: tenantAdmin, productId }), ProductHasTicketsError);
      expect((await groupOf(groupId)).members).toEqual([productId]);
      expect(groups.outbox).toEqual([]);
    });

    it('counts in its usages the aliases a delete removes', async () => {
      await seedGroup('Portal', [productId, OTHER_PRODUCT]);
      await seedGroup('App', [productId]);
      expect(expectOk(await usages.execute({ actor: tenantAdmin, productId })).groupAliases).toBe(2);
    });
  });

  const reactivate = async (): Promise<void> => {
    const product = (await products.findById(productId)).unwrap();
    product.reactivate(contexts.create({ actor: tenantAdmin }));
    expectOk(await products.save(product));
    products.outbox.length = 0;
  };

  it('refuses with PRODUCT_ACTIVE an active product, before asking for its tickets, erasing nothing', async () => {
    await reactivate();
    tickets = 1; // the active product is refused as such: deactivate it first
    expectErr(await deleteProduct.execute({ actor: tenantAdmin, productId }), ProductActiveError);
    expect(contacts.erased).toEqual([]);
    expect(products.outbox).toEqual([]);
    expect((await products.findById(productId)).isSome()).toBe(true);
  });

  it('checks authorization and existence before whether the product is active', async () => {
    await reactivate();
    expectErr(await deleteProduct.execute({ actor: productAdmin(), productId }), ProductAdministrationNotAllowedError);
    expectErr(await deleteProduct.execute({ actor: tenantAdmin, productId: UNKNOWN }), ProductNotFoundError);
  });

  it('refuses with PRODUCT_HAS_TICKETS when a ticket has the product, erasing nothing', async () => {
    tickets = 1;
    expectErr(await deleteProduct.execute({ actor: tenantAdmin, productId }), ProductHasTicketsError);
    expect(contacts.erased).toEqual([]);
    expect(files.followedUp).toEqual([]);
    expect(products.outbox).toEqual([]);
  });

  it('refuses with PRODUCT_HAS_TICKETS when an escalation reaches one of its teams, erasing nothing', async () => {
    escalations = 1;
    expectErr(await deleteProduct.execute({ actor: tenantAdmin, productId }), ProductHasTicketsError);
    expect(contacts.erased).toEqual([]);
    expect(products.outbox).toEqual([]);
  });

  it('lets only the tenant admin delete it, before saying whether it exists', async () => {
    expectErr(await deleteProduct.execute({ actor: productAdmin(), productId }), ProductAdministrationNotAllowedError);
    expectErr(await deleteProduct.execute({ actor: productAdmin(), productId: UNKNOWN }), ProductAdministrationNotAllowedError);
    expect(contacts.erased).toEqual([]);
  });

  it('answers PRODUCT_NOT_FOUND for an unknown product and for a value that is not an id', async () => {
    expectErr(await deleteProduct.execute({ actor: tenantAdmin, productId: UNKNOWN }), ProductNotFoundError);
    expectErr(await deleteProduct.execute({ actor: tenantAdmin, productId: 'not-an-id' }), ProductNotFoundError);
    expect(contacts.erased).toEqual([]);
  });

  describe('its usages', () => {
    it('counts what blocks a delete and what a delete takes with it, every kind present, and the agents that lose their role', async () => {
      tickets = 2;
      const read = expectOk(await usages.execute({ actor: tenantAdmin, productId: productId.toUpperCase() }));
      expect(read).toEqual({
        productId,
        active: false,
        tickets: { count: 2, capped: false },
        escalations: { count: 0, capped: false },
        toDelete: { teams: 1, statuses: 5, topics: 0, tags: 0, workflowVersions: 0, slaPolicies: 0, automationRules: 0, cannedResponses: 0, reportDashboards: 0, articles: 0, courses: 0, learningPaths: 0, certificates: 0, contacts: 3, mailboxes: 0, apiKeys: 0, signatureFiles: 0, widgetLogos: 2 },
        groupAliases: 0,
        agentsLosingRole: [{ id: PRODUCT_ADMIN_ID, name: 'Pat Admin' }],
      });
    });

    it('says whether the product is active, which a delete refuses', async () => {
      expect(expectOk(await usages.execute({ actor: tenantAdmin, productId })).active).toBe(false);
      await reactivate();
      expect(expectOk(await usages.execute({ actor: tenantAdmin, productId })).active).toBe(true);
    });

    it('caps the counts of tickets and escalations at the limit', async () => {
      [tickets, escalations] = [PRODUCT_USAGE_LIMIT + 5, PRODUCT_USAGE_LIMIT + 1];
      const read = expectOk(await usages.execute({ actor: tenantAdmin, productId }));
      expect([read.tickets, read.escalations]).toEqual([{ count: PRODUCT_USAGE_LIMIT, capped: true }, { count: PRODUCT_USAGE_LIMIT, capped: true }]);
    });

    it('is read by the tenant admin only, and answers PRODUCT_NOT_FOUND for an unknown product', async () => {
      expectErr(await usages.execute({ actor: productAdmin(), productId }), ProductAdministrationNotAllowedError);
      expectErr(await usages.execute({ actor: tenantAdmin, productId: UNKNOWN }), ProductNotFoundError);
      expectErr(await usages.execute({ actor: tenantAdmin, productId: 'nope' }), ProductNotFoundError);
    });
  });
});

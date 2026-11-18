import { beforeEach, describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { GHOST_ID, ProductGroupWorld, TENANT_ADMIN, productAdminOf } from '../../../../test/support/product-group-world.js';
import { ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { ProductGroupNotFoundError } from '../../domain/product-group.errors.js';
import { GetProductGroupTopics } from '../product-group-topics.js';

describe('the topics of a product group\'s members, for its aliases (ADR-0116 §6): GetProductGroupTopics', () => {
  let world: ProductGroupWorld;
  let topics: GetProductGroupTopics;

  beforeEach(() => {
    world = new ProductGroupWorld();
    topics = new GetProductGroupTopics(world.groups, world.trees, world.policy);
  });

  it('answers the level-1 topics of every member product in member order, archived ones flagged, deeper ones left out, to a TENANT_ADMIN without a role in them', async () => {
    const billing = await world.aProduct('Billing', 'BIL');
    const portal = await world.aProduct('Portal', 'POR');
    const ids = await world.topicsOf(billing.id, [['Cobros', null], ['Tarjetas', 'Cobros'], ['Antiguo', null]]);
    await world.archiveTopic(ids['Antiguo'] ?? '');
    const group = await world.aGroup('Suite', [billing.id, portal.id]);
    expect(TENANT_ADMIN.type === 'AGENT' && TENANT_ADMIN.memberships).toEqual([]);

    expect(expectOk(await topics.execute({ actor: TENANT_ADMIN, groupId: group.id.toUpperCase() }))).toEqual([
      { productId: billing.id, topics: [{ id: ids['Cobros'], name: 'Cobros', archived: false }, { id: ids['Antiguo'], name: 'Antiguo', archived: true }] },
      { productId: portal.id, topics: [] }, // a product that never had a topic
    ]);
  });

  it('refuses anyone but the TENANT_ADMIN, a PRODUCT_ADMIN of a member included, and answers PRODUCT_GROUP_NOT_FOUND for an unknown group', async () => {
    const billing = await world.aProduct('Billing', 'BIL');
    const group = await world.aGroup('Suite', [billing.id]);
    expectErr(await topics.execute({ actor: productAdminOf(billing.id), groupId: group.id }), ProductAdministrationNotAllowedError);
    expectErr(await topics.execute({ actor: TENANT_ADMIN, groupId: GHOST_ID }), ProductGroupNotFoundError);
    expectErr(await topics.execute({ actor: TENANT_ADMIN, groupId: 'nope' }), ProductGroupNotFoundError);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { ProductGroupWorld, SERVICE, TENANT_ADMIN } from '../../../../test/support/product-group-world.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import type { ProductGroup } from '../../domain/product-group.js';
import { ListProductAliases } from '../list-product-aliases.js';
import { ProductMemberReadPolicy } from '../product-member-read.policy.js';

const AGENT = '00000000-0000-7000-8000-0000000000a7';
const memberOf = (productId: string, role: 'AGENT' | 'PRODUCT_ADMIN' = 'AGENT'): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: AGENT,
  tenantAdmin: false,
  memberships: [{ productId, role }],
  teamIds: [],
});

// ADR-0116 §14, §15: the rule editor and the report filters of a product offer the aliases that point at it, in every group, with the group they belong to.
describe('ListProductAliases', () => {
  let world: ProductGroupWorld;
  let list: ListProductAliases;
  let helpDeskId: string;
  let billingId: string;
  let help: Record<string, string>;
  let billing: Record<string, string>;
  let portal: ProductGroup;
  let partners: ProductGroup;
  const add = (group: ProductGroup, productId: string, topicId: string | undefined, label: string): string =>
    expectOk(group.addAlias({ productId, topicId: topicId ?? '', label }, world.seedContext()));

  beforeEach(async () => {
    world = new ProductGroupWorld();
    list = new ListProductAliases(world.groups, world.products, world.trees, new ProductMemberReadPolicy());
    helpDeskId = (await world.aProduct('Mesa de Ayuda', 'MDA')).id;
    billingId = (await world.aProduct('Facturaciones', 'FAC')).id;
    help = await world.topicsOf(helpDeskId, [
      ['Anomalía en el sistema', null],
      ['Capacitación', null],
    ]);
    billing = await world.topicsOf(billingId, [['Baja de Proyecto', null]]);
    portal = await world.aGroup('Portal', [helpDeskId, billingId]);
    partners = await world.aGroup('Socios', [helpDeskId]);
  });

  it('answers the aliases of every group that point at the product, group by group in the administrator order, each with its group', async () => {
    const anomaly = add(portal, helpDeskId, help['Anomalía en el sistema'], 'Algo no funciona');
    add(portal, billingId, billing['Baja de Proyecto'], 'Dar de baja un proyecto'); // another product's: never offered here
    const training = add(portal, helpDeskId, help['Capacitación'], 'Quiero aprender');
    expectOk(await world.groups.save(portal));
    const partnerAnomaly = add(partners, helpDeskId, help['Anomalía en el sistema'], 'Incidencia');
    expectOk(await world.groups.save(partners));

    const { items } = expectOk(await list.execute({ actor: memberOf(helpDeskId), productId: helpDeskId }));

    expect(items).toEqual([
      { id: anomaly, label: 'Algo no funciona', groupId: portal.id, groupName: 'Portal', available: true },
      { id: training, label: 'Quiero aprender', groupId: portal.id, groupName: 'Portal', available: true },
      { id: partnerAnomaly, label: 'Incidencia', groupId: partners.id, groupName: 'Socios', available: true },
    ]);
  });

  it('keeps an unavailable alias, flagged: a rule may still name it and old tickets still carry it (ADR-0116 §10, §14)', async () => {
    const training = add(portal, helpDeskId, help['Capacitación'], 'Quiero aprender');
    expectOk(await world.groups.save(portal));
    await world.archiveTopic(help['Capacitación'] ?? '');
    expect(expectOk(await list.execute({ actor: memberOf(helpDeskId, 'PRODUCT_ADMIN'), productId: helpDeskId })).items).toEqual([
      { id: training, label: 'Quiero aprender', groupId: portal.id, groupName: 'Portal', available: false },
    ]);
  });

  it('answers none for a product no group points at, and finds the product whatever the letter case of its id', async () => {
    expect(expectOk(await list.execute({ actor: memberOf(billingId), productId: billingId })).items).toEqual([]);
    const anomaly = add(portal, helpDeskId, help['Anomalía en el sistema'], 'Algo no funciona');
    expectOk(await world.groups.save(portal));
    expect(expectOk(await list.execute({ actor: memberOf(helpDeskId), productId: helpDeskId.toUpperCase() })).items.map((alias) => alias.id)).toEqual([anomaly]);
  });

  it.each<[string, () => ActorRef]>([
    ['an agent of another product', () => memberOf(billingId)],
    ['the organization administrator without a role in the product', () => TENANT_ADMIN],
    ['an API key', () => SERVICE],
  ])('refuses %s before reading anything (403 PRODUCT_ADMINISTRATION_NOT_ALLOWED)', async (_, actor) => {
    add(portal, helpDeskId, help['Anomalía en el sistema'], 'Algo no funciona');
    expectOk(await world.groups.save(portal));
    expectErr(await list.execute({ actor: actor(), productId: helpDeskId }), ProductAdministrationNotAllowedError);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { GHOST_ID, ProductGroupWorld, SERVICE, TENANT_ADMIN } from '../../../../test/support/product-group-world.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { CustomerAuthenticationFailedError } from '../../../contacts/domain/customer-authentication.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { ProductGroup } from '../../domain/product-group.js';
import { ListCustomerAliases } from '../list-customer-aliases.js';

const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const groupCustomer = (groupId: string): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: CONTACT, groupId, companyScope: false });

// ADR-0116 §9: `GET /v1/me/aliases`, what the first selector of a group's widget offers, with the topics the customer may choose under each alias.
describe('ListCustomerAliases', () => {
  let world: ProductGroupWorld;
  let list: ListCustomerAliases;
  let helpDeskId: string;
  let billingId: string;
  let help: Record<string, string>;
  let billing: Record<string, string>;
  let group: ProductGroup;
  const add = (productId: string, topicId: string | undefined, label: string): string => expectOk(group.addAlias({ productId, topicId: topicId ?? '', label }, world.seedContext()));

  beforeEach(async () => {
    world = new ProductGroupWorld();
    list = new ListCustomerAliases(world.groups, world.products, world.trees);
    helpDeskId = (await world.aProduct('Mesa de Ayuda', 'MDA')).id;
    billingId = (await world.aProduct('Facturaciones', 'FAC')).id;
    help = await world.topicsOf(helpDeskId, [
      ['Anomalía en el sistema', null],
      ['Reportes', 'Anomalía en el sistema'],
      ['Academia', 'Anomalía en el sistema'],
      ['Exportar', 'Reportes'],
      ['Obsoleto', 'Anomalía en el sistema'],
      ['Capacitación', null],
    ]);
    await world.archiveTopic(help['Obsoleto'] ?? '');
    billing = await world.topicsOf(billingId, [['Baja de Proyecto', null]]);
    group = await world.aGroup('Portal', [helpDeskId, billingId]);
  });

  it('answers the offered aliases in the order of the administrator, each with only its id, its label and the active subtree of its level-1 topic', async () => {
    const baja = add(billingId, billing['Baja de Proyecto'], 'Dar de baja un proyecto');
    const anomaly = add(helpDeskId, help['Anomalía en el sistema'], 'Algo no funciona');
    expectOk(await world.groups.save(group));
    const { items } = expectOk(await list.execute({ actor: groupCustomer(group.id) }));
    expect(items).toEqual([
      { id: baja, label: 'Dar de baja un proyecto', topics: [{ id: billing['Baja de Proyecto'], name: 'Baja de Proyecto', parentTopicId: null, depth: 1 }] },
      {
        id: anomaly,
        label: 'Algo no funciona',
        topics: [
          { id: help['Anomalía en el sistema'], name: 'Anomalía en el sistema', parentTopicId: null, depth: 1 },
          { id: help['Academia'], name: 'Academia', parentTopicId: help['Anomalía en el sistema'], depth: 2 },
          { id: help['Reportes'], name: 'Reportes', parentTopicId: help['Anomalía en el sistema'], depth: 2 },
          { id: help['Exportar'], name: 'Exportar', parentTopicId: help['Reportes'], depth: 3 },
        ],
      },
    ]);
    expect(JSON.stringify(items)).not.toContain(helpDeskId); // never the product (ADR-0116 §9)
  });

  it('leaves out an alias whose product is inactive or whose level-1 topic was archived (ADR-0116 §10)', async () => {
    add(billingId, billing['Baja de Proyecto'], 'Dar de baja un proyecto');
    add(helpDeskId, help['Capacitación'], 'Capacitación');
    const anomaly = add(helpDeskId, help['Anomalía en el sistema'], 'Algo no funciona');
    expectOk(await world.groups.save(group));
    await world.deactivate(billingId);
    await world.archiveTopic(help['Capacitación'] ?? '');
    expect(expectOk(await list.execute({ actor: groupCustomer(group.id) })).items.map((alias) => alias.id)).toEqual([anomaly]);
  });

  // The walk of the subtree reads archived topics too (`TopicTree.subtreeOf`), at every depth: an archived branch (a level-2 topic and its archived level-3 one;
  // a parent is archived only after its children) is left out whole, keeping its active siblings.
  it('leaves out an archived branch under the alias at every depth, keeping the active siblings', async () => {
    const anomaly = add(helpDeskId, help['Anomalía en el sistema'], 'Algo no funciona');
    expectOk(await world.groups.save(group));
    await world.archiveTopic(help['Exportar'] ?? '');
    await world.archiveTopic(help['Reportes'] ?? '');
    const [alias] = expectOk(await list.execute({ actor: groupCustomer(group.id) })).items;
    expect(alias?.id).toBe(anomaly);
    expect(alias?.topics.map((topic) => topic.name)).toEqual(['Anomalía en el sistema', 'Academia']);
  });

  it('answers none for a group without aliases and for a group that no longer exists', async () => {
    expect(expectOk(await list.execute({ actor: groupCustomer(group.id) })).items).toEqual([]);
    expect(expectOk(await list.execute({ actor: groupCustomer(GHOST_ID) })).items).toEqual([]);
  });

  it.each<[string, ActorRef]>([
    ['a customer of a product', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: CONTACT, productId: GHOST_ID, companyScope: false }],
    ['an agent', TENANT_ADMIN],
    ['a service', SERVICE],
  ])('is refused to %s with the generic customer 401: the aliases are a group widget\'s (ADR-0116 §9)', async (_, actor) => {
    expectErr(await list.execute({ actor }), CustomerAuthenticationFailedError);
  });
});

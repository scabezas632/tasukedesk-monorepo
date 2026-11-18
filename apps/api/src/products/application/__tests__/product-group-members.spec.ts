import { beforeEach, describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { GHOST_ID, ProductGroupWorld, SERVICE, TENANT_ADMIN, productAdminOf } from '../../../../test/support/product-group-world.js';
import { OTHER_TENANT_ID, inTenant } from '../../../../test/support/tenant.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { ProductGroupMemberAlreadyExistsError, ProductGroupMemberNotFoundError, ProductGroupNotFoundError } from '../../domain/product-group.errors.js';
import { AddProductGroupMember, RemoveProductGroupMember } from '../product-group-members.js';

describe('the members of a product group (ADR-0116 §4, §10): AddProductGroupMember and RemoveProductGroupMember', () => {
  let world: ProductGroupWorld;
  let add: AddProductGroupMember;
  let remove: RemoveProductGroupMember;
  let helpDeskId: string;
  let billingId: string;

  beforeEach(async () => {
    world = new ProductGroupWorld();
    add = new AddProductGroupMember(world.groups, world.products, world.policy, world.unitOfWork, world.contexts);
    remove = new RemoveProductGroupMember(world.groups, world.policy, world.unitOfWork, world.contexts, world.rules);
    helpDeskId = (await world.aProduct('Mesa de Ayuda', 'MDA')).id;
    billingId = (await world.aProduct('Facturaciones', 'FAC')).id;
  });

  it('adds products of the organization in order, an inactive one included (its aliases are kept, not offered)', async () => {
    const group = await world.aGroup('Portal');
    await world.deactivate(billingId);
    expectOk(await add.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: helpDeskId.toUpperCase(), correlationId: 'corr-1' }));
    expectOk(await add.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: billingId }));
    expect((await world.group(group.id)).members).toEqual([helpDeskId, billingId]);
    expect(world.groups.outbox.map((e) => [e.type, e.payload])).toEqual([
      ['products.product-group-member-added', { groupId: group.id, productId: helpDeskId }],
      ['products.product-group-member-added', { groupId: group.id, productId: billingId }],
    ]);
  });

  it('refuses a product that does not exist in the organization, or a value that is not an id, writing nothing', async () => {
    const group = await world.aGroup('Portal');
    expectErr(await add.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: GHOST_ID }), ProductNotFoundError);
    expectErr(await add.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: 'x' }), ProductNotFoundError);
    expect(world.groupEvents()).toEqual([]);
  });

  it('refuses a product of another organization', async () => {
    const group = await world.aGroup('Portal');
    const foreignId = await inTenant(OTHER_TENANT_ID, async () => (await world.aProduct('Ajeno', 'AJE')).id);
    expectErr(await add.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: foreignId }), ProductNotFoundError);
  });

  it('refuses a product that is already a member', async () => {
    const group = await world.aGroup('Portal', [helpDeskId]);
    expectErr(await add.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: helpDeskId }), ProductGroupMemberAlreadyExistsError);
  });

  it('removes a member with its aliases in the group, answering their ids (§10, §14)', async () => {
    const topics = await world.topicsOf(helpDeskId, [['Anomalía', null]]);
    const billing = await world.topicsOf(billingId, [['Baja de Proyecto', null]]);
    const group = await world.aGroup('Portal', [helpDeskId, billingId]);
    const ctx = world.seedContext();
    const anomaly = expectOk(group.addAlias({ productId: helpDeskId, topicId: topics['Anomalía'] ?? '', label: 'Anomalía' }, ctx));
    const kept = expectOk(group.addAlias({ productId: billingId, topicId: billing['Baja de Proyecto'] ?? '', label: 'Baja de Proyecto' }, ctx));
    expectOk(await world.groups.save(group));
    world.groups.outbox.length = 0;

    expect(expectOk(await remove.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: helpDeskId }))).toEqual({ removedAliasIds: [anomaly] });
    const stored = await world.group(group.id);
    expect(stored.members).toEqual([billingId]);
    expect(stored.aliases.map((alias) => alias.id)).toEqual([kept]);
    expect(world.groupEvents()).toEqual(['products.product-group-member-removed']);
    expect(world.rules.forgotten).toEqual([{ productId: helpDeskId, aliasIds: [anomaly] }]); // §14: the rules of the product that name them are paused
  });

  it('removes a member whose product was deleted meanwhile: only membership is checked', async () => {
    const group = await world.aGroup('Portal', [GHOST_ID]);
    expect(expectOk(await remove.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: GHOST_ID }))).toEqual({ removedAliasIds: [] });
    expect(world.rules.forgotten).toEqual([]);
  });

  it('removes a member named by its id in upper case', async () => {
    const group = await world.aGroup('Portal', [helpDeskId, billingId]);
    expectOk(await remove.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: helpDeskId.toUpperCase() }));
    expect((await world.group(group.id)).members).toEqual([billingId]);
  });

  it('refuses to remove a product that is not a member, or a value that is not an id', async () => {
    const group = await world.aGroup('Portal', [helpDeskId]);
    expectErr(await remove.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: billingId }), ProductGroupMemberNotFoundError);
    expectErr(await remove.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: 'not-an-id' }), ProductGroupMemberNotFoundError);
    expect((await world.group(group.id)).members).toEqual([helpDeskId]);
  });

  it('refuses anyone but the TENANT_ADMIN before looking for the group, and answers PRODUCT_GROUP_NOT_FOUND for an unknown one', async () => {
    expectErr(await add.execute({ actor: productAdminOf(helpDeskId), groupId: GHOST_ID, productId: helpDeskId }), ProductAdministrationNotAllowedError);
    expectErr(await remove.execute({ actor: SERVICE, groupId: GHOST_ID, productId: helpDeskId }), ProductAdministrationNotAllowedError);
    expectErr(await add.execute({ actor: TENANT_ADMIN, groupId: GHOST_ID, productId: helpDeskId }), ProductGroupNotFoundError);
    expectErr(await remove.execute({ actor: TENANT_ADMIN, groupId: GHOST_ID, productId: helpDeskId }), ProductGroupNotFoundError);
  });
});

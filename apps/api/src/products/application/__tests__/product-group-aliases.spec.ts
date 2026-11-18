import { beforeEach, describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { GHOST_ID, ProductGroupWorld, SERVICE, TENANT_ADMIN, productAdminOf } from '../../../../test/support/product-group-world.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import {
  AliasLabelTakenError,
  AliasNotFoundError,
  AliasProductNotInGroupError,
  InvalidProductGroupDataError,
  ProductGroupNotFoundError,
} from '../../domain/product-group.errors.js';
import type { ProductGroup } from '../../domain/product-group.js';
import { AliasTopicNotAvailableError } from '../group-alias.errors.js';
import { AddGroupAlias, RemoveGroupAlias, RenameGroupAlias, ReorderGroupAliases } from '../product-group-aliases.js';

describe('the aliases of a product group (ADR-0116 §6, §10): AddGroupAlias, RenameGroupAlias, ReorderGroupAliases and RemoveGroupAlias', () => {
  let world: ProductGroupWorld;
  let add: AddGroupAlias;
  let rename: RenameGroupAlias;
  let reorder: ReorderGroupAliases;
  let remove: RemoveGroupAlias;
  let helpDeskId: string;
  let billingId: string;
  let topics: Record<string, string>;
  let group: ProductGroup;
  const topic = (name: string): string => topics[name] ?? '';

  beforeEach(async () => {
    world = new ProductGroupWorld();
    add = new AddGroupAlias(world.groups, world.trees, world.policy, world.unitOfWork, world.contexts);
    rename = new RenameGroupAlias(world.groups, world.policy, world.unitOfWork, world.contexts);
    reorder = new ReorderGroupAliases(world.groups, world.policy, world.unitOfWork, world.contexts);
    remove = new RemoveGroupAlias(world.groups, world.policy, world.unitOfWork, world.contexts, world.rules);
    helpDeskId = (await world.aProduct('Mesa de Ayuda', 'MDA')).id;
    billingId = (await world.aProduct('Facturaciones', 'FAC')).id;
    topics = await world.topicsOf(helpDeskId, [
      ['Anomalía en el sistema', null],
      ['Academia', 'Anomalía en el sistema'],
      ['Capacitación', null],
      ['Antiguo', null],
    ]);
    await world.archiveTopic(topic('Antiguo'));
    group = await world.aGroup('Portal', [helpDeskId]);
  });

  const addAlias = async (topicName: string, label?: string): Promise<string> =>
    expectOk(await add.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: helpDeskId, topicId: topic(topicName), ...(label === undefined ? {} : { label }) })).aliasId;

  describe('AddGroupAlias', () => {
    it('adds an alias of a member product and an active level-1 topic, labelled with the topic name by default, last in order', async () => {
      const first = await addAlias('Anomalía en el sistema');
      const second = expectOk(
        await add.execute({ actor: TENANT_ADMIN, groupId: group.id.toUpperCase(), productId: helpDeskId.toUpperCase(), topicId: topic('Capacitación').toUpperCase(), label: ' Asesoría o Capacitación ' }),
      ).aliasId;
      expect((await world.group(group.id)).aliases).toEqual([
        { id: first, productId: helpDeskId, topicId: topic('Anomalía en el sistema'), label: 'Anomalía en el sistema' },
        { id: second, productId: helpDeskId, topicId: topic('Capacitación'), label: 'Asesoría o Capacitación' },
      ]);
      expect(world.groups.outbox.map((e) => [e.type, e.payload])).toEqual([
        ['products.product-group-alias-added', { groupId: group.id, aliasId: first, productId: helpDeskId, topicId: topic('Anomalía en el sistema') }],
        ['products.product-group-alias-added', { groupId: group.id, aliasId: second, productId: helpDeskId, topicId: topic('Capacitación') }],
      ]);
    });

    it.each([
      ['a level-2 topic', 'Academia'],
      ['an archived topic', 'Antiguo'],
    ])('refuses %s, writing nothing', async (_, name) => {
      expectErr(await add.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: helpDeskId, topicId: topic(name) }), AliasTopicNotAvailableError);
      expect(world.groupEvents()).toEqual([]);
    });

    it('refuses a topic of another product, an unknown topic and a value that is not an id', async () => {
      const billing = await world.topicsOf(billingId, [['Baja de Proyecto', null]]);
      for (const topicId of [billing['Baja de Proyecto'] ?? '', GHOST_ID, 'nope']) {
        const error = expectErr(await add.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: helpDeskId, topicId }), AliasTopicNotAvailableError);
        expect(error.message).not.toContain('nope');
      }
    });

    it('refuses a product with no topic tree yet', async () => {
      const fresh = await world.aGroup('Partners', [billingId]);
      expectErr(await add.execute({ actor: TENANT_ADMIN, groupId: fresh.id, productId: billingId, topicId: GHOST_ID }), AliasTopicNotAvailableError);
    });

    it('refuses a product that is not a member of the group, before looking at its topics', async () => {
      expectErr(await add.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: billingId, topicId: GHOST_ID }), AliasProductNotInGroupError);
    });

    it('refuses a label another alias of the group has, the default one included', async () => {
      await addAlias('Anomalía en el sistema', 'Soporte');
      expectErr(await add.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: helpDeskId, topicId: topic('Capacitación'), label: 'SOPORTE' }), AliasLabelTakenError);
      await addAlias('Capacitación');
      expectErr(await add.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: helpDeskId, topicId: topic('Capacitación') }), AliasLabelTakenError);
    });

    it('refuses a blank label: only a label left out takes the topic name', async () => {
      expect(expectErr(await add.execute({ actor: TENANT_ADMIN, groupId: group.id, productId: helpDeskId, topicId: topic('Capacitación'), label: ' ' }), InvalidProductGroupDataError).field).toBe('label');
    });
  });

  describe('RenameGroupAlias, ReorderGroupAliases and RemoveGroupAlias', () => {
    it('renames an alias; the same label writes nothing', async () => {
      const aliasId = await addAlias('Capacitación');
      world.groups.outbox.length = 0;
      expectOk(await rename.execute({ actor: TENANT_ADMIN, groupId: group.id, aliasId: aliasId.toUpperCase(), label: 'Asesoría' }));
      expectOk(await rename.execute({ actor: TENANT_ADMIN, groupId: group.id, aliasId, label: 'Asesoría' }));
      expect((await world.group(group.id)).aliases.map((alias) => alias.label)).toEqual(['Asesoría']);
      expect(world.groupEvents()).toEqual(['products.product-group-alias-renamed']);
    });

    it('refuses to rename to a label another alias has, and an unknown alias', async () => {
      await addAlias('Anomalía en el sistema');
      const aliasId = await addAlias('Capacitación');
      expectErr(await rename.execute({ actor: TENANT_ADMIN, groupId: group.id, aliasId, label: 'anomalía en el sistema' }), AliasLabelTakenError);
      expectErr(await rename.execute({ actor: TENANT_ADMIN, groupId: group.id, aliasId: GHOST_ID, label: 'X' }), AliasNotFoundError);
    });

    it('reorders the aliases with every one exactly once', async () => {
      const first = await addAlias('Anomalía en el sistema');
      const second = await addAlias('Capacitación');
      world.groups.outbox.length = 0;
      expectOk(await reorder.execute({ actor: TENANT_ADMIN, groupId: group.id, aliasIds: [second, first.toUpperCase()] }));
      expect((await world.group(group.id)).aliases.map((alias) => alias.id)).toEqual([second, first]);
      expect(world.groups.outbox.map((e) => [e.type, e.payload])).toEqual([['products.product-group-aliases-reordered', { groupId: group.id, aliasIds: [second, first] }]]);
      expect(expectErr(await reorder.execute({ actor: TENANT_ADMIN, groupId: group.id, aliasIds: [second] }), InvalidProductGroupDataError).field).toBe('aliasIds');
    });

    it('removes an alias, answering its id (for the rules that name it, §14)', async () => {
      const first = await addAlias('Anomalía en el sistema');
      const second = await addAlias('Capacitación');
      world.groups.outbox.length = 0;
      expect(expectOk(await remove.execute({ actor: TENANT_ADMIN, groupId: group.id, aliasId: first.toUpperCase() }))).toEqual({ removedAliasIds: [first] });
      expect((await world.group(group.id)).aliases.map((alias) => alias.id)).toEqual([second]);
      expect(world.groupEvents()).toEqual(['products.product-group-alias-removed']);
      expectErr(await remove.execute({ actor: TENANT_ADMIN, groupId: group.id, aliasId: first }), AliasNotFoundError);
      expect(world.rules.forgotten).toEqual([{ productId: group.members[0], aliasIds: [first] }]);
    });

    it('answers the conflict of a rule that names the alias, so the removal is tried again', async () => {
      const first = await addAlias('Anomalía en el sistema');
      world.rules.conflicts = 1;
      expectErr(await remove.execute({ actor: TENANT_ADMIN, groupId: group.id, aliasId: first }), ConcurrencyError);
      expect(world.rules.forgotten).toEqual([]);
    });
  });

  it('refuses anyone but the TENANT_ADMIN before looking for the group, and answers PRODUCT_GROUP_NOT_FOUND for an unknown one', async () => {
    const someone = productAdminOf(helpDeskId);
    expectErr(await add.execute({ actor: someone, groupId: GHOST_ID, productId: helpDeskId, topicId: GHOST_ID }), ProductAdministrationNotAllowedError);
    expectErr(await rename.execute({ actor: SERVICE, groupId: GHOST_ID, aliasId: GHOST_ID, label: 'X' }), ProductAdministrationNotAllowedError);
    expectErr(await reorder.execute({ actor: someone, groupId: GHOST_ID, aliasIds: [] }), ProductAdministrationNotAllowedError);
    expectErr(await remove.execute({ actor: someone, groupId: GHOST_ID, aliasId: GHOST_ID }), ProductAdministrationNotAllowedError);
    expectErr(await add.execute({ actor: TENANT_ADMIN, groupId: GHOST_ID, productId: helpDeskId, topicId: GHOST_ID }), ProductGroupNotFoundError);
    expectErr(await rename.execute({ actor: TENANT_ADMIN, groupId: GHOST_ID, aliasId: GHOST_ID, label: 'X' }), ProductGroupNotFoundError);
    expectErr(await reorder.execute({ actor: TENANT_ADMIN, groupId: GHOST_ID, aliasIds: [] }), ProductGroupNotFoundError);
    expectErr(await remove.execute({ actor: TENANT_ADMIN, groupId: GHOST_ID, aliasId: GHOST_ID }), ProductGroupNotFoundError);
  });
});

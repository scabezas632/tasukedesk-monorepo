import { beforeEach, describe, expect, it } from 'vitest';
import { ProductGroupWorld, productAdminOf, SERVICE } from '../../../../test/support/product-group-world.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { ProductGroup } from '../../domain/product-group.js';
import { CustomerAcademySource } from '../customer-academy-source.js';

const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const GHOST = '00000000-0000-7000-8000-0000000000e1';
const ofGroup = (groupId: string): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: CONTACT, groupId, companyScope: false });
const ofProduct = (productId: string): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: CONTACT, productId, companyScope: false });

/** ADR-0170 §2, §8: of which products a customer reads the academy, and by what they go through it. */
describe('the academy a customer reads', () => {
  let world: ProductGroupWorld;
  let source: CustomerAcademySource;
  let [helpDesk, billing, foreign] = ['', '', ''];
  let help: Record<string, string>;
  let group: ProductGroup;

  const aliasOf = async (productId: string, topicId: string | undefined, label: string): Promise<string> => {
    const aliasId = expectOk(group.addAlias({ productId, topicId: topicId ?? '', label }, world.seedContext()));
    expectOk(await world.groups.save(group));
    group = await world.group(group.id);
    return aliasId;
  };

  beforeEach(async () => {
    world = new ProductGroupWorld();
    source = new CustomerAcademySource(world.groups, world.products, world.trees);
    helpDesk = (await world.aProduct('Mesa de Ayuda', 'MDA')).id;
    billing = (await world.aProduct('Facturaciones', 'FAC')).id;
    foreign = (await world.aProduct('Bodega', 'BOD')).id;
    help = await world.topicsOf(helpDesk, [['Acceso', null], ['Capacitación', null]]);
    group = await world.aGroup('Portal', [helpDesk, billing]);
  });

  it('is that of the product of their token, which is gone through by its topics', async () => {
    expect((await source.of(ofProduct(helpDesk))).unwrap()).toEqual({ productIds: [helpDesk] });
    expect(await source.reads(ofProduct(helpDesk), helpDesk)).toBe(true);
    expect(await source.reads(ofProduct(helpDesk), billing)).toBe(false);
  });

  it('is that of every product of their group, which is gone through by its aliases in the order of its administrator', async () => {
    const [learn, enter] = [await aliasOf(helpDesk, help['Capacitación'], 'Aprender'), await aliasOf(helpDesk, help['Acceso'], 'Entrar')];
    expect((await source.of(ofGroup(group.id.toUpperCase()))).unwrap()).toEqual({
      productIds: [helpDesk, billing],
      aliases: [
        { id: learn, label: 'Aprender', productId: helpDesk, topicId: help['Capacitación'] },
        { id: enter, label: 'Entrar', productId: helpDesk, topicId: help['Acceso'] },
      ],
    });
    expect(await source.reads(ofGroup(group.id), billing)).toBe(true);
    expect(await source.reads(ofGroup(group.id), foreign)).toBe(false);
  });

  it('leaves out what the group does not offer now: an inactive product, an archived topic', async () => {
    await aliasOf(helpDesk, help['Capacitación'], 'Aprender');
    const enter = await aliasOf(helpDesk, help['Acceso'], 'Entrar');
    await world.archiveTopic(help['Capacitación'] ?? '');
    await world.deactivate(billing);
    const academy = (await source.of(ofGroup(group.id))).unwrap();
    expect([academy.productIds, academy.aliases?.map(({ id }) => id)]).toEqual([[helpDesk], [enter]]);
    expect(await source.reads(ofGroup(group.id), billing)).toBe(false);
  });

  it('is empty for a group that is gone, and nobody but a customer has one', async () => {
    expect((await source.of(ofGroup(GHOST))).unwrap()).toEqual({ productIds: [], aliases: [] });
    expect(await source.reads(ofGroup(GHOST), helpDesk)).toBe(false);
    for (const actor of [productAdminOf(helpDesk), SERVICE]) {
      expect((await source.of(actor)).isNone()).toBe(true);
      expect(await source.reads(actor, helpDesk)).toBe(false);
    }
  });
});

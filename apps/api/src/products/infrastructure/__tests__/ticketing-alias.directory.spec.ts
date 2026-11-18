import { beforeEach, describe, expect, it } from 'vitest';
import { expectOk } from '../../../../test/support/result.js';
import { GHOST_ID, ProductGroupWorld } from '../../../../test/support/product-group-world.js';
import type { ProductGroup } from '../../domain/product-group.js';
import { ProductsAliasDirectory } from '../ticketing-directories.js';

// ADR-0116 §9, §10: OpenTicket reads the alias a group's customer chose, and whether the group offers it now, through this directory.
describe('ProductsAliasDirectory (OpenTicket: the alias a customer of a group chose)', () => {
  let world: ProductGroupWorld;
  let directory: ProductsAliasDirectory;
  let helpDeskId: string;
  let topics: Record<string, string>;
  let group: ProductGroup;
  let aliasId: string;

  beforeEach(async () => {
    world = new ProductGroupWorld();
    directory = new ProductsAliasDirectory(world.groups, world.products, world.trees);
    helpDeskId = (await world.aProduct('Mesa de Ayuda', 'MDA')).id;
    topics = await world.topicsOf(helpDeskId, [['Anomalía en el sistema', null], ['Academia', 'Anomalía en el sistema']]);
    group = await world.aGroup('Portal', [helpDeskId]);
    const ctx = world.seedContext();
    aliasId = expectOk(group.addAlias({ productId: helpDeskId, topicId: topics['Anomalía en el sistema'] ?? '', label: 'Algo no funciona' }, ctx));
    expectOk(await world.groups.save(group));
  });

  it('answers the product, the level-1 topic and the label of an offered alias, whatever the letter case of the ids', async () => {
    const found = await directory.aliasOf(group.id.toUpperCase(), aliasId.toUpperCase());
    expect(found.unwrap()).toEqual({ productId: helpDeskId, topicId: topics['Anomalía en el sistema'], label: 'Algo no funciona', offered: true });
  });

  it('answers an alias whose product is inactive or whose topic was archived as not offered: the group keeps it (ADR-0116 §10)', async () => {
    await world.deactivate(helpDeskId);
    expect((await directory.aliasOf(group.id, aliasId)).unwrap().offered).toBe(false);
  });

  it('answers an alias whose level-1 topic was archived as not offered', async () => {
    await world.archiveTopic(topics['Academia'] ?? '');
    await world.archiveTopic(topics['Anomalía en el sistema'] ?? '');
    expect((await directory.aliasOf(group.id, aliasId)).unwrap().offered).toBe(false);
  });

  it('answers nothing for an alias of another group, an unknown alias, an unknown group and values that are not ids', async () => {
    const other = await world.aGroup('Otro portal', [helpDeskId]);
    for (const [groupId, alias] of [[other.id, aliasId], [group.id, GHOST_ID], [GHOST_ID, aliasId], ['nope', aliasId], [group.id, 'nope']] as const) {
      expect((await directory.aliasOf(groupId, alias)).isNone(), `${groupId} ${alias}`).toBe(true);
    }
  });
});

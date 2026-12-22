import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { parseBrand, parseWidgetAppearance, resolveWidgetAppearance } from '../../../../kernel/widget-appearance.js';
import type { ResolvedWidgetAppearance } from '../../../../kernel/widget-appearance.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { brand } from '../2026-12-22-001-brand.js';

const AT = new Date('2026-11-10T10:00:00.000Z');
const LOOKS: Readonly<Record<string, unknown>> = {
  nothing: {},
  brandOnly: { colors: { light: { accent: '#0f766e', headerInk: '#fefefe' } }, radius: 0, logo: { light: 'sun' } },
  widgetOnly: { theme: 'dark', seal: false, variant: 'chat' },
  darkLogoOnly: { logo: { dark: 'moon' } },
  emptyGroups: { colors: { light: {} }, logo: {} },
  both: { colors: { light: { ink: '#222222' }, dark: { surface: '#101010' } }, radius: 6, font: 'host', tasu: false, theme: 'auto', logo: { light: 'a', dark: 'b' } },
};

/** ADR-0163, migration: «Ninguna apariencia puede cambiar al actualizar». */
describe('migration 2026-12-22-001-brand', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    for (const name of ['products', 'product_groups', 'widget_appearance_settings']) await db.collection(name).deleteMany({});
  });
  const seed = (name: string, docs: Record<string, unknown>[]) => db.collection(name).insertMany(docs);
  const all = (name: string): Promise<Record<string, unknown>[]> => db.collection(name).find({}).sort({ _id: 1 }).toArray();
  const widget = (value: unknown) => parseWidgetAppearance(value ?? {}).unwrap();

  it('is in the registry of this build, for the databases of the organizations', () => {
    expect(MIGRATIONS).toContain(brand);
    expect(brand.target).toBe('organization');
  });

  it('leaves every product of every organization with the look it had, and the old fields as they were', async () => {
    const names = Object.keys(LOOKS);
    await seed('widget_appearance_settings', names.map((name) => ({ _id: name, tenantId: name, appearance: LOOKS[name], configuredAt: AT, configuredBy: 'ada', revision: 3 })));
    await seed('products', names.flatMap((tenantId) => [...names.map((name) => ({ _id: `${tenantId}/${name}`, tenantId, version: 7, widgetAppearance: LOOKS[name] })), { _id: `${tenantId}/null`, tenantId, version: 7, widgetAppearance: null }]));
    const organizationOf = new Map((await all('widget_appearance_settings')).map((doc) => [doc['tenantId'], doc]));
    const before = new Map<unknown, ResolvedWidgetAppearance>(
      (await all('products')).map((doc) => [doc['_id'], resolveWidgetAppearance({ product: widget(doc['widgetAppearance']), organization: widget(organizationOf.get(doc['tenantId'])?.['appearance']) })]),
    );
    await brand.up(db);

    const settings = new Map((await all('widget_appearance_settings')).map((doc) => [doc['tenantId'], doc as { appearance: unknown; revision: number; brand: { options: unknown; configuredAt: Date; configuredBy: string }; widget: { options: unknown } }]));
    const products = await all('products');
    expect(products).toHaveLength(names.length * (names.length + 1));
    for (const doc of products) {
      const own = settings.get(doc['tenantId']);
      const after = resolveWidgetAppearance({
        product: widget(doc['widget']),
        productBrand: parseBrand(doc['brand'] ?? {}).unwrap(),
        organization: widget(own?.widget.options),
        organizationBrand: parseBrand(own?.brand.options).unwrap(),
      });
      expect(after, String(doc['_id'])).toEqual(before.get(doc['_id']));
      expect(doc['version']).toBe(7);
      expect(doc['widgetAppearance'] ?? null).toEqual(LOOKS[String(doc['_id']).split('/')[1] ?? ''] ?? null);
    }
    expect(settings.get('both')).toMatchObject({ appearance: LOOKS['both'], revision: 3, brand: { configuredAt: AT, configuredBy: 'ada', options: { radius: 6 } }, widget: { options: { font: 'host', tasu: false, theme: 'auto' } } });
  });

  it('runs again without touching a brand saved since, and skips what has nothing to copy', async () => {
    await seed('products', [{ _id: 'p1', widgetAppearance: LOOKS['both'] }, { _id: 'p2', widgetAppearance: LOOKS['both'], brand: { radius: 1 }, widget: null }, { _id: 'p3' }]);
    await seed('widget_appearance_settings', [{ _id: 's1', revision: 2 }]); // only a revision: never saved
    await brand.up(db);
    await db.collection('products').updateOne({ _id: 'p1' as never }, { $set: { brand: { radius: 12 } } });
    const once = [await all('products'), await all('widget_appearance_settings')];
    await brand.up(db);
    expect([await all('products'), await all('widget_appearance_settings')]).toEqual(once);
    expect(once).toMatchObject([[{ brand: { radius: 12 } }, { brand: { radius: 1 }, widget: { theme: 'auto', font: 'host' } }, { _id: 'p3' }], [{ _id: 's1', revision: 2 }]]);
  });

  it('fills what the new version saved as unset before it ran, level by level', async () => {
    await seed('products', [{ _id: 'renamed', widgetAppearance: LOOKS['both'], brand: null, widget: null }]);
    await seed('widget_appearance_settings', [{ _id: 's1', appearance: LOOKS['both'], configuredAt: AT, configuredBy: 'ada', brand: { options: { radius: 1 }, configuredAt: AT, configuredBy: 'bob' } }]);
    await brand.up(db);
    expect((await all('products'))[0]).toMatchObject({ brand: { radius: 6 }, widget: { font: 'host', tasu: false, theme: 'auto' } });
    expect((await all('widget_appearance_settings'))[0]).toMatchObject({ brand: { options: { radius: 1 }, configuredBy: 'bob' }, widget: { options: { font: 'host', theme: 'auto' }, configuredBy: 'ada' } });
  });

  it('leaves the product groups alone: they keep their field and have no brand', async () => {
    const group = { _id: 'g1', widgetAppearance: LOOKS['both'] };
    await seed('product_groups', [group]);
    await brand.up(db);
    expect(await all('product_groups')).toEqual([group]);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { parsePublicPageOptions, resolvePublicPages } from '../../../../kernel/public-page-options.js';
import { parseWidgetAppearance, resolveWidgetAppearance } from '../../../../kernel/widget-appearance.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { brand } from '../2026-12-22-001-brand.js';
import { publicPagesTheme } from '../2026-12-22-002-public-pages-theme.js';

const AT = new Date('2026-11-10T10:00:00.000Z');
const LATER = new Date('2026-12-22T10:00:00.000Z');
/** The look of before the brand, as each level may have it. */
const LOOKS: Readonly<Record<string, unknown>> = { nothing: {}, light: { theme: 'light' }, dark: { theme: 'dark', radius: 4 }, auto: { theme: 'auto', seal: false }, noTheme: { radius: 6, font: 'host' } };

/** ADR-0163, migration: «El tema se copia también a las páginas públicas, para que el formulario se vea igual.» */
describe('migration 2026-12-22-002-public-pages-theme', () => {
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
  const old = (value: unknown) => parseWidgetAppearance(value ?? {}).unwrap();
  const pages = (value: unknown) => parsePublicPageOptions(value ?? {}).unwrap();

  it('is in the registry of this build after the brand, for the databases of the organizations', () => {
    expect(MIGRATIONS.indexOf(publicPagesTheme)).toBeGreaterThan(MIGRATIONS.indexOf(brand));
    expect(publicPagesTheme.id > brand.id).toBe(true);
    expect(publicPagesTheme.target).toBe('organization');
  });

  it('leaves the pages of every product of every organization in the theme they had, coming from the version of before the brand', async () => {
    const names = Object.keys(LOOKS);
    await seed('widget_appearance_settings', names.map((name) => ({ _id: name, tenantId: name, appearance: LOOKS[name], configuredAt: AT, configuredBy: 'ada', revision: 3 })));
    await seed('products', names.flatMap((tenantId) => [...names.map((name) => ({ _id: `${tenantId}/${name}`, tenantId, version: 7, widgetAppearance: LOOKS[name] })), { _id: `${tenantId}/null`, tenantId, version: 7, widgetAppearance: null }]));
    await brand.up(db);
    await publicPagesTheme.up(db);

    const settings = new Map((await all('widget_appearance_settings')).map((doc) => [doc['tenantId'], doc as { publicPages?: { options: unknown }; revision: number }]));
    const products = await all('products');
    expect(products).toHaveLength(names.length * (names.length + 1));
    for (const doc of products) {
      const before = resolveWidgetAppearance({ product: old(doc['widgetAppearance']), organization: old(LOOKS[String(doc['tenantId'])]) }).theme;
      const after = resolvePublicPages({ product: pages(doc['publicPages']), organization: pages(settings.get(doc['tenantId'])?.publicPages?.options) }).theme;
      expect(after, String(doc['_id'])).toBe(before);
      expect(doc['version']).toBe(7);
    }
    expect(settings.get('dark')).toMatchObject({ revision: 3, publicPages: { options: { theme: 'dark' }, configuredAt: AT, configuredBy: 'ada' } });
    expect(settings.get('noTheme')).not.toHaveProperty('publicPages');
  });

  it('copies nothing but the theme, and leaves the widget as it was', async () => {
    const widget = { theme: 'dark', font: 'host', seal: false };
    await seed('products', [{ _id: 'p1', widget, brand: { radius: 4 }, publicPages: null }]);
    await publicPagesTheme.up(db);
    expect(await all('products')).toEqual([{ _id: 'p1', widget, brand: { radius: 4 }, publicPages: { theme: 'dark' } }]);
  });

  it('runs again without touching pages saved since, even without a theme', async () => {
    const saved = { options: { header: 'name' }, configuredAt: LATER, configuredBy: 'bob' };
    await seed('products', [{ _id: 'p1', widget: { theme: 'dark' } }, { _id: 'p2', widget: { theme: 'dark' }, publicPages: { header: 'logo' } }, { _id: 'p3', widget: { theme: 'dark' }, publicPages: {} }, { _id: 'p4', widget: null }]);
    await seed('widget_appearance_settings', [{ _id: 's1', widget: { options: { theme: 'auto' }, configuredAt: AT, configuredBy: 'ada' }, publicPages: saved }, { _id: 's2', revision: 2 }]);
    await publicPagesTheme.up(db);
    await db.collection('products').updateOne({ _id: 'p1' as never }, { $set: { publicPages: { theme: 'light' } } });
    const once = [await all('products'), await all('widget_appearance_settings')];
    await publicPagesTheme.up(db);
    expect([await all('products'), await all('widget_appearance_settings')]).toEqual(once);
    expect(once).toMatchObject([[{ publicPages: { theme: 'light' } }, { publicPages: { header: 'logo' } }, { publicPages: {} }, { widget: null }], [{ publicPages: saved }, { _id: 's2', revision: 2 }]]);
    expect(once[0]?.[2]).toEqual({ _id: 'p3', widget: { theme: 'dark' }, publicPages: {} });
    expect(once[0]?.[3]).toEqual({ _id: 'p4', widget: null });
  });

  it('leaves the product groups alone: their pages are the ones of each product', async () => {
    const group = { _id: 'g1', widgetAppearance: LOOKS['dark'] };
    await seed('product_groups', [group]);
    await publicPagesTheme.up(db);
    expect(await all('product_groups')).toEqual([group]);
  });
});

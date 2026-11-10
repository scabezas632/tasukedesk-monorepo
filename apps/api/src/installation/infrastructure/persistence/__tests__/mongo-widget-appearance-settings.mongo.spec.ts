import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { MongoWidgetAppearanceSettings, WIDGET_APPEARANCE_SETTINGS_COLLECTION, WidgetAppearanceSettingSchema } from '../mongo-widget-appearance-settings.js';
import type { WidgetAppearanceSettingDoc } from '../mongo-widget-appearance-settings.js';
import { parseWidgetAppearance } from '../../../../shared/kernel/widget-appearance.js';
import { widgetAppearanceSettingsContract } from './widget-appearance-settings.contract.js';

const ADMIN = '00000000-0000-7000-8000-00000000ad01';
const AT = new Date('2026-11-10T10:00:00.000Z');

/** ADR-0107 §22: `widget_appearance_settings`, one document per organization, on a real replica set. */
describe('MongoWidgetAppearanceSettings', () => {
  let db: TestDatabase;
  let model: Model<WidgetAppearanceSettingDoc>;
  let store: MongoWidgetAppearanceSettings;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<WidgetAppearanceSettingDoc>('WidgetAppearanceSetting', WidgetAppearanceSettingSchema);
    await model.init();
    store = new MongoWidgetAppearanceSettings(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await model.deleteMany({});
  };

  widgetAppearanceSettingsContract(() => Promise.resolve({ store, reset }));

  it('keeps one document per organization in its own collection, unique on the tenant, also under two saves at once', async () => {
    await reset();
    await inTenant(TEST_TENANT_ID, () =>
      Promise.all([
        store.configureWidgetAppearance({ options: { radius: 2 }, configuredAt: AT, configuredBy: ADMIN }),
        store.configureWidgetAppearance({ options: { radius: 6 }, configuredAt: AT, configuredBy: ADMIN }),
      ]),
    );
    expect(model.collection.collectionName).toBe(WIDGET_APPEARANCE_SETTINGS_COLLECTION);
    expect(WIDGET_APPEARANCE_SETTINGS_COLLECTION).toBe('widget_appearance_settings');
    expect(await model.countDocuments()).toBe(1);
    const indexes = await model.collection.indexes();
    expect(indexes.find((index) => JSON.stringify(index.key) === '{"tenantId":1}')?.unique).toBe(true);
  });

  it('stores the author as a BSON UUID and nothing that identifies a person', async () => {
    await reset();
    await inTenant(TEST_TENANT_ID, () => store.configureWidgetAppearance({ options: parseWidgetAppearance({ colors: { light: { accent: '#0f766e' } }, logo: { light: 'org-logo' } }).unwrap(), configuredAt: AT, configuredBy: ADMIN }));
    const raw = await model.collection.findOne({});
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'appearance', 'configuredAt', 'configuredBy', 'tenantId']);
    expect((raw?.['configuredBy'] as { sub_type: number }).sub_type).toBe(4);
    expect(raw?.['appearance']).toEqual({ colors: { light: { accent: '#0f766e' } }, logo: { light: 'org-logo' } });
  });

  it('refuses to read a stored appearance the parser would not accept: corruption, not inheritance', async () => {
    await reset();
    await inTenant(TEST_TENANT_ID, () => store.configureWidgetAppearance({ options: { radius: 2 }, configuredAt: AT, configuredBy: ADMIN }));
    await model.collection.updateOne({}, { $set: { 'appearance.radius': 99 } });
    await expect(inTenant(TEST_TENANT_ID, () => store.widgetAppearance())).rejects.toThrow('corrupt widget appearance');
  });
});

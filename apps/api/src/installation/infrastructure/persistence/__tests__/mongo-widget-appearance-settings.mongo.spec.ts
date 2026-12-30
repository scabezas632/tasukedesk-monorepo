import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { MongoWidgetAppearanceSettings, WIDGET_APPEARANCE_SETTINGS_COLLECTION, WidgetAppearanceSettingSchema } from '../mongo-widget-appearance-settings.js';
import type { WidgetAppearanceSettingDoc } from '../mongo-widget-appearance-settings.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { Ok } from '../../../../shared/kernel/result.js';
import { parseBrand, parseWidgetAppearance } from '../../../../shared/kernel/widget-appearance.js';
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
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'tenantId', 'widget']);
    expect((raw?.['widget'] as { configuredBy: { sub_type: number } }).configuredBy.sub_type).toBe(4);
    expect((raw?.['widget'] as { options: unknown }).options).toEqual({ colors: { light: { accent: '#0f766e' } }, logo: { light: 'org-logo' } });
  });

  it('refuses to read a stored appearance the parser would not accept: corruption, not inheritance', async () => {
    await reset();
    await inTenant(TEST_TENANT_ID, () => store.configureWidgetAppearance({ options: { radius: 2 }, configuredAt: AT, configuredBy: ADMIN }));
    await model.collection.updateOne({}, { $set: { 'widget.options.radius': 99 } });
    await expect(inTenant(TEST_TENANT_ID, () => store.widgetAppearance())).rejects.toThrow('corrupt widget appearance');
  });

  it('keeps the highlight of the brand beside its options, where an earlier version, which refuses a colour it does not know, never reads it (ADR-0182 §1)', async () => {
    await reset();
    const options = parseBrand({ colors: { light: { accent: '#0f766e', highlight: '#ffc53d' }, dark: { highlight: '#ffb020' } }, radius: 4 }).unwrap();
    await inTenant(TEST_TENANT_ID, async () => {
      await store.configureBrand({ options, configuredAt: AT, configuredBy: ADMIN });
      expect((await store.brand())?.options).toEqual(options);
    });
    expect((await model.collection.findOne({}))?.['brand']).toMatchObject({ options: { colors: { light: { accent: '#0f766e' } }, radius: 4 }, highlight: { light: '#ffc53d', dark: '#ffb020' } });
  });

  it('keeps the category of Tasu beside the options of the brand too, and forgets it when it is no longer chosen (ADR-0185 §1)', async () => {
    await reset();
    await inTenant(TEST_TENANT_ID, async () => {
      await store.configureBrand({ options: parseBrand({ radius: 4, tasuCategory: 'construction' }).unwrap(), configuredAt: AT, configuredBy: ADMIN });
      expect((await store.brand())?.options).toEqual({ radius: 4, tasuCategory: 'construction' });
      const stored = (await model.collection.findOne({}))?.['brand'] as Record<string, unknown>;
      expect([stored['options'], stored['tasuCategory']]).toEqual([{ radius: 4 }, 'construction']);
      await store.configureBrand({ options: parseBrand({ radius: 4 }).unwrap(), configuredAt: AT, configuredBy: ADMIN });
      expect((await store.brand())?.options).toEqual({ radius: 4 });
    });
  });

  it('never writes the appearance of before the brand, which earlier versions read, and names its logos as kept (ADR-0163, migration)', async () => {
    await reset();
    await inTenant(TEST_TENANT_ID, async () => {
      expect(await store.retainedLogos()).toEqual([]);
      await store.bumpRevision();
      await model.collection.updateOne({}, { $set: { appearance: { radius: 4, logo: { light: 'shared' } } } });
      expect([await store.widgetAppearance(), await store.brand()]).toEqual([undefined, undefined]);
      await store.configureBrand({ options: { radius: 6 }, configuredAt: AT, configuredBy: ADMIN });
      expect(await store.retainedLogos()).toEqual(['shared']);
    });
    expect((await model.collection.findOne({}))?.['appearance']).toEqual({ radius: 4, logo: { light: 'shared' } });
  });

  it('keeps the revision on the organization\'s one document, counting every bump', async () => {
    await reset();
    await inTenant(TEST_TENANT_ID, async () => {
      await store.bumpRevision();
      await store.configureWidgetAppearance({ options: { radius: 2 }, configuredAt: AT, configuredBy: ADMIN });
      await store.bumpRevision();
    });
    expect(await model.countDocuments()).toBe(1);
    expect((await model.collection.findOne({}))?.['revision']).toBe(2);
  });

  // ADR-0107 §22, the write skew between the two levels: both saves bump the revision in their own transaction, so the second writer of the one document
  // conflicts while the first is open, and the driver runs its work again once the first committed, on fresh reads.
  it('serializes two transactions that bump the revision at once: the second one runs again after the first commits', async () => {
    await reset();
    const runner = new MongoTransactionRunner(db.connection);
    let releaseFirst!: () => void;
    const firstMayCommit = new Promise<void>((resolve) => (releaseFirst = resolve));
    let firstBumped!: () => void;
    const firstHasBumped = new Promise<void>((resolve) => (firstBumped = resolve));
    let secondAttempts = 0;

    const first = inTenant(TEST_TENANT_ID, () =>
      runner.run(async () => {
        await store.bumpRevision();
        firstBumped();
        await firstMayCommit;
        return Ok(undefined);
      }),
    );
    await firstHasBumped;
    const second = inTenant(TEST_TENANT_ID, () =>
      runner.run(async () => {
        secondAttempts += 1;
        if (secondAttempts > 1) releaseFirst(); // the first attempt met the open write of the first transaction and was aborted
        await store.bumpRevision();
        return Ok(undefined);
      }),
    );
    // Should the second never conflict, it commits at once and the first is released after it: the attempts below then prove the test wrong.
    void second.then(releaseFirst, releaseFirst);

    await Promise.all([first, second]);
    expect(secondAttempts).toBeGreaterThan(1);
    expect((await model.collection.findOne({}))?.['revision']).toBe(2);
  });
});

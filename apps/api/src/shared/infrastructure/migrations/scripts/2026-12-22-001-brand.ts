import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written. */
const PRODUCTS = 'products';
const SETTINGS = 'widget_appearance_settings';

/** An appearance as it is stored: the brand takes these three options, the widget the others. */
interface Appearance {
  readonly colors?: unknown;
  readonly radius?: unknown;
  readonly logo?: unknown;
  readonly [option: string]: unknown;
}

function split({ colors, radius, logo, ...widget }: Appearance): { readonly brand: Appearance; readonly widget: Appearance } {
  const brand = Object.fromEntries(Object.entries({ colors, radius, logo }).filter(([, value]) => value !== undefined && value !== null));
  return { brand, widget };
}

/** Neither new field written yet: a brand somebody saved is never replaced, and a second run finds nothing. */
const NOT_SPLIT = { brand: { $exists: false }, widget: { $exists: false } } as const;

/**
 * ADR-0163, migration: copies the look of every product and of every organization of the location into its two new fields: the colours, the radius and the logos to
 * `brand`, the other options to `widget`. Each level keeps its values at its own level, so nothing resolves to a different look. The old fields (`widgetAppearance`,
 * `appearance`) stay as they are: a replica of the previous version still reads them during the update. Product groups keep their field and have no brand. It never
 * touches `version`: a save in progress is not made stale. Idempotent, and safe to run again after a crash.
 */
export const brand: Migration = {
  id: '2026-12-22-001-brand',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    const products = db.collection(PRODUCTS);
    for await (const doc of products.find({ widgetAppearance: { $type: 'object' }, ...NOT_SPLIT }, { projection: { widgetAppearance: 1 } })) {
      await products.updateOne({ _id: doc._id, ...NOT_SPLIT }, { $set: split(doc['widgetAppearance'] as Appearance) });
    }
    const settings = db.collection(SETTINGS);
    for await (const doc of settings.find({ appearance: { $type: 'object' }, configuredAt: { $exists: true }, configuredBy: { $exists: true }, ...NOT_SPLIT })) {
      const saved = { configuredAt: doc['configuredAt'] as Date, configuredBy: doc['configuredBy'] as unknown };
      const levels = split(doc['appearance'] as Appearance);
      await settings.updateOne({ _id: doc._id, ...NOT_SPLIT }, { $set: { brand: { options: levels.brand, ...saved }, widget: { options: levels.widget, ...saved } } });
    }
  },
};

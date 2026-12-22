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

/** The two new fields, each filled on its own. A save of the new version before this migration leaves `null` in the one nobody set; a value somebody saved is never replaced. */
const LEVELS = ['brand', 'widget'] as const;
/** `null` also matches a field that is not there. */
const UNFILLED = { $or: LEVELS.map((level) => ({ [level]: null })) };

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
    for await (const doc of products.find({ widgetAppearance: { $type: 'object' }, ...UNFILLED }, { projection: { widgetAppearance: 1 } })) {
      const levels = split(doc['widgetAppearance'] as Appearance);
      for (const level of LEVELS) await products.updateOne({ _id: doc._id, [level]: null }, { $set: { [level]: levels[level] } });
    }
    const settings = db.collection(SETTINGS);
    for await (const doc of settings.find({ appearance: { $type: 'object' }, configuredAt: { $exists: true }, configuredBy: { $exists: true }, ...UNFILLED })) {
      const saved = { configuredAt: doc['configuredAt'] as Date, configuredBy: doc['configuredBy'] as unknown };
      const levels = split(doc['appearance'] as Appearance);
      for (const level of LEVELS) await settings.updateOne({ _id: doc._id, [level]: null }, { $set: { [level]: { options: levels[level], ...saved } } });
    }
  },
};

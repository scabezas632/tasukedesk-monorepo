import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written. */
const PRODUCTS = 'products';
const SETTINGS = 'widget_appearance_settings';

/** Pages nobody saved: `null` also matches a field that is not there, and a save of the new version before this migration leaves `null`. */
const UNSAVED = { publicPages: null };

/**
 * ADR-0163, migration: the public pages took the theme of the widget and have their own now (§5), so the theme each level set for its widget is copied to its pages:
 * they look the same after the update. It reads the `widget` field `2026-12-22-001-brand` filled, and copies nothing else: the colours, the radius and the logos reach
 * the pages through the brand. Pages somebody saved are never replaced, not even without a theme. Product groups have no pages of their own. It never touches
 * `version`: a save in progress is not made stale. Idempotent, and safe to run again after a crash.
 */
export const publicPagesTheme: Migration = {
  id: '2026-12-22-002-public-pages-theme',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    const products = db.collection(PRODUCTS);
    for await (const doc of products.find({ 'widget.theme': { $type: 'string' }, ...UNSAVED }, { projection: { widget: 1 } })) {
      const { theme } = doc['widget'] as { readonly theme: string };
      await products.updateOne({ _id: doc._id, ...UNSAVED }, { $set: { publicPages: { theme } } });
    }
    const settings = db.collection(SETTINGS);
    for await (const doc of settings.find({ 'widget.options.theme': { $type: 'string' }, ...UNSAVED }, { projection: { widget: 1 } })) {
      const { options, ...saved } = doc['widget'] as { readonly options: { readonly theme: string }; readonly configuredAt: Date; readonly configuredBy: unknown };
      await settings.updateOne({ _id: doc._id, ...UNSAVED }, { $set: { publicPages: { options: { theme: options.theme }, ...saved } } });
    }
  },
};

import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the name as it was when it was written, never imported from code that may change (its spec compares it with the schema's). */
const COLLECTION = 'organization_custom_field_catalogs';

/**
 * ADR-0120 §1, §5: the custom field catalog of an organization is one document per tenant (`_id` is the tenant id), so it needs no index besides `_id`. This
 * migration creates its collection on EVERY location of the organizations' data (a database of its own included) before the first write, which runs in a
 * transaction. No data changes: product catalogs are untouched (an entry without `scope` reads as `PRODUCT`). Idempotent: a collection that exists is left as it is.
 */
export const organizationCustomFieldCatalogs: Migration = {
  id: '2026-11-23-001-organization-custom-field-catalogs',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    const existing = await db.listCollections({ name: COLLECTION }, { nameOnly: true }).toArray();
    if (existing.length === 0) await db.createCollection(COLLECTION);
  },
};

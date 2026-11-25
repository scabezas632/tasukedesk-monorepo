import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written, never imported from code that may change (its spec compares them with the schema's). */
const COLLECTION = 'custom_field_unifications';
/** The product fields unified into organization fields, as the ticket store maps them on save (ticketing): only the `_id` index. */
const MERGES = 'custom_field_merges';
const INDEXES = [
  { key: { tenantId: 1, organizationFieldId: 1, _id: -1 }, name: 'custom_field_unifications_by_target' },
  // At most one RUNNING unification per field of a product: unique over the running ones only.
  { key: { tenantId: 1, localFieldId: 1 }, name: 'custom_field_unifications_running_by_field', unique: true, partialFilterExpression: { status: 'RUNNING' } },
] as const;

/**
 * ADR-0120 §5 «Unificar»: a unification of a product's field into an organization field is a document of its own (status and counts of its background task),
 * read by the organization field it goes into and by the product field it comes from (at most one running per field, a partial unique index). Once it switches,
 * the ticket store records the merge (`custom_field_merges`, ticketing) so a stale save of a ticket stores the organization field's id. This migration creates both
 * collections and the unifications' indexes on EVERY location of the organizations' data (a database of its own included) before the first write, which runs in a
 * transaction. No data changes: the tickets are found by field id through the existing multikey index of ADR-0118 (`ticket_custom_field_values`), so they need
 * none, and a merge is found by its `_id`. Idempotent: a collection that exists, or an index that exists with the same key and options, is a no-op.
 */
export const customFieldUnifications: Migration = {
  id: '2026-11-24-001-custom-field-unifications',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    for (const name of [COLLECTION, MERGES]) {
      const existing = await db.listCollections({ name }, { nameOnly: true }).toArray();
      if (existing.length === 0) await db.createCollection(name);
    }
    for (const { key, ...options } of INDEXES) await db.collection(COLLECTION).createIndex(key, { ...options });
  },
};

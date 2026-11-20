import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written, never imported from code that may change (its spec compares them with the schema's). */
const COLLECTION = 'tickets';
const KEY = { tenantId: 1, 'customFields.fieldId': 1, 'customFields.value': 1 } as const;
const NAME = 'ticket_custom_field_values';

/**
 * ADR-0118 §10, §14: the inbox filter by custom field value reads the tickets of a field and a value (an equality, a MULTI_SELECT's options, a NUMBER or DATE range)
 * through a multikey index on `customFields.fieldId` and `customFields.value`, after the tenant. The schema declares it too, which builds it where the app connects;
 * this migration builds it on EVERY location of the organizations' data (a database of its own included), over the tickets already stored, before the filter
 * serves. No data changes. Idempotent: creating an index that exists with the same key and name is a no-op, and a location without tickets gets the collection.
 */
export const ticketCustomFieldValuesIndex: Migration = {
  id: '2026-11-20-001-ticket-custom-field-values-index',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    await db.collection(COLLECTION).createIndex(KEY, { name: NAME });
  },
};

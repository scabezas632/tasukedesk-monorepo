import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written, never imported from code that may change (its spec compares the indexes with the schemas'). */
const FROZEN = { partialFilterExpression: { frozenAt: { $type: 'date' } } };
const INDEXES = [
  { collection: 'tickets', key: { tenantId: 1, frozenAt: 1 } },
  { collection: 'contacts', key: { tenantId: 1, frozenAt: -1, _id: -1 } },
] as const;

/**
 * ADR-0191 §5: finds whose data are frozen without reading the others, on EVERY location of the organizations' data (the schemas build it only where the app connects). Nobody is frozen
 * yet, and a ticket or a contact without the field is one that is not. Idempotent: an index that exists is a no-op.
 */
export const dataFreeze: Migration = {
  id: '2027-01-03-001-data-freeze',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    for (const { collection, key } of INDEXES) await db.collection(collection).createIndex(key, FROZEN);
  },
};

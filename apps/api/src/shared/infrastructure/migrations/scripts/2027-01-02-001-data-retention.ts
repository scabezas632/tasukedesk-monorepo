import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written, never imported from code that may change (its spec compares the indexes with the schemas'). */
const INDEXES = [
  { collection: 'tickets', key: { tenantId: 1, erasedAt: 1, retentionStartsAt: 1, _id: 1 }, options: { partialFilterExpression: { retentionStartsAt: { $type: 'date' } } } },
  { collection: 'tickets', key: { tenantId: 1, erasedImport: 1 }, options: { partialFilterExpression: { erasedImport: { $type: 'string' } } } },
  { collection: 'contacts', key: { tenantId: 1, lastActivityAt: 1, _id: 1 }, options: {} },
  { collection: 'outbox', key: { tenantId: 1, dedupeKey: 1, publishedAt: 1 }, options: { partialFilterExpression: { status: 'published' } } },
  { collection: 'audit_entries', key: { tenantId: 1, occurredAt: 1 }, options: {} },
] as const;

/**
 * ADR-0191 §6: what the daily task of the periods reads by, on EVERY location of the organizations' data (the schemas build it only where the app connects). Nobody knows when the
 * contacts already there were last here, so their period starts now. Idempotent: an index that exists is a no-op, and a date already written stays.
 */
export const dataRetention: Migration = {
  id: '2027-01-02-001-data-retention',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    for (const { collection, key, options } of INDEXES) await db.collection(collection).createIndex(key, options);
    await db.collection('contacts').updateMany({ lastActivityAt: null }, { $set: { lastActivityAt: new Date() } });
  },
};

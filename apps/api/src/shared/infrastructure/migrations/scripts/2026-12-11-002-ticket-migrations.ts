import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written, never imported from code that may change (its spec compares them with the schema's). */
const COLLECTION = 'ticket_migrations';
const INDEXES = [
  { key: { tenantId: 1, productId: 1 }, name: 'ticket_migrations_one_running', unique: true, partialFilterExpression: { active: true } },
  { key: { tenantId: 1, productId: 1, _id: -1 }, name: 'ticket_migrations_product' },
] as const;

/**
 * ADR-0142 §5: the passes of tickets to the current version of a workflow are one document each, in a collection of their own, with at most one running pass per
 * product and the lookup of the newest pass of a product. The schema declares the indexes too, which builds them where the app connects; this migration creates the
 * collection and builds them on EVERY location of the organizations' data (a database of its own included) before the first write, which runs in a transaction. No
 * stored data changes. Idempotent: a collection that exists is left as it is, and creating an index that exists with the same key and name is a no-op.
 */
export const ticketMigrations: Migration = {
  id: '2026-12-11-002-ticket-migrations',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    const existing = await db.listCollections({ name: COLLECTION }, { nameOnly: true }).toArray();
    if (existing.length === 0) await db.createCollection(COLLECTION);
    const collection = db.collection(COLLECTION);
    for (const { key, ...options } of INDEXES) await collection.createIndex(key, options);
  },
};

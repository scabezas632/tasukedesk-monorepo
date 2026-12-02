import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written, never imported from code that may change (its spec compares them with the schema's). */
const COLLECTION = 'personal_access_tokens';
const INDEXES = [
  { key: { tenantId: 1, prefix: 1 }, name: 'personal_access_token_prefix', unique: true },
  { key: { tenantId: 1, _id: -1 }, name: 'personal_access_token_list' },
  { key: { tenantId: 1, agentId: 1, _id: -1 }, name: 'personal_access_token_agent' },
] as const;

/**
 * ADR-0131 §2, §4: the personal access tokens of the agents are one document each, in a collection of their own, with the lookup by prefix (unique per tenant) and
 * the lists by tenant and by agent. The schema declares the indexes too, which builds them where the app connects; this migration creates the collection and builds
 * them on EVERY location of the organizations' data (a database of its own included) before the first write, which runs in a transaction. No stored data changes.
 * Idempotent: a collection that exists is left as it is, and creating an index that exists with the same key and name is a no-op.
 */
export const personalAccessTokens: Migration = {
  id: '2026-12-02-001-personal-access-tokens',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    const existing = await db.listCollections({ name: COLLECTION }, { nameOnly: true }).toArray();
    if (existing.length === 0) await db.createCollection(COLLECTION);
    const collection = db.collection(COLLECTION);
    for (const { key, ...options } of INDEXES) await collection.createIndex(key, options);
  },
};

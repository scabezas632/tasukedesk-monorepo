import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the name as it was when it was written. */
const DIRECTORY_COLLECTION = 'personal_access_tokens';

/**
 * ADR-0131 §2: the global directory finds the tenant of a token by the hash of its secret (ADR-0030 §3), in a collection of its own keyed by the hash (so only `_id`).
 * It is written in the unit of work of the token (a transaction), so the collection exists before the first token is created. No data changes; idempotent.
 */
export const directoryPersonalAccessTokens: Migration = {
  id: '2026-12-02-002-directory-personal-access-tokens',
  target: 'directory',
  async up(db: MigrationDb): Promise<void> {
    const existing = await db.listCollections({ name: DIRECTORY_COLLECTION }, { nameOnly: true }).toArray();
    if (existing.length === 0) await db.createCollection(DIRECTORY_COLLECTION);
  },
};

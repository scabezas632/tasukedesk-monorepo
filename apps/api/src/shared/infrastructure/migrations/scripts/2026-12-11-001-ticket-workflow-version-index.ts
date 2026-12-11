import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written, never imported from code that may change (its spec compares them with the schema's). */
const COLLECTION = 'tickets';
const KEY = { tenantId: 1, productId: 1, workflowVersion: 1, _id: 1 } as const;
const NAME = 'ticket_workflow_version';

/**
 * ADR-0142 §5, §8: the pass of a product's tickets to the current version of its workflow reads the tickets with a LOWER version, lowest first and then by id, a
 * page at a time, and the preview counts them; the index leads with the tenant and the product and ends in the order of the walk. The schema declares it too, which
 * builds it where the app connects; this migration builds it on EVERY location of the organizations' data (a database of its own included), over the tickets already
 * stored, before the first pass. No data changes. Idempotent: creating an index that exists with the same key and name is a no-op, and a location without tickets
 * gets the collection.
 */
export const ticketWorkflowVersionIndex: Migration = {
  id: '2026-12-11-001-ticket-workflow-version-index',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    await db.collection(COLLECTION).createIndex(KEY, { name: NAME });
  },
};

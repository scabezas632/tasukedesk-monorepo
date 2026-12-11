import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { TICKET_WORKFLOW_VERSION_INDEX_KEY, TICKET_WORKFLOW_VERSION_INDEX_NAME } from '../../../../../ticketing/infrastructure/persistence/ticket.schema.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { ticketWorkflowVersionIndex } from '../2026-12-11-001-ticket-workflow-version-index.js';

/** ADR-0142 §5: the pass of a product's tickets to the current workflow reads them by version through an index that exists on every location, the tickets already stored included. */
describe('migration 2026-12-11-001-ticket-workflow-version-index', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await db.collection('tickets').drop().catch(() => undefined);
  });

  const indexOf = async () => (await db.collection('tickets').indexes()).find((index) => index.name === TICKET_WORKFLOW_VERSION_INDEX_NAME);

  it('is in the registry of this build, for the organizations', () => {
    expect(MIGRATIONS).toContain(ticketWorkflowVersionIndex);
    expect(ticketWorkflowVersionIndex.target).toBe('organization');
  });

  it('builds the index the schema declares over the tickets already stored, and runs again as a no-op', async () => {
    await db.collection('tickets').insertMany([
      { _id: 't1' as never, tenantId: 'tenant-a', productId: 'p1', workflowVersion: 1 },
      { _id: 't2' as never, tenantId: 'tenant-a', productId: 'p1', workflowVersion: 2 },
    ]);
    await ticketWorkflowVersionIndex.up(db, { tenantIds: [] });
    await ticketWorkflowVersionIndex.up(db, { tenantIds: [] });

    expect((await indexOf())?.key).toEqual(TICKET_WORKFLOW_VERSION_INDEX_KEY);
    const found = await db.collection('tickets').find({ tenantId: 'tenant-a', productId: 'p1', workflowVersion: { $lt: 2 } }, { hint: TICKET_WORKFLOW_VERSION_INDEX_NAME }).sort({ workflowVersion: 1, _id: 1 }).toArray();
    expect(found.map((doc) => doc._id)).toEqual(['t1']);
  });

  it('creates the collection when the location has no tickets yet', async () => {
    await ticketWorkflowVersionIndex.up(db, { tenantIds: [] });
    expect(await indexOf()).toBeDefined();
  });
});

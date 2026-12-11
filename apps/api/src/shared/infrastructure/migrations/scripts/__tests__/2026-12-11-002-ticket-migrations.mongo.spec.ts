import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { TICKET_MIGRATIONS_COLLECTION, TicketMigrationSchema } from '../../../../../ticketing/infrastructure/persistence/ticket-migration.schema.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { ticketMigrations } from '../2026-12-11-002-ticket-migrations.js';

/** ADR-0142 §5: the collection of the passes of tickets to the current workflow and its indexes exist on every location of the organizations' data. */
describe('migration 2026-12-11-002-ticket-migrations', () => {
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
    await db.collection(TICKET_MIGRATIONS_COLLECTION).drop().catch(() => undefined);
  });

  it('is in the registry of this build, for the organizations', () => {
    expect(MIGRATIONS).toContain(ticketMigrations);
    expect(ticketMigrations.target).toBe('organization');
  });

  it('builds the indexes the schema declares, under the same names and options, and runs again as a no-op', async () => {
    await ticketMigrations.up(db, { tenantIds: [] });
    await ticketMigrations.up(db, { tenantIds: [] });
    const built = (await db.collection(TICKET_MIGRATIONS_COLLECTION).indexes()).filter((index) => index.name !== '_id_');
    const declared = TicketMigrationSchema.indexes().map(([key, options]) => ({ name: options?.name, key, unique: options?.unique === true, partial: options?.partialFilterExpression }));
    expect(built.map((index) => ({ name: index.name, key: index.key, unique: index.unique === true, partial: index.partialFilterExpression })).sort((a, b) => String(a.name).localeCompare(String(b.name)))).toEqual(
      declared.sort((a, b) => String(a.name).localeCompare(String(b.name))),
    );
  });

  it('leaves a pass already stored as it was', async () => {
    const stored = { _id: 'm1' as never, tenantId: 'tenant-a', productId: 'p1', state: 'RUNNING', active: true };
    await db.collection(TICKET_MIGRATIONS_COLLECTION).insertOne(stored);
    await ticketMigrations.up(db, { tenantIds: [] });
    expect(await db.collection(TICKET_MIGRATIONS_COLLECTION).find().toArray()).toEqual([stored]);
  });
});

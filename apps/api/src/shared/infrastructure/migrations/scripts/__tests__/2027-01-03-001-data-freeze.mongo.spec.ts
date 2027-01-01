import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { ContactSchema } from '../../../../../contacts/infrastructure/persistence/contact.schema.js';
import { TicketSchema } from '../../../../../ticketing/infrastructure/persistence/ticket.schema.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { dataFreeze } from '../2027-01-03-001-data-freeze.js';

const SCHEMAS = { tickets: TicketSchema, contacts: ContactSchema };

/** ADR-0191 §5: whose data are frozen is found without reading the others, in every location of the organizations' data. */
describe('migration 2027-01-03-001-data-freeze', () => {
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
    for (const name of Object.keys(SCHEMAS)) await db.collection(name).drop().catch(() => undefined);
  });

  it('is in the registry of this build, for the organizations', () => {
    expect(MIGRATIONS).toContain(dataFreeze);
    expect(dataFreeze.target).toBe('organization');
  });

  it('builds the indexes that the schemas declare over the frozen ones, and runs again as a no-op', async () => {
    await dataFreeze.up(db);
    await dataFreeze.up(db);
    for (const [name, schema] of Object.entries(SCHEMAS)) {
      const built = (await db.collection(name).indexes()).filter(({ name: index }) => index !== '_id_').map(({ key, partialFilterExpression }) => [key, partialFilterExpression as unknown]);
      const declared = schema.indexes().flatMap(([key, options]) => (Object.hasOwn(key, 'frozenAt') ? [[key, (options as { partialFilterExpression?: unknown }).partialFilterExpression]] : []));
      expect(built).toEqual(declared);
      expect(built).toHaveLength(1);
    }
  });
});

import type { Schema } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { AuditEntrySchema } from '../../../../../audit/infrastructure/persistence/audit-entry.schema.js';
import { ContactSchema } from '../../../../../contacts/infrastructure/persistence/contact.schema.js';
import { TicketSchema } from '../../../../../ticketing/infrastructure/persistence/ticket.schema.js';
import { OutboxSchema } from '../../../persistence/outbox.schema.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { dataRetention } from '../2027-01-02-001-data-retention.js';

const SCHEMAS: Readonly<Record<string, Schema>> = { tickets: TicketSchema, contacts: ContactSchema, outbox: OutboxSchema, audit_entries: AuditEntrySchema };

/** ADR-0191 §6: what the daily task of the periods reads by, in every location of the organizations' data. */
describe('migration 2027-01-02-001-data-retention', () => {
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
    expect(MIGRATIONS).toContain(dataRetention);
    expect(dataRetention.target).toBe('organization');
  });

  it('builds indexes that the schemas declare, and runs again as a no-op', async () => {
    await dataRetention.up(db);
    await dataRetention.up(db);
    for (const [name, schema] of Object.entries(SCHEMAS)) {
      const built = (await db.collection(name).indexes()).filter(({ name: index }) => index !== '_id_');
      const declared = schema.indexes().map(([key, options]) => JSON.stringify([key, (options as { partialFilterExpression?: unknown }).partialFilterExpression ?? null]));
      expect(built.length).toBeGreaterThan(0);
      for (const { key, partialFilterExpression } of built) expect(declared).toContain(JSON.stringify([key, (partialFilterExpression as unknown) ?? null]));
    }
  });

  it('starts the period of the contacts already there, and never again', async () => {
    const earlier = new Date('2026-05-01T00:00:00.000Z');
    await db.collection('contacts').insertMany([{ _id: 'c1' as never, tenantId: 'a' }, { _id: 'c2' as never, tenantId: 'b', lastActivityAt: earlier }]);
    const before = Date.now();
    await dataRetention.up(db);
    const dates = async () => (await db.collection('contacts').find({}).sort({ _id: 1 }).toArray()).map(({ lastActivityAt }) => lastActivityAt as Date);
    const [first, second] = await dates();
    expect(first!.getTime()).toBeGreaterThanOrEqual(before);
    expect(second).toEqual(earlier);
    await dataRetention.up(db);
    expect(await dates()).toEqual([first, second]);
  });
});

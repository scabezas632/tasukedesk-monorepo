import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { CUSTOMER_SUBSCRIPTIONS_COLLECTION, CustomerSubscriptionSchema } from '../../../../../notifications/infrastructure/persistence/customer-subscription.schema.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { customerSubscriptions } from '../2026-12-03-001-customer-subscriptions.js';

/** ADR-0140 §1: the collection of the subscriptions to contacts and companies and its indexes exist on every location of the organizations' data. */
describe('migration 2026-12-03-001-customer-subscriptions', () => {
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
    await db.collection(CUSTOMER_SUBSCRIPTIONS_COLLECTION).drop().catch(() => undefined);
  });

  it('is in the registry of this build, for the organizations', () => {
    expect(MIGRATIONS).toContain(customerSubscriptions);
    expect(customerSubscriptions.target).toBe('organization');
  });

  it('builds the indexes the schema declares, under the same names, and runs again as a no-op', async () => {
    await customerSubscriptions.up(db, { tenantIds: [] });
    await customerSubscriptions.up(db, { tenantIds: [] });
    const built = (await db.collection(CUSTOMER_SUBSCRIPTIONS_COLLECTION).indexes()).filter((index) => index.name !== '_id_');
    const declared = CustomerSubscriptionSchema.indexes().map(([key, options]) => ({ name: options?.name, key, unique: options?.unique === true }));
    expect(built.map((index) => ({ name: index.name, key: index.key, unique: index.unique === true })).sort((a, b) => String(a.name).localeCompare(String(b.name)))).toEqual(
      declared.sort((a, b) => String(a.name).localeCompare(String(b.name))),
    );
  });

  it('leaves a subscription already stored as it was', async () => {
    const stored = { _id: 's1' as never, tenantId: 'tenant-a', agentId: 'agent-1', target: 'COMPANY', targetId: 'company-1', createdAt: new Date('2026-12-03T10:00:00.000Z') };
    await db.collection(CUSTOMER_SUBSCRIPTIONS_COLLECTION).insertOne(stored);
    await customerSubscriptions.up(db, { tenantIds: [] });
    expect(await db.collection(CUSTOMER_SUBSCRIPTIONS_COLLECTION).find().toArray()).toEqual([stored]);
  });
});

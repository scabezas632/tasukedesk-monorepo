import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { systemNoticesWindowKey } from '../2026-10-13-001-system-notices-window-key.js';

/** ADR-0053 §5: a notice is unique per ticket, kind and window; the index per ticket and kind alone would refuse a second escalation window. */
describe('migration 2026-10-13-001-system-notices-window-key', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });

  const uniqueKeys = async (): Promise<string[]> =>
    (await db.collection('system_notices').indexes()).filter((index) => index.unique === true).map((index) => JSON.stringify(index.key));

  it('is registered for every organization location', () => {
    expect(MIGRATIONS).toContain(systemNoticesWindowKey);
    expect(systemNoticesWindowKey.target).toBe('organization');
  });

  it('drops the unique index per ticket and kind, keeping the records and the index per window, and can run again', async () => {
    const notices = db.collection('system_notices');
    await notices.createIndex({ tenantId: 1, ticketId: 1, kind: 1 }, { unique: true });
    await notices.createIndex({ tenantId: 1, ticketId: 1, kind: 1, windowKey: 1 }, { unique: true });
    await notices.insertOne({ tenantId: 't', ticketId: 'a', kind: 'ACKNOWLEDGEMENT', status: 'SENT' });

    await systemNoticesWindowKey.up(db);
    await systemNoticesWindowKey.up(db);

    expect(await uniqueKeys()).toEqual(['{"tenantId":1,"ticketId":1,"kind":1,"windowKey":1}']);
    expect(await notices.countDocuments()).toBe(1);
  });

  it('runs on a location that never had a notice', async () => {
    await db.collection('system_notices').drop();
    await expect(systemNoticesWindowKey.up(db)).resolves.toBeUndefined();
  });
});

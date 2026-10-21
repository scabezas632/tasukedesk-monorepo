import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { ticketRetentionStartsAt } from '../2026-10-21-001-ticket-retention-starts-at.js';

/** The part of a stored ticket this spec reads and writes. */
interface TicketRow {
  _id: string;
  retentionStartsAt?: Date | null;
  [field: string]: unknown;
}

const CREATED_AT = new Date('2026-05-01T08:00:00.000Z');
const CHANGED_AT = new Date('2026-06-10T12:00:00.000Z');
const DISCARDED_AT = new Date('2026-06-11T09:30:00.000Z');
const ALREADY = new Date('2026-07-01T00:00:00.000Z');

/** A ticket document as it was stored before ADR-0072: no `retentionStartsAt` at all. Only the fields the migration reads. */
const aTicketDoc = (id: string, fields: Record<string, unknown>) => ({ _id: id, tenantId: 'tenant-a', createdAt: CREATED_AT, statusChangedAt: CHANGED_AT, discard: null, ...fields });
const inProduct = (id: string, statusCategory: string, fields: Record<string, unknown> = {}) => aTicketDoc(id, { state: 'PRODUCT', statusCategory, ...fields });

/** ADR-0072 §6 and «Migración y despliegue» 5: the tickets already resolved, closed or discarded start the retention of their attachments at the best date known. */
describe('migration 2026-10-21-001-ticket-retention-starts-at', () => {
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
    await db.collection('tickets').deleteMany({});
  });

  const retentionOf = async (id: string): Promise<unknown> => (await db.collection<TicketRow>('tickets').findOne({ _id: id }))?.retentionStartsAt;

  it('is registered for every organization location', () => {
    expect(MIGRATIONS).toContain(ticketRetentionStartsAt);
    expect(ticketRetentionStartsAt.target).toBe('organization');
  });

  it('starts the retention of SOLVED and CLOSED tickets at their last change of status, and of discarded ones at the discard', async () => {
    await db.collection<TicketRow>('tickets').insertMany([
      inProduct('solved', 'SOLVED'),
      inProduct('closed', 'CLOSED'),
      aTicketDoc('discarded', { state: 'DISCARDED', statusCategory: null, discard: { reason: 'SPAM', discardedAt: DISCARDED_AT, previous: null } }),
    ]);
    await ticketRetentionStartsAt.up(db);
    expect(await retentionOf('solved')).toEqual(CHANGED_AT);
    expect(await retentionOf('closed')).toEqual(CHANGED_AT);
    expect(await retentionOf('discarded')).toEqual(DISCARDED_AT);
  });

  it('falls back to the creation for a resolved ticket stored before it had an instant of its last change of status (P18)', async () => {
    await db.collection<TicketRow>('tickets').insertOne(inProduct('old-solved', 'SOLVED'));
    await db.collection<TicketRow>('tickets').updateOne({ _id: 'old-solved' }, { $unset: { statusChangedAt: '' } });
    await ticketRetentionStartsAt.up(db);
    expect(await retentionOf('old-solved')).toEqual(CREATED_AT);
  });

  it('leaves the open tickets and the ones in triage as they were, without a start (read as none)', async () => {
    await db.collection<TicketRow>('tickets').insertMany([
      ...['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'].map((category) => inProduct(category, category)),
      aTicketDoc('triage', { state: 'PENDING_TRIAGE', statusCategory: null }),
    ]);
    await ticketRetentionStartsAt.up(db);
    for (const id of ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'triage']) expect(await retentionOf(id), id).toBeUndefined();
  });

  it('never overwrites a start already there, and running again changes nothing', async () => {
    await db.collection<TicketRow>('tickets').insertMany([inProduct('kept', 'SOLVED', { retentionStartsAt: ALREADY }), inProduct('filled', 'CLOSED')]);
    await ticketRetentionStartsAt.up(db);
    await db.collection<TicketRow>('tickets').updateOne({ _id: 'filled' }, { $set: { statusChangedAt: ALREADY } }); // a later rerun must not move it
    await ticketRetentionStartsAt.up(db);
    expect(await retentionOf('kept')).toEqual(ALREADY);
    expect(await retentionOf('filled')).toEqual(CHANGED_AT);
  });

  it('runs on a location that never had a ticket', async () => {
    await db.collection('tickets').drop().catch(() => undefined);
    await expect(ticketRetentionStartsAt.up(db)).resolves.toBeUndefined();
  });
});

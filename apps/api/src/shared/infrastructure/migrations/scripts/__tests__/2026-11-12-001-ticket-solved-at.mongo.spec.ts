import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { ticketSolvedAt } from '../2026-11-12-001-ticket-solved-at.js';

/** The part of a stored ticket this spec reads and writes. */
interface TicketRow {
  _id: string;
  solvedAt?: Date | null;
  [field: string]: unknown;
}

const CREATED_AT = new Date('2026-05-01T08:00:00.000Z');
const CHANGED_AT = new Date('2026-06-10T12:00:00.000Z');
const RETENTION_AT = new Date('2026-06-09T09:30:00.000Z');
const ALREADY = new Date('2026-07-01T00:00:00.000Z');

/** A ticket document as it was stored before ADR-0107 §15: no `solvedAt` at all. Only the fields the migration reads. */
const aTicketDoc = (id: string, fields: Record<string, unknown>) => ({ _id: id, tenantId: 'tenant-a', createdAt: CREATED_AT, statusChangedAt: CHANGED_AT, retentionStartsAt: null, ...fields });
const inProduct = (id: string, statusCategory: string, fields: Record<string, unknown> = {}) => aTicketDoc(id, { state: 'PRODUCT', statusCategory, ...fields });

/** ADR-0107 §15: the tickets already SOLVED get the best date known of when they were solved. */
describe('migration 2026-11-12-001-ticket-solved-at', () => {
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

  const solvedAtOf = async (id: string): Promise<unknown> => (await db.collection<TicketRow>('tickets').findOne({ _id: id }))?.solvedAt;

  it('is registered for every organization location', () => {
    expect(MIGRATIONS).toContain(ticketSolvedAt);
    expect(ticketSolvedAt.target).toBe('organization');
  });

  it('dates a SOLVED ticket at the start of its retention, else at its last change of status, else at its creation', async () => {
    await db.collection<TicketRow>('tickets').insertMany([inProduct('with-retention', 'SOLVED', { retentionStartsAt: RETENTION_AT }), inProduct('without-retention', 'SOLVED'), inProduct('before-p18', 'SOLVED')]);
    await db.collection<TicketRow>('tickets').updateOne({ _id: 'before-p18' }, { $unset: { statusChangedAt: '', retentionStartsAt: '' } });
    await ticketSolvedAt.up(db);
    expect(await solvedAtOf('with-retention')).toEqual(RETENTION_AT);
    expect(await solvedAtOf('without-retention')).toEqual(CHANGED_AT);
    expect(await solvedAtOf('before-p18')).toEqual(CREATED_AT);
  });

  it('leaves every ticket outside the SOLVED category as it was, without the field (read as none)', async () => {
    await db.collection<TicketRow>('tickets').insertMany([
      ...['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'CLOSED'].map((category) => inProduct(category, category, { retentionStartsAt: RETENTION_AT })),
      aTicketDoc('triage', { state: 'PENDING_TRIAGE', statusCategory: null }),
      aTicketDoc('discarded', { state: 'DISCARDED', statusCategory: null, retentionStartsAt: RETENTION_AT }),
    ]);
    await ticketSolvedAt.up(db);
    for (const id of ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'CLOSED', 'triage', 'discarded']) expect(await solvedAtOf(id), id).toBeUndefined();
  });

  it('never overwrites a solved date already there, and running again changes nothing', async () => {
    await db.collection<TicketRow>('tickets').insertMany([inProduct('kept', 'SOLVED', { solvedAt: ALREADY }), inProduct('filled', 'SOLVED')]);
    await ticketSolvedAt.up(db);
    await db.collection<TicketRow>('tickets').updateOne({ _id: 'filled' }, { $set: { statusChangedAt: ALREADY } }); // a later rerun must not move it
    await ticketSolvedAt.up(db);
    expect(await solvedAtOf('kept')).toEqual(ALREADY);
    expect(await solvedAtOf('filled')).toEqual(CHANGED_AT);
  });

  it('runs on a location that never had a ticket', async () => {
    await db.collection('tickets').drop().catch(() => undefined);
    await expect(ticketSolvedAt.up(db)).resolves.toBeUndefined();
  });
});

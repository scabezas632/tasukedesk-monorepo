import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { toBinary } from '../../../persistence/uuid-binary.js';
import type { Binary } from '../../../persistence/uuid-binary.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { ticketStatusChangedAt } from '../2026-10-25-001-ticket-status-changed-at.js';

/** The part of a stored ticket this spec reads and writes. */
interface TicketRow {
  _id: Binary;
  statusChangedAt?: Date;
  [field: string]: unknown;
}

/** The part of an outbox row the migration reads. */
interface OutboxRow {
  _id: Binary;
  type: string;
  aggregateType: string;
  aggregateId: Binary;
  occurredAt: Date;
}

const CREATED_AT = new Date('2026-09-01T08:00:00.000Z');
const OPENED_AT = new Date('2026-09-01T08:00:01.000Z');
const SOLVED_AT = new Date('2026-09-20T10:00:00.000Z');
const PRIORITY_AT = new Date('2026-09-25T10:00:00.000Z');
const KEPT = new Date('2026-10-20T00:00:00.000Z');

const TICKET_A = '00000000-0000-7000-8000-00000000000a';
const TICKET_B = '00000000-0000-7000-8000-00000000000b';
const TICKET_C = '00000000-0000-7000-8000-00000000000c';

let outboxSeq = 0;
const outboxRow = (ticketId: string, type: string, occurredAt: Date, aggregateType = 'Ticket'): OutboxRow => {
  outboxSeq += 1;
  return { _id: toBinary(`00000000-0000-7000-8000-${outboxSeq.toString(16).padStart(12, '0')}`), type, aggregateType, aggregateId: toBinary(ticketId), occurredAt };
};

/** A ticket document as it was stored before P18: no `statusChangedAt` at all. Only the fields the migration reads. */
const aTicketDoc = (id: string, fields: Record<string, unknown> = {}): TicketRow => ({ _id: toBinary(id), tenantId: 'tenant-a', state: 'PRODUCT', statusCategory: 'SOLVED', createdAt: CREATED_AT, ...fields });

/**
 * ADR-0085 §1 (clarification of 2026-10-24): a rule by time counts from when the ticket entered its current status (`statusChangedAt`, P18). The tickets
 * stored before P18 had no such instant: the migration gives them the latest status change their events recorded, else their creation.
 */
describe('migration 2026-10-25-001-ticket-status-changed-at', () => {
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
    await db.collection('outbox').deleteMany({});
  });

  const enteredAtOf = async (id: string): Promise<unknown> => (await db.collection<TicketRow>('tickets').findOne({ _id: toBinary(id) }))?.statusChangedAt;

  it('is registered for every organization location', () => {
    expect(MIGRATIONS).toContain(ticketStatusChangedAt);
    expect(ticketStatusChangedAt.target).toBe('organization');
  });

  it('takes the latest event that put the ticket in a status, never a change of another field', async () => {
    await db.collection<TicketRow>('tickets').insertOne(aTicketDoc(TICKET_A));
    await db.collection<OutboxRow>('outbox').insertMany([
      outboxRow(TICKET_A, 'ticketing.ticket-opened', OPENED_AT),
      outboxRow(TICKET_A, 'ticketing.ticket-status-changed', SOLVED_AT),
      outboxRow(TICKET_A, 'ticketing.ticket-priority-changed', PRIORITY_AT),
      outboxRow(TICKET_A, 'automations.rule-created', PRIORITY_AT, 'AutomationRule'), // another aggregate that shares nothing but the instant
    ]);
    await ticketStatusChangedAt.up(db);
    expect(await enteredAtOf(TICKET_A)).toEqual(SOLVED_AT);
  });

  it.each(['ticketing.ticket-reopened', 'ticketing.ticket-restored', 'ticketing.ticket-discarded', 'ticketing.ticket-triaged', 'ticketing.ticket-imported'])('counts %s as entering a status', async (type) => {
    await db.collection<TicketRow>('tickets').insertOne(aTicketDoc(TICKET_A));
    await db.collection<OutboxRow>('outbox').insertMany([outboxRow(TICKET_A, 'ticketing.ticket-opened', OPENED_AT), outboxRow(TICKET_A, type, SOLVED_AT)]);
    await ticketStatusChangedAt.up(db);
    expect(await enteredAtOf(TICKET_A)).toEqual(SOLVED_AT);
  });

  it('falls back to the creation for a ticket whose events say nothing of its status', async () => {
    await db.collection<TicketRow>('tickets').insertMany([aTicketDoc(TICKET_A), aTicketDoc(TICKET_B)]);
    await db.collection<OutboxRow>('outbox').insertOne(outboxRow(TICKET_B, 'ticketing.ticket-priority-changed', PRIORITY_AT));
    await ticketStatusChangedAt.up(db);
    expect(await enteredAtOf(TICKET_A)).toEqual(CREATED_AT);
    expect(await enteredAtOf(TICKET_B)).toEqual(CREATED_AT);
  });

  it('never overwrites an instant already there, and running again changes nothing', async () => {
    await db.collection<TicketRow>('tickets').insertMany([aTicketDoc(TICKET_A, { statusChangedAt: KEPT }), aTicketDoc(TICKET_B)]);
    await db.collection<OutboxRow>('outbox').insertOne(outboxRow(TICKET_A, 'ticketing.ticket-status-changed', SOLVED_AT));
    await ticketStatusChangedAt.up(db);
    await db.collection<OutboxRow>('outbox').insertOne(outboxRow(TICKET_B, 'ticketing.ticket-status-changed', SOLVED_AT)); // a later rerun must not move it
    await ticketStatusChangedAt.up(db);
    expect(await enteredAtOf(TICKET_A)).toEqual(KEPT);
    expect(await enteredAtOf(TICKET_B)).toEqual(CREATED_AT);
  });

  it('fills every ticket that lacks it, in more than one page', async () => {
    await db.collection<TicketRow>('tickets').insertMany([aTicketDoc(TICKET_A), aTicketDoc(TICKET_B), aTicketDoc(TICKET_C)]);
    await ticketStatusChangedAt.up(db, { tenantIds: [] }, 2);
    for (const id of [TICKET_A, TICKET_B, TICKET_C]) expect(await enteredAtOf(id), id).toEqual(CREATED_AT);
  });

  it('runs on a location that never had a ticket', async () => {
    await db.collection('tickets').drop().catch(() => undefined);
    await db.collection('outbox').drop().catch(() => undefined);
    await expect(ticketStatusChangedAt.up(db)).resolves.toBeUndefined();
  });
});

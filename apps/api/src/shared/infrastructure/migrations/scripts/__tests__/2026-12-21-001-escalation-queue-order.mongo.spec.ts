import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { toBinary } from '../../../persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../kernel/domain-context.js';
import { expectOk } from '../../../../../../test/support/result.js';
import { contextOfCurrentTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../../test/support/tenant.js';
import { REPAIR_EVERY_MS, REPAIR_QUEUE_ORDER_TASK } from '../../../../../escalations/application/repair-escalation-queue-order.js';
import { Escalation } from '../../../../../escalations/domain/escalation.js';
import { toDocument } from '../../../../../escalations/infrastructure/persistence/escalation.mapper.js';
import { calendarOf, defaultSlaSettings } from '../../../../../products/domain/product-sla.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { escalationQueueOrder } from '../2026-12-21-001-escalation-queue-order.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = { id: '00000000-0000-7000-8000-0000000000c2', productId: PRODUCT, level: 2 };
const HELPER = '00000000-0000-7000-8000-00000000a001';
const T = (n: number): string => `00000000-0000-7000-8000-0000000000e${n}`;
const NOW = new Date('2026-12-21T08:00:00.000Z');
/** A calendar that is always open (UTC, every day, all day): the working minutes are the elapsed ones. */
const ALWAYS_OPEN = { timeZone: 'UTC', weeklySchedule: Object.fromEntries(['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'].map((day) => [day, [{ start: '00:00', end: '24:00' }]])), holidays: [] };

/** ADR-0161 §10: the stored escalations get the instants of the filters and the copy of the first ticket, once, by batches, without touching anything else. */
describe('migration 2026-12-21-001-escalation-queue-order', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  const clock = new FakeClock(NOW);
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());

  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await Promise.all(['escalations', 'tickets', 'products', 'scheduled_tasks'].map((name) => db.collection(name).deleteMany({})));
  });

  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: HELPER, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] } }));

  /** An escalation as stored BEFORE the change: its document without the new fields. */
  const store = async (ticketId: string, options: { takeMinutes?: number; close?: boolean } = {}): Promise<string> => {
    const escalation = expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId, windowKey: null, target: TECH, reason: 'Login fails', summary: 'Jane cannot log in' }, ctx()));
    const calendar = { businessMinutesBetween: (from: Date, to: Date) => (to.getTime() - from.getTime()) / 60_000, addBusinessMinutes: (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000) };
    if (options.takeMinutes !== undefined) escalation.startLevelSla({ policyId: null, priority: 'NORMAL', targets: { takeMinutes: options.takeMinutes, resolveMinutes: 1080 }, calendar }, ctx());
    if (options.close === true) expectOk(escalation.returnToHelpDesk('Not ours', ctx()));
    const doc: Record<string, unknown> = { ...toDocument(escalation.toSnapshot()) };
    delete doc.levelSlaBreachAt; // as stored before the change
    delete doc.levelSlaAtRiskAt;
    await db.collection('escalations').insertOne({ _id: toBinary(escalation.id), tenantId: toBinary(TEST_TENANT_ID), version: 7, ...doc } as never);
    return escalation.id;
  };
  const read = async (id: string) => (await db.collection('escalations').findOne({ _id: toBinary(id) })) as Record<string, unknown>;
  const aTicket = (id: string, fields: Record<string, unknown>) => db.collection('tickets').insertOne({ _id: toBinary(id), tenantId: toBinary(TEST_TENANT_ID), version: 4, priority: 'HIGH', pii: { subject: 'Invoice' }, ...fields } as never);

  it('is registered for every organization location', () => {
    expect(MIGRATIONS).toContain(escalationQueueOrder);
    expect(escalationQueueOrder.target).toBe('organization');
  });

  it('fills the breach and at-risk instants of an open escalation with the calendar of its product, and leaves a closed one at null', async () => {
    await db.collection('products').insertOne({ _id: toBinary(PRODUCT), sla: { enabled: true, pauseOnHold: false, calendar: ALWAYS_OPEN } } as never);
    const running = await store(T(1), { takeMinutes: 100 });
    const closed = await store(T(2), { takeMinutes: 100, close: true });
    const plain = await store(T(3));
    await escalationQueueOrder.up(db);
    const row = await read(running);
    expect((row.levelSlaBreachAt as Date).toISOString()).toBe('2026-12-21T09:40:00.000Z'); // 100 minutes after the start
    expect((row.levelSlaAtRiskAt as Date).toISOString()).toBe('2026-12-21T09:15:00.000Z'); // a quarter left: the 75th minute
    expect(await read(closed)).toMatchObject({ levelSlaBreachAt: null, levelSlaAtRiskAt: null });
    expect(await read(plain)).toMatchObject({ levelSlaBreachAt: null, levelSlaAtRiskAt: null });
  });

  it('writes the copy of the first ticket (rank, subject, version) and never touches version or any other field', async () => {
    const id = await store(T(1));
    const without = await store(T(2));
    await aTicket(T(1), { priority: 'URGENT', version: 9 });
    await aTicket(T(2), { priority: 'LOW', pii: {} });
    const before = await read(id);
    await escalationQueueOrder.up(db);
    const after = await read(id);
    expect(after.firstTicket).toMatchObject({ version: 9, priorityRank: 0, pii: { subject: 'Invoice' } });
    expect((await read(without)).firstTicket).toMatchObject({ priorityRank: 3, pii: { subject: null } });
    const unrelated = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([field]) => !['levelSlaBreachAt', 'levelSlaAtRiskAt', 'firstTicket'].includes(field)));
    expect(unrelated(after)).toEqual(unrelated(before));
    expect(after.version).toBe(7);
  });

  it('is safe to run twice, never replaces a newer copy with an older one, and survives a ticket that is gone or a product with no calendar', async () => {
    const id = await store(T(1), { takeMinutes: 100 });
    const orphan = await store(T(2));
    await aTicket(T(1), { version: 4 });
    await escalationQueueOrder.up(db);
    await db.collection('escalations').updateOne({ _id: toBinary(id) }, { $set: { 'firstTicket.version': 12, 'firstTicket.pii.subject': 'Newer' } });
    await escalationQueueOrder.up(db);
    expect((await read(id)).firstTicket).toMatchObject({ version: 12, pii: { subject: 'Newer' } });
    expect(await read(id)).toMatchObject({ levelSlaAtRiskAt: null }); // the product has no calendar: no at-risk instant
    expect((await read(orphan)).firstTicket).toBeUndefined();
  });

  it('does not fail on a row with clocks it cannot read, and goes through more rows than one batch', async () => {
    const broken = await store(T(1), { takeMinutes: 100 });
    await db.collection('escalations').updateOne({ _id: toBinary(broken) }, { $set: { 'legs.0.sla': { nonsense: true } } });
    for (let n = 0; n < 205; n += 1) await store(T(3));
    await escalationQueueOrder.up(db);
    expect(await read(broken)).toMatchObject({ levelSlaBreachAt: null, levelSlaAtRiskAt: null });
    expect(await db.collection('escalations').countDocuments({ levelSlaBreachAt: { $exists: false } })).toBe(0);
  });

  it('copies only a ticket of the organization of the escalation', async () => {
    const id = await store(T(1));
    await aTicket(T(1), { tenantId: toBinary(OTHER_TENANT_ID) });
    await escalationQueueOrder.up(db);
    expect((await read(id)).firstTicket).toBeUndefined();
  });

  it('fails, writing nothing of the batch, when the store does not answer for the product of an escalation', async () => {
    const id = await store(T(1), { takeMinutes: 100 });
    const silent = { collection: (name: string) => (name === 'products' ? { findOne: () => Promise.reject(new Error('connection lost')) } : db.collection(name)) } as unknown as MigrationDb;
    await expect(escalationQueueOrder.up(silent)).rejects.toThrow('connection lost');
    expect(await read(id)).not.toHaveProperty('levelSlaBreachAt');
  });

  describe('against what the application stores (a real working calendar)', () => {
    const settings = expectOk(defaultSlaSettings('America/Santiago', true));
    const calendar = calendarOf(settings);
    const keep = (escalation: Escalation): Escalation => {
      escalation.keepLevelSla(calendar, ctx());
      return escalation;
    };
    const fresh = (measureTake = true): Escalation => {
      const escalation = expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId: T(1), windowKey: null, target: TECH, reason: 'Login fails', summary: 'Jane cannot log in' }, ctx()));
      escalation.startLevelSla({ policyId: null, priority: 'HIGH', targets: { takeMinutes: 120, resolveMinutes: 540 }, calendar, measureTake }, ctx());
      return escalation;
    };
    const taken = (): Escalation => {
      const escalation = fresh();
      clock.advance({ minutes: 30 });
      expectOk(escalation.take(ctx()));
      return keep(escalation);
    };

    it.each<[string, () => Escalation]>([
      ['nobody took it', () => fresh()],
      ['its team does not measure the take', () => fresh(false)],
      ['somebody took it', taken],
      ['it waits for information', () => {
        const escalation = taken();
        expectOk(escalation.requestInformation('Which card?', ctx()));
        return keep(escalation);
      }],
      ['it breached, and then waits for information', () => {
        const escalation = taken();
        clock.advance({ minutes: 60 * 24 * 4 });
        keep(escalation);
        expectOk(escalation.requestInformation('Which card?', ctx()));
        return keep(escalation);
      }],
      ['it breached with nobody on it', () => {
        const escalation = fresh();
        clock.advance({ minutes: 60 * 24 * 4 });
        return keep(escalation);
      }],
      ['it is resolved', () => {
        const escalation = taken();
        expectOk(escalation.resolve('Fixed', ctx()));
        return keep(escalation);
      }],
      ['the SLA of its product is off', () => {
        const escalation = fresh();
        escalation.followLevelSlaSwitch(false);
        return escalation;
      }],
      ['its team stopped measuring the take', () => {
        const escalation = fresh();
        escalation.followTakeSwitch(false);
        return keep(escalation);
      }],
      ['it went to another team', () => {
        const escalation = fresh();
        clock.advance({ minutes: 10 });
        expectOk(escalation.redirect({ id: '00000000-0000-7000-8000-0000000000c4', productId: PRODUCT, level: 3 }, 'It is code', ctx()));
        escalation.startLevelSla({ policyId: null, priority: 'HIGH', targets: { takeMinutes: 60, resolveMinutes: 480 }, calendar }, ctx());
        return keep(escalation);
      }],
    ])('writes the very instants a save writes when %s', async (_, build) => {
      await db.collection('products').insertOne({ _id: toBinary(PRODUCT), sla: settings } as never);
      const escalation = build();
      const { levelSlaBreachAt, levelSlaAtRiskAt, ...older } = toDocument(escalation.toSnapshot());
      await db.collection('escalations').insertOne({ ...older, tenantId: toBinary(TEST_TENANT_ID), version: 5 } as never);
      await escalationQueueOrder.up(db);
      const row = await read(escalation.id);
      expect({ breach: row.levelSlaBreachAt, atRisk: row.levelSlaAtRiskAt }).toEqual({ breach: levelSlaBreachAt, atRisk: levelSlaAtRiskAt });
    });
  });

  it('schedules one repair per organization of the location, hourly for a day, for what an older replica writes meanwhile', async () => {
    const tenants = [toBinary(TEST_TENANT_ID), toBinary(OTHER_TENANT_ID)];
    const before = Date.now();
    await escalationQueueOrder.up(db, { tenantIds: tenants });
    await escalationQueueOrder.up(db, { tenantIds: tenants }); // a rerun adds none
    const tasks = await db.collection('scheduled_tasks').find({}).toArray();
    expect(tasks).toHaveLength(2);
    for (const task of tasks) {
      expect(task).toMatchObject({ type: REPAIR_QUEUE_ORDER_TASK, dedupeKey: REPAIR_QUEUE_ORDER_TASK, status: 'PENDING', attempts: 0, claimedBy: null, leaseUntil: null, lastError: null, finishedAt: null });
      const runAt = (task['runAt'] as Date).getTime();
      expect(runAt).toBeGreaterThanOrEqual(before + REPAIR_EVERY_MS);
      expect(new Date(String((task['payload'] as { until: string }).until)).getTime() - runAt).toBe(23 * REPAIR_EVERY_MS);
    }
  });

  it('schedules nothing on a location without organizations', async () => {
    await escalationQueueOrder.up(db);
    expect(await db.collection('scheduled_tasks').countDocuments({})).toBe(0);
  });
});

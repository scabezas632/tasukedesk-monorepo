import { randomUUID } from 'node:crypto';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { ProductAdministrationNotAllowedError } from '../../../../shared/kernel/product-access.errors.js';
import { BusinessCalendar } from '../../../../shared/kernel/business-calendar.js';
import { Some } from '../../../../shared/kernel/result.js';
import { computeTimeInStatusMetrics } from '../../../application/time-in-status-metrics.js';
import { GetTimeInStatusMetrics, MAX_TIME_IN_STATUS_FACTS } from '../../../application/get-time-in-status-metrics.js';
import { SatisfactionReportPolicy } from '../../../application/satisfaction-report.policy.js';
import { TimeInStatusPeriodTooLargeError } from '../../../application/time-in-status.errors.js';
import { measuredBetweenFilter, MongoTicketStatusFactStore } from '../mongo-ticket-status-fact.store.js';
import { TICKET_STATUS_FACTS_COLLECTION, TicketStatusFactSchema } from '../ticket-status-fact.schema.js';
import type { TicketStatusFactDoc } from '../ticket-status-fact.schema.js';

/**
 * ADR-0114 Open Question 6: the real cost of the report at its cap, on a Mongo replica set with the real index. The worst case a period can hold: every ticket of the
 * product overlaps the period and has six measured intervals of one hour to five days, so the calendar walks days, weekends and a daylight saving change.
 * Measured on the first run (20 000 facts, 120 000 intervals): the read took 0.6 s and the computation 16.5 s, so the cap was lowered to 4 000. The figures are printed (`console.info`, `[time-in-status benchmark]`) so the run that fixes `MAX_TIME_IN_STATUS_FACTS` leaves them in its output; the assertion is
 * a loose regression bound, not a performance contract: the cap itself is held by the index plan (`totalDocsExamined`) and by the refusal above it, which do
 * not depend on the machine.
 */
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const ADMIN = '00000000-0000-7000-8000-00000000ad02';
const STATUSES = Array.from({ length: 12 }, (_, index) => `00000000-0000-7000-8000-0000000000c${(index + 1).toString(16)}`);
const PERIOD_START = new Date('2026-01-01T00:00:00.000Z');
const PERIOD_END = new Date('2026-12-31T00:00:00.000Z');
const NOW = new Date('2027-01-05T00:00:00.000Z');
const HOUR_MS = 3_600_000;
const BATCH = 2_000;
/**
 * Wide enough for a loaded machine: the full suite measured 8.3 s at the cap where a run alone takes about 3 s, so 6 s failed under load while the code was fine.
 * At 20 s it still fails when the cap is lifted back towards the 20 000 facts of the first run (16.5 s of computation alone, on an idle machine).
 */
const REGRESSION_BOUND_MS = 20_000;

const doc = (index: number): TicketStatusFactDoc => {
  const lengths = [1, 30, 6, 120, 18, 72].map((hours, step) => ((hours + index + step * 7) % 120 || 1) * HOUR_MS);
  let cursor = PERIOD_START.getTime() + ((index * 37) % 300) * 24 * HOUR_MS + (index % 24) * HOUR_MS;
  const marks = lengths.map((length, step) => {
    const mark = {
      version: step + 1,
      at: new Date(cursor),
      kind: 'STATUS' as const,
      productId: toBinary(PRODUCT),
      statusId: toBinary(STATUSES[(index + step) % STATUSES.length]!),
      statusCategory: (['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'OPEN', 'SOLVED'] as const)[step]!,
      final: false,
    };
    cursor += length;
    return mark;
  });
  return { _id: toBinary(randomUUID()), tenantId: toBinary(TEST_TENANT_ID), productId: toBinary(PRODUCT), excluded: false, origin: null, marks, measuredFrom: marks[0]!.at, measuredUntil: null };
};

describe('the report at the cap of MAX_TIME_IN_STATUS_FACTS (benchmark, ADR-0114 Open Question 6)', () => {
  let db: TestDatabase;
  let model: Model<TicketStatusFactDoc>;
  let report: GetTimeInStatusMetrics;
  let store: MongoTicketStatusFactStore;
  let calendar: BusinessCalendar;
  let inserted = 0;
  const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] } as const;
  const run = () => report.execute({ actor: admin, productId: PRODUCT, from: PERIOD_START, to: PERIOD_END });

  const fill = async (total: number) => {
    while (inserted < total) {
      const size = Math.min(BATCH, total - inserted);
      await model.collection.insertMany(Array.from({ length: size }, (_, offset) => doc(inserted + offset)) as never[], { ordered: false });
      inserted += size;
    }
  };

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<TicketStatusFactDoc>('TicketStatusFact', TicketStatusFactSchema);
    await model.init();
    calendar = BusinessCalendar.defaultIn('America/Santiago').unwrap();
    store = new MongoTicketStatusFactStore(scoped(model));
    report = new GetTimeInStatusMetrics(
      store,
      { timeInStatusMinimumRoleOf: () => Promise.resolve(Some('PRODUCT_ADMIN' as const)) },
      { calendarOf: () => Promise.resolve(Some(calendar)) },
      new SatisfactionReportPolicy(),
      new FakeClock(NOW),
    );
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it('answers a period that holds exactly the cap, from the index and within the regression bound', async () => {
    await fill(MAX_TIME_IN_STATUS_FACTS);

    const plan = await db.connection.collection(TICKET_STATUS_FACTS_COLLECTION).find(measuredBetweenFilter(PRODUCT, PERIOD_START, PERIOD_END) as never).limit(MAX_TIME_IN_STATUS_FACTS + 1).explain('executionStats');
    const stats = plan['executionStats'] as { totalDocsExamined: number; nReturned: number; executionTimeMillis: number };

    const started = performance.now();
    const view = expectOk(await run());
    const elapsedMs = performance.now() - started;

    // The same read in two stages, to tell the driver from the arithmetic.
    const readStarted = performance.now();
    const facts: { marks: readonly unknown[] }[] = [];
    for await (const fact of store.streamMeasuredBetween(PRODUCT, PERIOD_START, PERIOD_END, MAX_TIME_IN_STATUS_FACTS + 1)) facts.push(fact);
    const readMs = performance.now() - readStarted;
    const computeStarted = performance.now();
    computeTimeInStatusMetrics(facts as never, PRODUCT, PERIOD_START, PERIOD_END, NOW, calendar);
    const computeMs = performance.now() - computeStarted;

    const intervals = MAX_TIME_IN_STATUS_FACTS * 6;
    console.info(
      `[time-in-status benchmark] facts=${MAX_TIME_IN_STATUS_FACTS} intervals=${intervals} report=${elapsedMs.toFixed(0)}ms (read=${readMs.toFixed(0)}ms compute=${computeMs.toFixed(0)}ms) docsExamined=${stats.totalDocsExamined} nReturned=${stats.nReturned} findMillis=${stats.executionTimeMillis}`,
    );

    expect(view.categories.length).toBeGreaterThan(0);
    expect(view.categories.reduce((sum, category) => sum + category.ticketCount, 0)).toBeGreaterThanOrEqual(MAX_TIME_IN_STATUS_FACTS);
    expect(stats.totalDocsExamined).toBeLessThanOrEqual(MAX_TIME_IN_STATUS_FACTS + 1);
    expect(elapsedMs).toBeLessThan(REGRESSION_BOUND_MS);
  }, 120_000);

  it('refuses one document above the cap on from, without computing', async () => {
    await fill(MAX_TIME_IN_STATUS_FACTS + 1);

    const started = performance.now();
    const error = expectErr(await run(), TimeInStatusPeriodTooLargeError);
    const elapsedMs = performance.now() - started;
    console.info(`[time-in-status benchmark] refusal above the cap=${elapsedMs.toFixed(0)}ms`);

    expect(error.problemField).toEqual({ field: 'from' });
    expect(elapsedMs).toBeLessThan(REGRESSION_BOUND_MS);
  }, 120_000);

  it('keeps refusing an outsider before reading a single document', async () => {
    const outsider = { ...admin, memberships: [] };
    expectErr(await report.execute({ actor: outsider, productId: PRODUCT, from: PERIOD_START, to: PERIOD_END }), ProductAdministrationNotAllowedError);
  });
});

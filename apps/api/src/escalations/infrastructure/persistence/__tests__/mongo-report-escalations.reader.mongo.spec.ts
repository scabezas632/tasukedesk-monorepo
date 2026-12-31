import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { EscalationSchema } from '../escalation.schema.js';
import type { EscalationDoc } from '../escalation.schema.js';
import { closedBetweenFilter, MongoReportEscalationsReader, openedBetweenFilter } from '../mongo-report-escalations.reader.js';

const id = (n: number): string => `00000000-0000-7000-8000-0000000fb${n.toString(16).padStart(3, '0')}`;
const PRODUCT = id(900);
const TEAM = id(901);
const FROM = new Date('2026-12-01T03:00:00.000Z');
const TO = new Date('2026-12-31T03:00:00.000Z');
const hours = (instant: Date, n: number): Date => new Date(instant.getTime() + n * 3_600_000);

/** ADR-0192 §5: what the escalations answer to the report dashboards, ids and instants only. */
describe('MongoReportEscalationsReader', () => {
  let db: TestDatabase;
  let reader: MongoReportEscalationsReader;
  const insert = (n: number, fields: { state?: string; openedAt?: Date; closedAt?: Date; productId?: string; tenantId?: string } = {}) =>
    db.connection.collection('escalations').insertOne({
      _id: toBinary(id(n)),
      tenantId: toBinary(fields.tenantId ?? TEST_TENANT_ID),
      productId: toBinary(fields.productId ?? PRODUCT),
      ticketIds: [toBinary(id(500 + n))],
      teamId: toBinary(TEAM),
      state: fields.state ?? 'PENDING',
      openedAt: fields.openedAt ?? FROM,
      closure: fields.closedAt === undefined ? null : { kind: 'whatever', at: fields.closedAt, pii: { text: 'secret outcome' } },
      pii: { reason: 'secret reason', summary: 'secret summary' },
    } as never);
  const read = (query: 'openedBetween' | 'closedBetween', product = PRODUCT, limit = 10) => inTenant(TEST_TENANT_ID, () => reader[query](product, FROM, TO, limit));

  beforeAll(async () => {
    db = await openTestDatabase();
    const model = db.connection.model<EscalationDoc>('Escalation', EscalationSchema);
    await model.init();
    reader = new MongoReportEscalationsReader(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.connection.collection('escalations').deleteMany({});
  });

  it('answers the ones opened in [from, to), open or closed, and nothing a person wrote', async () => {
    await insert(1);
    await insert(2, { state: 'RETURNED', openedAt: hours(FROM, 1), closedAt: hours(FROM, 5) });
    await insert(3, { openedAt: TO });
    await insert(4, { openedAt: hours(FROM, -1) });

    expect((await read('openedBetween')).toSorted((a, b) => (a.escalationId < b.escalationId ? -1 : 1))).toEqual([
      { escalationId: id(1), ticketIds: [id(501)], teamId: TEAM, openedAt: FROM, closure: null },
      { escalationId: id(2), ticketIds: [id(502)], teamId: TEAM, openedAt: hours(FROM, 1), closure: { at: hours(FROM, 5), kind: 'RETURNED' } },
    ]);
  });

  it('answers the ones closed in [from, to), resolved or returned, whenever they were opened', async () => {
    await insert(1, { state: 'RESOLVED', openedAt: hours(FROM, -90), closedAt: FROM });
    await insert(2, { state: 'RETURNED', closedAt: hours(TO, -1) });
    await insert(3, { state: 'RESOLVED', closedAt: TO });
    await insert(4);

    expect((await read('closedBetween')).map(({ escalationId, closure }) => [escalationId, closure?.kind]).sort()).toEqual([[id(1), 'RESOLVED'], [id(2), 'RETURNED']]);
  });

  it('stops at the limit, and answers none of another product, another tenant or a text that is not an id', async () => {
    await insert(1);
    await insert(2);
    await insert(3, { productId: id(902) });
    await insert(4, { tenantId: OTHER_TENANT_ID });

    expect(await read('openedBetween')).toHaveLength(2);
    expect(await read('openedBetween', PRODUCT, 1)).toHaveLength(1);
    expect(await read('openedBetween', 'not-an-id')).toEqual([]);
  });

  it('answers from an index of its own period, never a scan of the product', async () => {
    for (const [filter, bound] of [[openedBetweenFilter(PRODUCT, FROM, TO), 'openedAt_1'], [closedBetweenFilter(PRODUCT, FROM, TO), 'closure.at_-1']] as const) {
      const plan = JSON.stringify((await db.connection.collection('escalations').find({ tenantId: toBinary(TEST_TENANT_ID), ...filter } as never).explain('queryPlanner')).queryPlanner?.winningPlan);
      expect(plan).not.toContain('COLLSCAN');
      expect(plan).toContain(bound);
    }
  });
});

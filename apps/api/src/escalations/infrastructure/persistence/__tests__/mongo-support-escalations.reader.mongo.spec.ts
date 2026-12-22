import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { EscalationSchema } from '../escalation.schema.js';
import type { EscalationDoc } from '../escalation.schema.js';
import { escalationsOfTicketsFilter, MongoSupportEscalationsReader, resolvedBetweenFilter } from '../mongo-support-escalations.reader.js';

const PRODUCT = '00000000-0000-7000-8000-00000000f101';
const OTHER_PRODUCT = '00000000-0000-7000-8000-00000000f102';
const ticket = (n: number): string => `00000000-0000-7000-8000-0000000fa${n.toString(16).padStart(3, '0')}`;
const FROM = new Date('2026-12-21T03:00:00.000Z');
const TO = new Date('2026-12-22T03:00:00.000Z');
const hoursFrom = (instant: Date, hours: number): Date => new Date(instant.getTime() + hours * 3_600_000);
let next = 0;
const id = () => toBinary(`00000000-0000-7000-8000-${(++next).toString(16).padStart(12, '0')}`);

/** ADR-0164: what the escalations answer to the support indicators, instants and ids only. */
describe('MongoSupportEscalationsReader', () => {
  let db: TestDatabase;
  let reader: MongoSupportEscalationsReader;
  const insert = (fields: { state?: string; openedAt?: Date; closedAt?: Date | null; tickets?: string[]; productId?: string; tenantId?: string }) =>
    db.connection.collection('escalations').insertOne({
      _id: id(),
      tenantId: toBinary(fields.tenantId ?? TEST_TENANT_ID),
      productId: toBinary(fields.productId ?? PRODUCT),
      ticketIds: (fields.tickets ?? [ticket(1)]).map(toBinary),
      state: fields.state ?? 'RESOLVED',
      openedAt: fields.openedAt ?? FROM,
      closure: fields.closedAt === null ? null : { kind: fields.state ?? 'RESOLVED', at: fields.closedAt ?? hoursFrom(FROM, 2), pii: { text: 'secret outcome' } },
    } as never);
  const resolved = (product = PRODUCT) => inTenant(TEST_TENANT_ID, () => reader.resolvedBetween(product, FROM, TO));
  const escalated = async (resolvedAt: Date, ...tickets: string[]) =>
    [...(await inTenant(TEST_TENANT_ID, () => reader.escalatedBefore(tickets.map((ticketId) => ({ ticketId, resolvedAt })))))].sort();

  beforeAll(async () => {
    db = await openTestDatabase();
    const model = db.connection.model<EscalationDoc>('Escalation', EscalationSchema);
    await model.init();
    reader = new MongoSupportEscalationsReader(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.connection.collection('escalations').deleteMany({});
  });

  it('answers when each escalation resolved in [from, to) was opened and resolved, and nothing else of it', async () => {
    await insert({ openedAt: hoursFrom(FROM, -30), closedAt: FROM });
    await insert({ closedAt: hoursFrom(FROM, -1) });
    await insert({ closedAt: TO });
    expect(await resolved()).toEqual([{ openedAt: hoursFrom(FROM, -30), resolvedAt: FROM }]);
  });

  it('leaves out returned and open escalations, other products and other tenants', async () => {
    await insert({ state: 'RETURNED' });
    await insert({ state: 'IN_PROGRESS', closedAt: null });
    await insert({ productId: OTHER_PRODUCT });
    await insert({ tenantId: OTHER_TENANT_ID });
    expect(await resolved()).toEqual([]);
    expect(await resolved('not-an-id')).toEqual([]);
  });

  describe('the tickets escalated before they were resolved', () => {
    const RESOLVED_AT = hoursFrom(FROM, 10);

    it('takes the ticket that opened an escalation, whatever became of it, and not one opened later', async () => {
      await insert({ tickets: [ticket(1)], openedAt: hoursFrom(FROM, 1), state: 'RETURNED', closedAt: hoursFrom(FROM, 2) });
      await insert({ tickets: [ticket(2)], openedAt: hoursFrom(FROM, 1), state: 'IN_PROGRESS', closedAt: null });
      await insert({ tickets: [ticket(3)], openedAt: hoursFrom(FROM, 11), closedAt: hoursFrom(FROM, 12) });
      expect(await escalated(RESOLVED_AT, ticket(1), ticket(2), ticket(3), ticket(4))).toEqual([ticket(1), ticket(2)]);
    });

    it('takes a ticket linked to the escalation of another one only when that escalation had closed: a ticket is not solved with one open', async () => {
      await insert({ tickets: [ticket(1), ticket(2)], openedAt: hoursFrom(FROM, 1), closedAt: RESOLVED_AT });
      await insert({ tickets: [ticket(1), ticket(3)], openedAt: hoursFrom(FROM, 1), closedAt: hoursFrom(FROM, 11) }); // linked after a reopening
      await insert({ tickets: [ticket(1), ticket(4)], openedAt: hoursFrom(FROM, 1), state: 'PENDING', closedAt: null });
      expect(await escalated(RESOLVED_AT, ticket(2), ticket(3), ticket(4))).toEqual([ticket(2)]);
    });

    it('answers none for other tenants, ids that are not one and nothing asked', async () => {
      await insert({ tickets: [ticket(1)], tenantId: OTHER_TENANT_ID });
      expect(await escalated(RESOLVED_AT, ticket(1), 'not-an-id')).toEqual([]);
      expect(await escalated(RESOLVED_AT)).toEqual([]);
    });
  });

  it('answers from an index, never a collection scan', async () => {
    for (const filter of [resolvedBetweenFilter(PRODUCT, FROM, TO), escalationsOfTicketsFilter([ticket(1)])]) {
      const plan = JSON.stringify(await db.connection.collection('escalations').find({ tenantId: toBinary(TEST_TENANT_ID), ...filter } as never).explain('queryPlanner'));
      expect(plan).not.toContain('COLLSCAN');
      expect(plan).toContain('IXSCAN');
    }
  });
});

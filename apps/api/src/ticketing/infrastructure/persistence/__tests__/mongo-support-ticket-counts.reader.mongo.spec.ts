import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { importedOpenAtFilter, MongoSupportTicketCountsReader } from '../mongo-support-ticket-counts.reader.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';

const PRODUCT = '00000000-0000-7000-8000-00000000f001';
const OTHER_PRODUCT = '00000000-0000-7000-8000-00000000f002';
const FROM = new Date('2026-12-21T03:00:00.000Z');
const TO = new Date('2026-12-22T03:00:00.000Z');
const WEEK_BEFORE = new Date('2026-12-15T03:00:00.000Z');
const hoursFrom = (instant: Date, hours: number): Date => new Date(instant.getTime() + hours * 3_600_000);
let next = 0;
let numbers = 0;
const id = () => toBinary(`00000000-0000-7000-8000-${(++next).toString(16).padStart(12, '0')}`);

/** ADR-0164: what the tickets answer to the support indicators, imported tickets included. */
describe('MongoSupportTicketCountsReader', () => {
  let db: TestDatabase;
  let reader: MongoSupportTicketCountsReader;
  const insert = (fields: Record<string, unknown>, tenantId: string = TEST_TENANT_ID) =>
    db.connection.collection('tickets').insertOne({
      _id: id(),
      tenantId: toBinary(tenantId),
      number: ++numbers,
      productId: toBinary(PRODUCT),
      state: 'PRODUCT',
      statusCategory: 'OPEN',
      createdAt: hoursFrom(FROM, 1),
      statusChangedAt: hoursFrom(FROM, 1),
      retentionStartsAt: null,
      ...fields,
    } as never);
  const imported = (fields: Record<string, unknown>, tenantId?: string) => insert({ importedFrom: 'ZENDESK', ...fields }, tenantId);
  const created = (product = PRODUCT) => inTenant(TEST_TENANT_ID, () => reader.createdBetween(product, FROM, TO));
  const open = (product = PRODUCT) => inTenant(TEST_TENANT_ID, () => reader.importedOpenAt(product, TO, WEEK_BEFORE));

  beforeAll(async () => {
    db = await openTestDatabase();
    const model = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    await model.init();
    reader = new MongoSupportTicketCountsReader(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.connection.collection('tickets').deleteMany({});
  });

  describe('created', () => {
    it('counts the tickets of the product created in [from, to), imported ones included', async () => {
      await insert({ createdAt: FROM });
      await imported({ createdAt: hoursFrom(TO, -1) });
      await insert({ createdAt: hoursFrom(FROM, -1) });
      await insert({ createdAt: TO });
      expect(await created()).toBe(2);
    });

    it('leaves out discarded tickets, other products and other tenants', async () => {
      await insert({});
      await insert({ state: 'DISCARDED', statusCategory: null });
      await insert({ productId: toBinary(OTHER_PRODUCT) });
      await insert({}, OTHER_TENANT_ID);
      expect(await created()).toBe(1);
      expect(await created('not-an-id')).toBe(0);
    });
  });

  describe('imported tickets open at an instant', () => {
    it.each(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'])('counts one in %s', async (statusCategory) => {
      await imported({ statusCategory });
      expect(await open()).toEqual({ openCount: 1, olderCount: 0 });
    });

    it('counts apart the ones created before the older limit', async () => {
      await imported({ createdAt: hoursFrom(WEEK_BEFORE, -1) });
      await imported({ createdAt: WEEK_BEFORE });
      expect(await open()).toEqual({ openCount: 2, olderCount: 1 });
    });

    it('counts one resolved after the instant, also when it was closed later', async () => {
      await imported({ statusCategory: 'SOLVED', retentionStartsAt: TO, statusChangedAt: TO });
      await imported({ statusCategory: 'CLOSED', retentionStartsAt: hoursFrom(TO, 1), statusChangedAt: hoursFrom(TO, 90) });
      await imported({ state: 'DISCARDED', statusCategory: null, retentionStartsAt: hoursFrom(TO, 2), statusChangedAt: hoursFrom(TO, 2) });
      expect(await open()).toEqual({ openCount: 3, olderCount: 0 });
    });

    it('leaves out one resolved before the instant, also when it was closed after it', async () => {
      await imported({ statusCategory: 'SOLVED', retentionStartsAt: hoursFrom(TO, -1), statusChangedAt: hoursFrom(TO, -1) });
      await imported({ statusCategory: 'CLOSED', retentionStartsAt: hoursFrom(TO, -1), statusChangedAt: hoursFrom(TO, 90) });
      expect(await open()).toEqual({ openCount: 0, olderCount: 0 });
    });

    it('leaves out one that came resolved: its retention starts at the import, its status date is the one of the source', async () => {
      await imported({ statusCategory: 'CLOSED', retentionStartsAt: hoursFrom(TO, 24), statusChangedAt: hoursFrom(FROM, 2) });
      expect(await open()).toEqual({ openCount: 0, olderCount: 0 });
    });

    it('leaves out tickets that were not imported, created at or after the instant, of other products and of other tenants', async () => {
      await insert({});
      await imported({ createdAt: TO });
      await imported({ productId: toBinary(OTHER_PRODUCT) });
      await imported({}, OTHER_TENANT_ID);
      expect(await open()).toEqual({ openCount: 0, olderCount: 0 });
      expect(await open('not-an-id')).toEqual({ openCount: 0, olderCount: 0 });
    });
  });

  it('answers from an index, never a collection scan', async () => {
    const filter = { tenantId: toBinary(TEST_TENANT_ID), ...importedOpenAtFilter(PRODUCT, TO) };
    const plan = JSON.stringify(await db.connection.collection('tickets').find(filter as never).explain('queryPlanner'));
    expect(plan).not.toContain('COLLSCAN');
    expect(plan).toContain('IXSCAN');
  });
});

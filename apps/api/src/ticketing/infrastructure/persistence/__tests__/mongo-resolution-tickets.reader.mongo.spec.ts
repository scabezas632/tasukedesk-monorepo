import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MongoResolutionTicketsReader } from '../mongo-resolution-tickets.reader.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';

const id = (n: number): string => `00000000-0000-7000-8000-00000000d${n.toString(16).padStart(3, '0')}`;
const TAG = id(100);
const COMPANY_TAG = id(101);
const TOPIC = id(200);
const AT = new Date('2026-12-21T12:00:00.000Z');
let numbers = 0;

/** ADR-0165: what the tickets answer to the resolution indicators. */
describe('MongoResolutionTicketsReader', () => {
  let db: TestDatabase;
  let reader: MongoResolutionTicketsReader;
  const insert = (n: number, fields: Record<string, unknown>, tenantId: string = TEST_TENANT_ID) =>
    db.connection.collection('tickets').insertOne({ _id: toBinary(id(n)), tenantId: toBinary(tenantId), number: ++numbers, state: 'PRODUCT', ...fields } as never);
  const read = (ids: string[]) => inTenant(TEST_TENANT_ID, () => reader.ticketsOf(ids));

  beforeAll(async () => {
    db = await openTestDatabase();
    const model = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    await model.init();
    reader = new MongoResolutionTicketsReader(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.connection.collection('tickets').deleteMany({});
  });

  it('answers the tags of the ticket itself, its topic and its resolution clock, and nothing else', async () => {
    await insert(1, {
      subject: 'Secret',
      tagIds: [toBinary(TAG)],
      companyTagIds: [toBinary(COMPANY_TAG)],
      topicId: toBinary(TOPIC),
      sla: { suspended: false, firstResponse: { breachedAt: AT, metAt: null }, resolution: { breachedAt: null, metAt: AT } },
    });
    expect([...(await read([id(1)]))]).toEqual([[id(1), { discarded: false, tagIds: [TAG], topicId: TOPIC, resolutionClock: { breachedAt: null, metAt: AT, suspended: false } }]]);
  });

  it('reads a ticket without tags, topic or clocks, a suspended SLA and a discarded ticket', async () => {
    await insert(1, {});
    await insert(2, { state: 'DISCARDED', topicId: null, sla: null });
    await insert(3, { sla: { suspended: true, resolution: { breachedAt: AT, metAt: null } } });
    const tickets = await read([id(1), id(2), id(3)]);
    expect(tickets.get(id(1))).toEqual({ discarded: false, tagIds: [], topicId: null, resolutionClock: null });
    expect(tickets.get(id(2))).toEqual({ discarded: true, tagIds: [], topicId: null, resolutionClock: null });
    expect(tickets.get(id(3))?.resolutionClock).toEqual({ breachedAt: AT, metAt: null, suspended: true });
  });

  it('leaves out tickets of another tenant, unknown ones and texts that are not ids', async () => {
    await insert(1, {}, OTHER_TENANT_ID);
    expect(await read([id(1), id(2), 'not-an-id'])).toEqual(new Map());
    expect(await read([])).toEqual(new Map());
  });
});

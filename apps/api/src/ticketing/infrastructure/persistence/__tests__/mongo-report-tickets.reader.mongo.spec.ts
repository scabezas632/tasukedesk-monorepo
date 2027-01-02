import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MongoReportTicketsReader, reportCreatedBetweenFilter } from '../mongo-report-tickets.reader.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';

const id = (n: number): string => `00000000-0000-7000-8000-00000000e${n.toString(16).padStart(3, '0')}`;
const PRODUCT = id(900);
const [STATUS, TOPIC, AGENT, COMPANY, TAG, GROUP, ALIAS] = [id(901), id(902), id(903), id(904), id(905), id(906), id(907)];
const [SELECT, MULTI, CHECK, TEXT, NUMBER, OLD] = [id(910), id(911), id(912), id(913), id(914), id(915)];
const FROM = new Date('2026-12-01T03:00:00.000Z');
const TO = new Date('2026-12-31T03:00:00.000Z');
const hours = (instant: Date, n: number): Date => new Date(instant.getTime() + n * 3_600_000);
let numbers = 0;

/** ADR-0192 §5: what the tickets answer to the report dashboards. */
describe('MongoReportTicketsReader', () => {
  let db: TestDatabase;
  let reader: MongoReportTicketsReader;
  const insert = (n: number, fields: Record<string, unknown> = {}, tenantId: string = TEST_TENANT_ID) =>
    db.connection.collection('tickets').insertOne({
      _id: toBinary(id(n)),
      tenantId: toBinary(tenantId),
      number: `T-${String(++numbers)}`,
      productId: toBinary(PRODUCT),
      state: 'PRODUCT',
      statusCategory: 'OPEN',
      priority: 'NORMAL',
      source: 'WEB',
      createdAt: FROM,
      contact: { companyId: null, pii: { displayName: 'Secret Person', email: 'secret@example.test' } },
      ...fields,
    } as never);
  const inTest = <T>(work: () => Promise<T>): Promise<T> => inTenant(TEST_TENANT_ID, work);
  const created = (product = PRODUCT, limit = 10) => inTest(() => reader.createdBetween(product, FROM, TO, limit));
  const idsOf = (rows: readonly { ticketId: string }[]): string[] => rows.map(({ ticketId }) => ticketId).sort();

  beforeAll(async () => {
    db = await openTestDatabase();
    const model = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    await model.init();
    reader = new MongoReportTicketsReader(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.connection.collection('tickets').deleteMany({});
  });

  it('answers what a ticket is now, by id, and no text a person wrote', async () => {
    await insert(1, {
      statusId: toBinary(STATUS),
      priority: 'HIGH',
      topicId: toBinary(TOPIC),
      assigneeId: toBinary(AGENT),
      contact: { companyId: toBinary(COMPANY), pii: { displayName: 'Secret Person', email: 'secret@example.test' } },
      tagIds: [toBinary(TAG)],
      groupId: toBinary(GROUP),
      aliasId: toBinary(ALIAS),
      aliasLabel: 'Secret label',
      firstResponseAt: hours(FROM, 1),
      sla: { suspended: false, firstResponse: { breachedAt: null, metAt: hours(FROM, 1), dueAt: null }, resolution: { breachedAt: null, metAt: null, dueAt: hours(FROM, 8) } },
      pii: { subject: 'Secret subject', excerpt: 'Secret excerpt' },
    });

    const [ticket] = await created();

    expect(ticket).toEqual({
      ticketId: id(1),
      createdAt: FROM,
      discarded: false,
      imported: false,
      statusId: STATUS,
      statusCategory: 'OPEN',
      priority: 'HIGH',
      topicId: TOPIC,
      assigneeId: AGENT,
      companyId: COMPANY,
      source: 'WEB',
      tagIds: [TAG],
      groupId: GROUP,
      aliasId: ALIAS,
      options: new Map(),
      firstResponseAt: hours(FROM, 1),
      firstResponseClock: { breachedAt: null, metAt: hours(FROM, 1), dueAt: null },
      resolutionClock: { breachedAt: null, metAt: null, dueAt: hours(FROM, 8) },
    });
    expect(JSON.stringify([ticket, [...(ticket?.options ?? [])]])).not.toContain('Secret');
  });

  it('answers the options of a list or a checkbox with their names, and never a text, a number or a value whose type is unknown', async () => {
    const field = (fieldId: string, type: string | undefined, value: unknown, label?: unknown) => ({ fieldId: toBinary(fieldId), key: 'key', ...(type === undefined ? {} : { type }), value, ...(label === undefined ? {} : { label }) });
    await insert(1, {
      customFields: [field(SELECT, 'SELECT', 'n', 'Norte'), field(MULTI, 'MULTI_SELECT', ['a', 'b'], ['A', 'B']), field(CHECK, 'CHECKBOX', false), field(TEXT, 'TEXT', 'Secret text'), field(NUMBER, 'NUMBER', 7), field(OLD, undefined, 'Secret old')],
    });

    const [ticket] = await created();

    expect([...(ticket?.options ?? [])]).toEqual([
      [SELECT, [{ value: 'n', label: 'Norte' }]],
      [MULTI, [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]],
      [CHECK, [{ value: 'false', label: null }]],
    ]);
  });

  it('counts one whose data are frozen, and groups it by nothing that is withheld (ADR-0191 §5)', async () => {
    const person = { contact: { companyId: toBinary(COMPANY), pii: { displayName: 'Secret Person', email: 'secret@example.test' } }, customFields: [{ fieldId: toBinary(CHECK), key: 'key', type: 'CHECKBOX', value: true }] };
    await insert(1, { ...person, frozenAt: FROM, tagIds: [toBinary(TAG)] });
    await insert(2, { ...person, frozenAt: null });

    const tickets = new Map((await created()).map((ticket) => [ticket.ticketId, ticket]));

    expect(tickets.get(id(1))).toMatchObject({ companyId: null, options: new Map(), tagIds: [TAG], statusCategory: 'OPEN' });
    expect(tickets.get(id(2))).toMatchObject({ companyId: COMPANY, options: new Map([[CHECK, [{ value: 'true', label: null }]]]) });
    expect((await inTest(() => reader.ticketsOf([id(1)]))).get(id(1))?.companyId).toBeNull();
  });

  it('answers no clock while the SLA is suspended, or the one of the first response when only that one is', async () => {
    const clock = { breachedAt: null, metAt: FROM, dueAt: null };
    await insert(1, { sla: { suspended: true, firstResponse: clock, resolution: clock } });
    await insert(2, { sla: { firstResponseSuspended: true, firstResponse: clock, resolution: clock } });

    const tickets = await inTest(() => reader.ticketsOf([id(1), id(2), id(3), 'not-an-id']));

    expect(tickets.size).toBe(2);
    expect(tickets.get(id(1))).toMatchObject({ firstResponseClock: null, resolutionClock: null });
    expect(tickets.get(id(2))).toMatchObject({ firstResponseClock: null, resolutionClock: clock });
  });

  it('takes the ones created in [from, to), imported too, and leaves out the discarded, other products and other tenants', async () => {
    await insert(1);
    await insert(2, { importedFrom: { system: 'ZENDESK' }, createdAt: hours(TO, -1) });
    await insert(3, { createdAt: TO });
    await insert(4, { state: 'DISCARDED' });
    await insert(5, { productId: toBinary(id(999)) });
    await insert(6, {}, OTHER_TENANT_ID);

    expect((await created()).map(({ ticketId, imported }) => [ticketId, imported]).sort()).toEqual([[id(1), false], [id(2), true]]);
    expect(await created(PRODUCT, 1)).toHaveLength(1);
    expect(await created('not-an-id')).toEqual([]);
  });

  it('takes the imported ones that were open in the period, with the instant each one left the queue', async () => {
    const imported = { importedFrom: { system: 'ZENDESK' }, createdAt: hours(FROM, -900) };
    await insert(1, imported);
    await insert(2, { ...imported, statusCategory: 'SOLVED', retentionStartsAt: hours(FROM, 5), statusChangedAt: hours(FROM, 5) });
    await insert(3, { ...imported, statusCategory: 'CLOSED', retentionStartsAt: hours(FROM, 5), statusChangedAt: hours(FROM, 90) });
    await insert(4, { ...imported, statusCategory: 'SOLVED', retentionStartsAt: hours(FROM, -5), statusChangedAt: hours(FROM, -5) });
    await insert(5, { ...imported, createdAt: TO });
    await insert(6);

    const rows = await inTest(() => reader.importedOpenBetween(PRODUCT, FROM, TO, 10));

    expect(rows.map(({ ticket, leftAt }) => [ticket.ticketId, leftAt]).sort()).toEqual([[id(1), null], [id(2), hours(FROM, 5)], [id(3), hours(FROM, 5)]]);
    expect(idsOf(rows.map(({ ticket }) => ticket))).toHaveLength(3);
  });

  it('reads the created ones from the index of the product and the creation', async () => {
    const plan = await db.connection.collection('tickets').find({ tenantId: toBinary(TEST_TENANT_ID), ...reportCreatedBetweenFilter(PRODUCT, FROM, TO) } as never).explain('queryPlanner');

    expect(JSON.stringify(plan.queryPlanner?.winningPlan)).not.toContain('COLLSCAN');
    expect(JSON.stringify(plan.queryPlanner?.winningPlan)).toContain('createdAt');
  });
});

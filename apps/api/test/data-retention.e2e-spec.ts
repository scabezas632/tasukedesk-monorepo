import { dataRetentionSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { JOHN, SECRET_BODY, SECRET_EMAIL, ticketingWorld } from './support/ticketing-world.js';

const RETENTION = '/v1/privacy/retention';
const PROPOSED = { ticketMonths: 24, auditMonths: 24, products: [] };

/** ADR-0191 §6 through the real app: how long the organization keeps its data, and the confirmation that lets it delete. What another organization sees is `cross-tenant-routes`. */
describe('how long data is kept: /v1/privacy/retention', () => {
  const w = ticketingWorld({ scheduler: { enabled: false } });

  beforeEach(async () => {
    await Promise.all(['data_retention', 'scheduled_tasks'].map((name) => w.connection.collection(name).deleteMany({})));
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.root) }, { $set: { tenantAdmin: true } });
  });

  const save = (body: object, agent = w.root) => w.as(w.http.put(RETENTION), w.agent(agent)).send({ ...PROPOSED, expectedVersion: 0, confirmedTickets: 0, ...body });

  it('proposes its periods, says what they reach, and is saved once that is confirmed', async () => {
    const read = await w.as(w.http.get(RETENTION), w.agent(w.root)).expect(200);
    expect(dataRetentionSchema.parse(read.body)).toEqual({ ...PROPOSED, version: 0, configuredAt: null, fixed: { discardedTicketDays: 90, contactMonths: 24, deliveredEventDays: 90 } });
    expect(read.headers['cache-control']).toBe('no-store');

    const { id } = (await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string };
    await w.as(w.http.post(`/v1/tickets/${id}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(200);
    await w.connection.collection('tickets').updateOne({ _id: toBinary(id) }, { $set: { retentionStartsAt: new Date(w.clock.now().getTime() - 91 * 86_400_000) } });
    const products = [{ productId: w.productA, ticketMonths: 12 }];
    expect((await w.as(w.http.post(`${RETENTION}/preview`), w.agent(w.root)).send({ ...PROPOSED, products }).expect(200)).body).toEqual({ tickets: 1, discarded: 1 });

    expect(w.problem(await save({ products }).expect(409)).code).toBe('DATA_RETENTION_REACH_GREW');
    const saved = await save({ products, confirmedTickets: 1 }).expect(200);
    expect(dataRetentionSchema.parse(saved.body)).toMatchObject({ products, version: 1, configuredAt: w.clock.now().toISOString() });
    expect(w.problem(await save({ confirmedTickets: 1 }).expect(409)).code).toBe('CONCURRENT_MODIFICATION');
    const events = await w.connection.collection('outbox').find({ type: /retention-configured$/, aggregateType: 'DataRetention' }).sort({ _id: 1 }).toArray();
    expect(events.map(({ payload }): unknown => payload)).toEqual([{ ticketMonths: 24, auditMonths: 24, tickets: 1 }, { productId: w.productA, ticketMonths: 12 }]);
  });

  it('erases the tickets whose period is over once it is saved, and leaves the others', async () => {
    const solvedFor = async (days: number): Promise<string> => {
      const { id } = (await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string };
      await w.as(w.http.post(`/v1/tickets/${id}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(200);
      await w.connection.collection('tickets').updateOne({ _id: toBinary(id) }, { $set: { retentionStartsAt: new Date(w.clock.now().getTime() - days * 86_400_000) } });
      return id;
    };
    const [over, recent] = [await solvedFor(91), await solvedFor(89)];
    await save({ confirmedTickets: 1 }).expect(200);
    await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();

    expect(await w.stored(over)).toMatchObject({ state: 'DISCARDED', pii: { subject: null, excerpt: '' }, erasedAt: w.clock.now() });
    const messages = (ticketId: string) => w.connection.collection('messages').find({ ticketId: toBinary(ticketId) }).toArray();
    const left = JSON.stringify([await w.stored(over), await messages(over)]);
    for (const secret of [SECRET_BODY, SECRET_EMAIL]) expect(left).not.toContain(secret);
    expect((await messages(recent)).map(({ pii }) => (pii as { body: string }).body)).toEqual([SECRET_BODY]);
    expect((await w.connection.collection('outbox').find({ type: 'privacy.retention-applied' }).toArray()).map(({ payload }): unknown => payload)).toEqual([{ kind: 'TICKETS', deleted: 1 }]);
    expect(await w.connection.collection('scheduled_tasks').findOne({ type: 'privacy.apply-retention' })).toMatchObject({ status: 'PENDING', payload: { tickets: [] }, runAt: new Date(w.clock.now().getTime() + 86_400_000) });
  });

  it('erases who did nothing for 24 months, unless they have a ticket', async () => {
    await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201);
    await w.as(w.http.get('/v1/me/tickets'), await w.customer(JOHN)).expect(200);
    const contacts = w.connection.collection('contacts');
    const emails = async () => (await contacts.find({ tenantId: toBinary(TEST_TENANT_ID) }).toArray()).map(({ pii }) => (pii as { email: string }).email).sort();
    expect(await emails()).toEqual([SECRET_EMAIL, JOHN.email].sort());
    await contacts.updateMany({}, { $set: { lastActivityAt: new Date(w.clock.now().getTime() - 732 * 86_400_000) } });
    await save({}).expect(200);
    await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();

    expect(await emails()).toEqual([SECRET_EMAIL]);
    expect((await w.connection.collection('outbox').find({ type: 'privacy.retention-applied' }).toArray()).map(({ payload }): unknown => payload)).toEqual([{ kind: 'CONTACTS', deleted: 1 }]);
  });

  it('deletes the events delivered 90 days ago and the audit trail of 24 months ago, and nothing that was not delivered', async () => {
    await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201);
    await w.dispatcher.drain();
    const [outbox, trail] = [w.connection.collection('outbox'), w.connection.collection('audit_entries')];
    const [event] = await outbox.find({ type: 'ticketing.ticket-opened' }).toArray();
    const ago = (days: number) => new Date(w.clock.now().getTime() - days * 86_400_000);
    await outbox.updateOne({ _id: event!._id }, { $set: { status: 'published', publishedAt: ago(91) } });
    const waiting = await outbox.insertOne({ ...event!, _id: toBinary('00000000-0000-7000-8000-0000000000aa') as never, status: 'failed', occurredAt: ago(91), publishedAt: null });
    await trail.updateOne({ _id: event!._id }, { $set: { occurredAt: ago(732) } });
    const before = await trail.countDocuments({});
    await save({}).expect(200);
    await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();

    expect(await outbox.findOne({ _id: event!._id })).toBeNull();
    expect(await outbox.findOne({ _id: waiting.insertedId })).not.toBeNull();
    expect(await trail.findOne({ _id: event!._id })).toBeNull();
    expect(await trail.countDocuments({})).toBe(before - 1);
    expect((await outbox.find({ type: 'privacy.retention-applied' }).sort({ _id: 1 }).toArray()).map(({ payload }): unknown => payload)).toEqual([{ kind: 'EVENTS', deleted: 1 }, { kind: 'AUDIT', deleted: 1 }]);
  });

  it('refuses an audit trail shorter than the tickets, and whoever does not administer the organization', async () => {
    expect(w.problem(await save({ ticketMonths: 36 }).expect(422))).toMatchObject({ code: 'INVALID_DATA_RETENTION', field: 'auditMonths' });
    expect(w.problem(await save({ ticketMonths: 0 }).expect(422)).code).toBe('VALIDATION_FAILED');
    expect(w.problem(await save({}, w.ada).expect(403)).code).toBe('INSUFFICIENT_ROLE');
    await w.as(w.http.get(RETENTION), w.agent(w.ada)).expect(403);
    expect(await w.count('data_retention')).toBe(0);
  });
});

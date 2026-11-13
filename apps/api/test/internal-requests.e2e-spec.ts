import { ticketActivityPageSchema, ticketHasOpenDependenciesProblemSchema, ticketOpenedSchema, ticketTransitionSchema } from '@tasuke/contracts';
import type request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';

const ADA_EMAIL = 'ada.lovelace@org.example.com';
const DESCRIPTION = 'The VPN of the billing office is down since 9:00';

/**
 * Internal requests through the real wiring (ADR-0110 §2, §3, §7): the route, the INTERNAL ticket in the target product, the `ticket_dependencies` store, the
 * requester resolved from the opening agent, the outbox event and its audit entry, and the Problem Details of the refusals. Nothing of the origin ticket and its
 * customer reaches the new ticket, an event or the audit trail (golden rule 7).
 */
describe('opening an internal request through the app (ADR-0110 §2)', () => {
  const w = ticketingWorld();

  beforeEach(async () => {
    await w.connection.collection('ticket_dependencies').deleteMany({});
    // Product B is the transversal service (TI): it receives internal requests. Ada keeps the address her provider verified.
    await w.connection.collection('products').updateOne({ _id: toBinary(w.productB) }, { $set: { receivesInternalRequests: true } });
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.ada) }, { $set: { email: ADA_EMAIL } });
  });

  const openTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const request_ = (ticketId: string, body: object, who = w.agent(w.ada)): request.Test =>
    w.as(w.http.post(`/v1/tickets/${ticketId}/internal-requests`), who).send({ targetProductId: w.productB, subject: 'VPN down', description: DESCRIPTION, ...body });

  it('opens an INTERNAL ticket in the target product with the agent as its requester, records the dependency and audits it by ids', async () => {
    const origin = await openTicket();
    const res = await request_(origin, {}).expect(201);
    const opened = ticketOpenedSchema.parse(res.body);
    expect(opened.number).toMatch(/^BBB-\d+$/);

    const stored = await w.stored(opened.id);
    expect([fromBinary(stored?.['productId']), stored?.['source'], stored?.['origin'] ?? null]).toEqual([w.productB, 'INTERNAL', null]);
    const requester = await w.connection.collection('contacts').findOne({ _id: stored?.['contactId'] });
    expect(requester?.['pii']?.email).toBe(ADA_EMAIL);
    const messages = await w.connection.collection('messages').find({ ticketId: toBinary(opened.id) }).toArray();
    expect(messages.map((m): unknown[] => [m['visibility'], (m['author'] as { type?: string } | undefined)?.type, (m['pii'] as { body?: string } | undefined)?.body])).toEqual([['PUBLIC', 'CONTACT', DESCRIPTION]]);

    const dependencies = await w.connection.collection('ticket_dependencies').find({}).toArray();
    expect(dependencies.map((d): unknown[] => [fromBinary(d['originTicketId']), fromBinary(d['dependentTicketId']), fromBinary(d['dependentProductId']), fromBinary(d['openedBy']), d['resolvedAt']])).toEqual([
      [origin, opened.id, w.productB, w.ada, null],
    ]);
    const [event] = await w.connection.collection('outbox').find({ type: 'ticketing.internal-request-opened' }).toArray();
    expect(event?.['payload']).toEqual({ originTicketId: origin, originProductId: w.productA, dependentTicketId: opened.id, dependentProductId: w.productB });

    await w.dispatcher.drain();
    const dependencyId = fromBinary(dependencies[0]?.['_id'] as unknown as Parameters<typeof fromBinary>[0]);
    const trail = await w.audit.listByAggregate('TicketDependency', dependencyId);
    expect(trail.map((e) => [e.eventType, e.actor])).toEqual([['ticketing.internal-request-opened', { type: 'AGENT', id: w.ada }]]);
    const written = JSON.stringify([res.body, stored, messages, await w.connection.collection('outbox').find({ aggregateId: { $in: [toBinary(opened.id), toBinary(dependencyId)] } }).toArray(), trail]);
    for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, 'AAA-']) expect(written, secret).not.toContain(secret);
  });

  it('answers every refusal with a problem and writes nothing', async () => {
    const origin = await openTicket();
    const refusals: Array<[() => request.Test, number, string]> = [
      [() => request_(origin, { targetProductId: w.productA }), 422, 'INTERNAL_REQUEST_TARGET_NOT_AVAILABLE'], // its own product
      [() => request_(origin, { targetProductId: w.productEmpty }), 422, 'INTERNAL_REQUEST_TARGET_NOT_AVAILABLE'], // does not receive them
      [() => request_(origin, { topicId: '00000000-0000-7000-8000-0000000000ee' }), 422, 'TOPIC_NOT_AVAILABLE'],
      [() => request_(origin, { copyMessages: true }), 422, 'VALIDATION_FAILED'],
      [() => request_(origin, {}, w.agent(w.bob)), 404, 'TICKET_NOT_FOUND'], // an agent of B does not read A's ticket
    ];
    for (const [call, status, code] of refusals) {
      const res = await call().expect(status);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(w.problem(res).code).toBe(code);
    }
    expect(await w.count('tickets')).toBe(1);
    expect(await w.count('ticket_dependencies')).toBe(0);
    expect(await w.count('outbox', { type: 'ticketing.internal-request-opened' })).toBe(0);
  });

  it('refuses an origin ticket that was discarded (409 TICKET_NOT_MODIFIABLE)', async () => {
    const origin = await openTicket();
    await w.as(w.http.post(`/v1/tickets/${origin}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(200);
    expect(w.problem(await request_(origin, {}).expect(409))).toMatchObject({ code: 'TICKET_NOT_MODIFIABLE' });
  });
});

/** The weak block on resolving through the real wiring (ADR-0110 §3): the 409 with the open dependencies, the confirmation, the event and the history. */
describe('resolving a ticket with open internal requests through the app (ADR-0110 §3)', () => {
  const w = ticketingWorld();

  beforeEach(async () => {
    await w.connection.collection('ticket_dependencies').deleteMany({});
    await w.connection.collection('products').updateOne({ _id: toBinary(w.productB) }, { $set: { receivesInternalRequests: true } });
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.ada) }, { $set: { email: ADA_EMAIL } });
  });

  const statusesOfA = async () => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const of = (category: string, syncRole: string | null = null) => catalog.statuses.find((s) => s.category === category && s.syncRole === syncRole)?.id as string;
    return { IN_PROGRESS: of('OPEN', 'REOPEN'), SOLVED: of('SOLVED') };
  };
  const move = (ticketId: string, body: object): request.Test => w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), w.agent(w.ada)).send(body);

  it('refuses to solve with an open request, listing it, and solves it with the confirmation, recording which request was open', async () => {
    const origin = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    const opened = ticketOpenedSchema.parse(
      (await w.as(w.http.post(`/v1/tickets/${origin}/internal-requests`), w.agent(w.ada)).send({ targetProductId: w.productB, subject: 'VPN down', description: DESCRIPTION }).expect(201)).body,
    );
    const status = await statusesOfA();
    await move(origin, { statusId: status.IN_PROGRESS }).expect(200);

    const refused = await move(origin, { statusId: status.SOLVED }).expect(409);
    expect(refused.headers['content-type']).toContain('application/problem+json');
    const problem = ticketHasOpenDependenciesProblemSchema.parse(refused.body);
    expect(problem.openDependencies).toEqual([{ ticketId: opened.id, number: opened.number, productId: w.productB }]);
    expect(await w.stored(origin)).toMatchObject({ statusCategory: 'OPEN' });

    const solved = await move(origin, { statusId: status.SOLVED, confirmOpenDependencies: true }).expect(200);
    expect(ticketTransitionSchema.parse(solved.body)).toEqual({ statusId: status.SOLVED, statusCategory: 'SOLVED' });
    const [event] = await w.connection.collection('outbox').find({ type: 'ticketing.ticket-status-changed', 'payload.to': 'SOLVED' }).toArray();
    expect(event?.['payload']).toMatchObject({ ticketId: origin, openDependencyTicketIds: [opened.id] });

    await w.dispatcher.drain();
    const page = ticketActivityPageSchema.parse((await w.as(w.http.get(`/v1/tickets/${origin}/activity`), w.agent(w.ada)).expect(200)).body);
    expect(page.items.filter((item) => item.type === 'STATUS_CHANGED' && item.toCategory === 'SOLVED')).toEqual([expect.objectContaining({ openDependencyTicketIds: [opened.id] })]);
    const written = JSON.stringify([refused.body, event, page]);
    for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, DESCRIPTION]) expect(written, secret).not.toContain(secret);
  });
});

/**
 * The lifecycle of an internal request through the real wiring (ADR-0110 §3, §5): TI's reply is DELIVERED on the dependent ticket and its interlocutor hears of
 * it, the dependent ticket is solved and the dependency resolves itself, the origin ticket's history tells both steps and solves without confirming. The notices
 * point at the origin ticket and carry no text (golden rule 7).
 */
describe('the lifecycle of an internal request through the app (ADR-0110 §3, §5)', () => {
  const w = ticketingWorld();
  let runner: ScheduledTaskRunner;

  beforeEach(async () => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
    await w.connection.collection('ticket_dependencies').deleteMany({});
    await w.connection.collection('products').updateOne({ _id: toBinary(w.productB) }, { $set: { receivesInternalRequests: true } });
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.ada) }, { $set: { email: ADA_EMAIL } });
  });

  const statusesOf = async (productId: string) => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(productId)).unwrap().toSnapshot();
    const of = (category: string, syncRole: string | null = null) => catalog.statuses.find((s) => s.category === category && s.syncRole === syncRole)?.id as string;
    return { IN_PROGRESS: of('OPEN', 'REOPEN'), SOLVED: of('SOLVED') };
  };
  const move = (ticketId: string, agentId: string, body: object): request.Test => w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), w.agent(agentId)).send(body);
  const noticesOf = async (agentId: string) => ((await w.as(w.http.get('/v1/me/notifications'), w.agent(agentId)).expect(200)).body as { items: Array<Record<string, unknown>> }).items;
  const drain = async (): Promise<void> => {
    await w.dispatcher.drain();
    await w.dispatcher.drain();
  };

  it('tells the opener of a delivered reply and of the resolution, keeps both in the origin history, and then solves the origin without confirming', async () => {
    const origin = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    const opened = ticketOpenedSchema.parse(
      (await w.as(w.http.post(`/v1/tickets/${origin}/internal-requests`), w.agent(w.ada)).send({ targetProductId: w.productB, subject: 'VPN down', description: DESCRIPTION }).expect(201)).body,
    );
    const originNumber = (await w.stored(origin))?.['number'] as string;

    // TI (Bob) answers the request: the notice follows the delivery, never the scheduling (golden rule 4).
    await w.as(w.http.post(`/v1/tickets/${opened.id}/replies`), w.agent(w.bob)).send({ body: 'Restarted the VPN, please check' }).expect(201);
    await drain();
    expect((await noticesOf(w.ada)).map((n) => n['kind'])).not.toContain('INTERNAL_REQUEST_REPLIED');
    w.clock.advance({ seconds: 10 }); // the product's undo window
    await runner.runDue();
    await drain();
    const replied = (await noticesOf(w.ada)).filter((n) => n['kind'] === 'INTERNAL_REQUEST_REPLIED');
    expect(replied).toEqual([expect.objectContaining({ ticketId: origin, ticketNumber: originNumber, productId: w.productA })]);

    // TI solves its ticket: the dependency resolves itself and the opener hears of it.
    const ti = await statusesOf(w.productB);
    await move(opened.id, w.bob, { statusId: ti.IN_PROGRESS }).expect(200);
    await move(opened.id, w.bob, { statusId: ti.SOLVED }).expect(200);
    await drain();
    const [dependency] = await w.connection.collection('ticket_dependencies').find({}).toArray();
    expect(dependency?.['resolvedAt']).toBeInstanceOf(Date);
    expect((await noticesOf(w.ada)).filter((n) => n['kind'] === 'INTERNAL_REQUEST_RESOLVED')).toEqual([expect.objectContaining({ ticketId: origin, ticketNumber: originNumber })]);
    expect((await noticesOf(w.bob)).map((n) => n['kind'])).not.toContain('INTERNAL_REQUEST_RESOLVED');

    const page = ticketActivityPageSchema.parse((await w.as(w.http.get(`/v1/tickets/${origin}/activity`), w.agent(w.ada)).expect(200)).body);
    const steps = page.items.filter((item) => item.type.startsWith('INTERNAL_REQUEST_'));
    expect(steps.map((item) => item.type).sort()).toEqual(['INTERNAL_REQUEST_OPENED', 'INTERNAL_REQUEST_RESOLVED']);
    expect(steps).toEqual(expect.arrayContaining([expect.objectContaining({ dependentTicketId: opened.id, dependentProductId: w.productB })]));

    // Nothing is open any more: the origin ticket solves without asking.
    const a = await statusesOf(w.productA);
    await move(origin, w.ada, { statusId: a.IN_PROGRESS }).expect(200);
    await move(origin, w.ada, { statusId: a.SOLVED }).expect(200);

    const written = JSON.stringify([await noticesOf(w.ada), page]);
    for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, DESCRIPTION, 'Restarted the VPN']) expect(written, secret).not.toContain(secret);
  });
});

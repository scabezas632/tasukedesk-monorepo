import { agentTicketViewSchema, attachmentSchema, internalRequestMessageAddedSchema, internalRequestMetricsSchema, ticketActivityPageSchema, ticketDependencyListSchema, ticketDependencyOriginSchema, ticketHasOpenDependenciesProblemSchema, ticketListSchema, ticketOpenedSchema, replyScheduledSchema, ticketTransitionSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import type request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { FILES } from './support/files.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';

const ADA_EMAIL = 'ada.lovelace@org.example.com';
const DESCRIPTION = 'The VPN of the billing office is down since 9:00';
/** The organization's administrator, who grants roles in any product. */
const TENANT_ADMIN = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const;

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
    // ADR-0125 §1: the customer's message is copied first, saying where it comes from; the description follows.
    const messages = await w.connection.collection('messages').find({ ticketId: toBinary(opened.id) }).sort({ createdAt: 1 }).toArray();
    expect(messages.map((m): unknown[] => [m['visibility'], (m['author'] as { type?: string } | undefined)?.type, (m['pii'] as { body?: string } | undefined)?.body, m['copiedFrom'] === undefined ? null : fromBinary(m['copiedFrom'].ticketId)])).toEqual([
      ['PUBLIC', 'CONTACT', SECRET_BODY, origin],
      ['PUBLIC', 'CONTACT', DESCRIPTION, null],
    ]);
    expect(stored?.['messageCount']).toBe(2);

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
    const written = JSON.stringify([res.body, stored, await w.connection.collection('outbox').find({ aggregateId: { $in: [toBinary(opened.id), toBinary(dependencyId)] } }).toArray(), trail]);
    for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, 'AAA-']) expect(written, secret).not.toContain(secret); // golden rule 7: the copies record no event
    const view = agentTicketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${opened.id}`), w.agent(w.bob)).expect(200)).body);
    // ADR-0125 §1, as ADR-0055 §6: the other product reads the customer's name on the copy, never their address.
    expect(view.messages[0]).toMatchObject({ author: { type: 'CONTACT' }, authorName: SECRET_NAME, body: SECRET_BODY });
    expect(JSON.stringify(view)).not.toContain(SECRET_EMAIL);
    // ADR-0147: the ticket and its row name the customer it is about; Bob has no role in A, so never the contact, and the requester stays the agent who opened it.
    expect(view.originCustomer).toMatchObject({ displayName: SECRET_NAME, contactId: null });
    expect(view.contact.displayName).not.toBe(SECRET_NAME);
    const listed = ticketListSchema.parse((await w.as(w.http.get('/v1/tickets'), w.agent(w.bob)).expect(200)).body);
    expect(listed.items.find((item) => item.id === opened.id)?.originCustomer).toEqual(view.originCustomer);
    expect(JSON.stringify(listed)).not.toContain(SECRET_EMAIL);
  });

  it('answers every refusal with a problem and writes nothing', async () => {
    const origin = await openTicket();
    const refusals: Array<[() => request.Test, number, string]> = [
      [() => request_(origin, { targetProductId: w.productA }), 422, 'INTERNAL_REQUEST_TARGET_NOT_AVAILABLE'], // its own product
      [() => request_(origin, { targetProductId: w.productEmpty }), 422, 'INTERNAL_REQUEST_TARGET_NOT_AVAILABLE'], // does not receive them
      [() => request_(origin, { topicId: '00000000-0000-7000-8000-0000000000ee' }), 422, 'TOPIC_NOT_AVAILABLE'],
      [() => request_(origin, { copyMessages: true }), 422, 'VALIDATION_FAILED'],
      [() => request_(origin, { noteIds: ['00000000-0000-7000-8000-0000000000fd'] }), 422, 'VALIDATION_FAILED'], // no agent note of the origin (ADR-0125 §1)
      [() => request_(origin, {}, w.agent(w.bob)), 404, 'TICKET_NOT_FOUND'], // an agent of B does not read A's ticket
    ];
    for (const [call, status, code] of refusals) {
      const res = await call().expect(status);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(w.problem(res).code).toBe(code);
    }
    // A note the origin does not have is refused as the field, never which one.
    const notNote = (await request_(origin, { noteIds: ['00000000-0000-7000-8000-0000000000fd'] }).expect(422)).body as unknown;
    expect(validationProblemDetailsSchema.parse(notNote).errors).toEqual([{ pointer: '#/noteIds', detail: 'validation.invalid' }]);
    expect(JSON.stringify(notNote)).not.toContain('0000000000fd');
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
    return { IN_PROGRESS: of('OPEN', 'REOPEN'), SOLVED: of('SOLVED'), INTERNAL_REVIEW: of('ON_HOLD', 'INTERNAL_REVIEW'), PENDING_COMMUNICATION: of('OPEN', 'PENDING_COMMUNICATION') };
  };
  const statusIdOf = async (ticketId: string): Promise<string> => fromBinary((await w.stored(ticketId))?.['statusId'] as Parameters<typeof fromBinary>[0]);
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
    const a = await statusesOf(w.productA);
    await drain();
    expect(await statusIdOf(origin)).toBe(a.INTERNAL_REVIEW); // ADR-0125 §2: the request opened the escalation window of the origin ticket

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
    expect(await statusIdOf(origin)).toBe(a.PENDING_COMMUNICATION); // and its resolution closed the window with something to tell the customer
    expect((await noticesOf(w.ada)).filter((n) => n['kind'] === 'INTERNAL_REQUEST_RESOLVED')).toEqual([expect.objectContaining({ ticketId: origin, ticketNumber: originNumber })]);
    expect((await noticesOf(w.bob)).map((n) => n['kind'])).not.toContain('INTERNAL_REQUEST_RESOLVED');

    const page = ticketActivityPageSchema.parse((await w.as(w.http.get(`/v1/tickets/${origin}/activity`), w.agent(w.ada)).expect(200)).body);
    const steps = page.items.filter((item) => item.type.startsWith('INTERNAL_REQUEST_'));
    expect(steps.map((item) => item.type).sort()).toEqual(['INTERNAL_REQUEST_OPENED', 'INTERNAL_REQUEST_RESOLVED']);
    expect(steps).toEqual(expect.arrayContaining([expect.objectContaining({ dependentTicketId: opened.id, dependentProductId: w.productB })]));

    // Nothing is open any more: the origin ticket solves without asking.
    await move(origin, w.ada, { statusId: a.IN_PROGRESS }).expect(200);
    await move(origin, w.ada, { statusId: a.SOLVED }).expect(200);

    const written = JSON.stringify([await noticesOf(w.ada), page]);
    for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, DESCRIPTION, 'Restarted the VPN']) expect(written, secret).not.toContain(secret);
  });

  it('measures, for the origin product, the tickets that waited on another product and for how long (ADR-0110 §6)', async () => {
    await w.connection.collection('ticket_dependency_facts').deleteMany({});
    const start = w.clock.now();
    const origin = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    const opened = ticketOpenedSchema.parse(
      (await w.as(w.http.post(`/v1/tickets/${origin}/internal-requests`), w.agent(w.ada)).send({ targetProductId: w.productB, subject: 'VPN down', description: DESCRIPTION }).expect(201)).body,
    );
    w.clock.advance({ minutes: 10 }); // within the agents' token lifetime
    const ti = await statusesOf(w.productB);
    await move(opened.id, w.bob, { statusId: ti.IN_PROGRESS }).expect(200);
    await move(opened.id, w.bob, { statusId: ti.SOLVED }).expect(200);
    await drain();

    const period = new URLSearchParams({ from: new Date(start.getTime() - 86_400_000).toISOString(), to: new Date(start.getTime() + 86_400_000).toISOString() }).toString();
    const metricsOf = (productId: string) => `/v1/products/${productId}/internal-request-metrics?${period}`;
    // The access of the product's reports (ADR-0089 §3): PRODUCT_ADMIN by default.
    expect(w.problem(await w.as(w.http.get(metricsOf(w.productA)), w.agent(w.ada)).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expectOk(await w.app.get(GrantProductRole).execute({ actor: TENANT_ADMIN, agentId: w.sam, productId: w.productA, role: 'PRODUCT_ADMIN' }));
    const metrics = internalRequestMetricsSchema.parse((await w.as(w.http.get(metricsOf(w.productA)), w.agent(w.sam)).expect(200)).body);
    expect(metrics).toEqual({
      from: new Date(start.getTime() - 86_400_000).toISOString(),
      to: new Date(start.getTime() + 86_400_000).toISOString(),
      ticketCount: 1,
      waitingSeconds: 600,
      byProduct: [{ productId: w.productB, name: 'Product BBB', ticketCount: 1, waitingSeconds: 600 }],
    });
    // The destination product counts nothing of its own: the metrics are the origin's.
    expect(w.problem(await w.as(w.http.get(metricsOf(w.productB)), w.agent(w.sam)).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expect(w.problem(await w.as(w.http.get(`/v1/products/${w.productA}/internal-request-metrics?from=2026-02-01T00:00:00.000Z&to=2026-01-01T00:00:00.000Z`), w.agent(w.sam)).expect(422)).code).toBe('VALIDATION_FAILED');

    const stored = JSON.stringify(await w.connection.collection('ticket_dependency_facts').find({}).toArray());
    for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, DESCRIPTION, 'VPN down']) expect(stored, secret).not.toContain(secret);
  });
});

/**
 * The conversation of an internal request through the real wiring (ADR-0110 §4, §5): the origin's readers see the dependent ticket's public thread (never TI's
 * notes), only the live interlocutor writes to TI (the opener while unassigned, the assignee once reassigned), TI's waiting ticket goes back to work, and TI's
 * side sees the origin's number and product, the interlocutor, and the agent who signed each message.
 */
describe('the conversation of an internal request through the app (ADR-0110 §4, §5)', () => {
  const w = ticketingWorld();
  const TI_NOTE = 'Canary TI note: the firewall vendor owes us a patch';
  const MESSAGE = 'It is the Santiago office, second floor';

  beforeEach(async () => {
    await w.connection.collection('ticket_dependencies').deleteMany({});
    await w.connection.collection('products').updateOne({ _id: toBinary(w.productB) }, { $set: { receivesInternalRequests: true } });
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.ada) }, { $set: { email: ADA_EMAIL } });
  });

  const statusesOf = async (productId: string) => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(productId)).unwrap().toSnapshot();
    const of = (category: string, syncRole: string | null = null) => catalog.statuses.find((s) => s.category === category && s.syncRole === syncRole)?.id as string;
    return { IN_PROGRESS: of('OPEN', 'REOPEN'), WAITING: of('WAITING_CUSTOMER'), INTERNAL_REVIEW: of('ON_HOLD', 'INTERNAL_REVIEW'), INFORMATION_REQUESTED: of('OPEN', 'INFORMATION_REQUESTED') };
  };
  const statusIdOf = async (ticketId: string): Promise<string> => fromBinary((await w.stored(ticketId))?.['statusId'] as Parameters<typeof fromBinary>[0]);
  const drained = async (): Promise<void> => {
    await w.dispatcher.drain();
    await w.dispatcher.drain();
  };
  const dependenciesOf = async (ticketId: string, agentId: string) => ticketDependencyListSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}/dependencies`), w.agent(agentId)).expect(200)).body).items;
  const write = (origin: string, dependent: string, agentId: string, body = MESSAGE): request.Test => w.as(w.http.post(`/v1/tickets/${origin}/dependencies/${dependent}/messages`), w.agent(agentId)).send({ body });

  it('shows the public thread to the origin, lets only the live interlocutor write, resumes the waiting TI ticket and tells TI where the request came from', async () => {
    const origin = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    const opened = ticketOpenedSchema.parse(
      (await w.as(w.http.post(`/v1/tickets/${origin}/internal-requests`), w.agent(w.ada)).send({ targetProductId: w.productB, subject: 'VPN down', description: DESCRIPTION }).expect(201)).body,
    );
    // TI (Bob) leaves a note and asks for information, waiting for the requester.
    await w.as(w.http.post(`/v1/tickets/${opened.id}/notes`), w.agent(w.bob)).send({ body: TI_NOTE }).expect(201);
    const ti = await statusesOf(w.productB);
    await w.as(w.http.post(`/v1/tickets/${opened.id}/transitions`), w.agent(w.bob)).send({ statusId: ti.IN_PROGRESS }).expect(200);
    await w.as(w.http.post(`/v1/tickets/${opened.id}/transitions`), w.agent(w.bob)).send({ statusId: ti.WAITING }).expect(200);
    await drained();
    const a = await statusesOf(w.productA);
    expect(await statusIdOf(origin)).toBe(a.INFORMATION_REQUESTED); // ADR-0125 §3: TI waits for the requester, the help desk's turn

    // The origin's readers (Ada, and Sam who has no role in TI) see the description and nothing of TI's note; Ada, the opener, is the interlocutor.
    const [seen] = await dependenciesOf(origin, w.sam);
    expect(seen).toMatchObject({ ticketId: opened.id, number: opened.number, productId: w.productB, statusCategory: 'WAITING_CUSTOMER', interlocutor: { agentId: w.ada, displayName: 'Ada Lovelace' }, canReply: false });
    expect(seen?.messages.map((m) => [m.author, m.body])).toEqual([[{ kind: 'REQUESTER', agentId: w.ada, displayName: 'Ada Lovelace' }, DESCRIPTION]]);
    expect(JSON.stringify(seen)).not.toContain(TI_NOTE);
    expect(w.problem(await w.as(w.http.get(`/v1/tickets/${origin}/dependencies`), w.agent(w.bob)).expect(404)).code).toBe('TICKET_NOT_FOUND');

    // Only the interlocutor writes; the waiting TI ticket goes back to work.
    const refused = await write(origin, opened.id, w.sam).expect(403);
    expect(refused.headers['content-type']).toContain('application/problem+json');
    expect(w.problem(refused).code).toBe('INTERNAL_REQUEST_REPLY_NOT_ALLOWED');
    const { messageId } = internalRequestMessageAddedSchema.parse((await write(origin, opened.id, w.ada).expect(201)).body);
    expect(await w.stored(opened.id)).toMatchObject({ statusCategory: 'OPEN' });
    await drained();
    expect(await statusIdOf(origin)).toBe(a.INTERNAL_REVIEW); // the reply gives the turn back to TI
    const [event] = await w.connection.collection('outbox').find({ type: 'ticketing.customer-message-added', 'payload.messageId': messageId }).toArray();
    expect(event?.['payload']).toEqual({ ticketId: opened.id, productId: w.productB, messageId, visibility: 'PUBLIC', writtenByAgentId: w.ada });

    // The origin is reassigned to Sam: the conversation is his now, and Ada is refused.
    await w.as(w.http.put(`/v1/tickets/${origin}/assignee`), w.agent(w.sam)).send({ agentId: w.sam }).expect(200);
    expect(w.problem(await write(origin, opened.id, w.ada).expect(403)).code).toBe('INTERNAL_REQUEST_REPLY_NOT_ALLOWED');
    await write(origin, opened.id, w.sam, 'Following up from here').expect(201);
    const [after] = await dependenciesOf(origin, w.sam);
    expect([after?.interlocutor.agentId, after?.canReply]).toEqual([w.sam, true]);
    expect(after?.messages.map((m) => [m.author.agentId, m.body])).toEqual([[w.ada, DESCRIPTION], [w.ada, MESSAGE], [w.sam, 'Following up from here']]);
    expect(w.problem(await write(origin, origin, w.sam).expect(404)).code).toBe('TICKET_NOT_FOUND'); // not a dependency of this ticket

    // TI's side: where the request came from, without the origin ticket itself, and who signed each requester message.
    const where = ticketDependencyOriginSchema.parse((await w.as(w.http.get(`/v1/tickets/${opened.id}/dependency-origin`), w.agent(w.bob)).expect(200)).body);
    expect(where.origin).toMatchObject({ productId: w.productA, interlocutor: { agentId: w.sam }, ticket: null });
    const view = agentTicketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${opened.id}`), w.agent(w.bob)).expect(200)).body);
    // ADR-0125 §1: TI reads the copy of the customer's message first (signed by nobody), then the requester's messages.
    expect(view.messages.filter((m) => m.visibility === 'PUBLIC').map((m) => [m.writtenByAgentId, m.copiedFrom === undefined])).toEqual([[undefined, false], [w.ada, true], [w.ada, true], [w.sam, true]]);

    const written = JSON.stringify([seen, after, where, event]);
    for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, ADA_EMAIL]) expect(written, secret).not.toContain(secret);
  });
});

/** The files of the request conversation through the real wiring (ADR-0110 §5): listed in the origin's tab and downloaded by whoever reads the origin. */
describe('the files of an internal request through the app (ADR-0110 §5)', () => {
  const w = ticketingWorld({ scheduler: { enabled: false } });
  const binary = (req: request.Test): request.Test =>
    req.buffer(true).parse((res, done) => {
      const parts: Buffer[] = [];
      res.on('data', (part: Buffer) => parts.push(part));
      res.on('end', () => done(null, Buffer.concat(parts)));
    });

  beforeEach(async () => {
    await w.connection.collection('ticket_dependencies').deleteMany({});
    await w.connection.collection('products').updateOne({ _id: toBinary(w.productB) }, { $set: { receivesInternalRequests: true } });
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.ada) }, { $set: { email: ADA_EMAIL } });
  });

  const uploaded = async (ticketId: string, content: Buffer, filename: string): Promise<string> =>
    attachmentSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/attachments`), w.agent(w.bob)).attach('file', content, filename).expect(201)).body).id;

  it('lists the image TI sent in the origin tab and hands it to a reader of the origin with no role in TI, never a file of a TI note', async () => {
    const origin = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    const opened = ticketOpenedSchema.parse(
      (await w.as(w.http.post(`/v1/tickets/${origin}/internal-requests`), w.agent(w.ada)).send({ targetProductId: w.productB, subject: 'VPN down', description: DESCRIPTION }).expect(201)).body,
    );
    const image = await uploaded(opened.id, FILES.png, 'vpn-error.png');
    const noted = await uploaded(opened.id, FILES.pdf, 'canary-note.pdf');
    await w.as(w.http.post(`/v1/tickets/${opened.id}/notes`), w.agent(w.bob)).send({ body: 'Internal', attachmentIds: [noted] }).expect(201);
    const reply = replyScheduledSchema.parse(
      (await w.as(w.http.post(`/v1/tickets/${opened.id}/replies`), w.agent(w.bob)).send({ body: `Look at this ![error](attachment:${image})`, attachmentIds: [image] }).expect(201)).body,
    );
    const download = (attachmentId: string, agentId: string, query = ''): request.Test => w.as(w.http.get(`/v1/tickets/${origin}/dependencies/${opened.id}/attachments/${attachmentId}${query}`), w.agent(agentId));
    expect(w.problem(await download(image, w.sam).expect(404)).code).toBe('ATTACHMENT_NOT_FOUND'); // not sent yet: golden rule 4
    w.clock.advance({ seconds: 10 });
    await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();

    const [item] = ticketDependencyListSchema.parse((await w.as(w.http.get(`/v1/tickets/${origin}/dependencies`), w.agent(w.sam)).expect(200)).body).items;
    expect(item?.messages.find((m) => m.id === reply.id)?.attachments).toEqual([{ id: image, filename: 'vpn-error.png', contentType: 'image/png', size: FILES.png.length, scanStatus: 'NOT_SCANNED', expiredAt: null }]);
    expect(JSON.stringify(item)).not.toContain(noted);

    const shown = await binary(download(image, w.sam, '?disposition=inline')).expect(200);
    expect((shown.body as Buffer).equals(FILES.png)).toBe(true);
    expect(shown.headers).toMatchObject({
      'content-type': 'image/png',
      'content-length': String(FILES.png.length),
      'content-disposition': `inline; filename="vpn-error.png"; filename*=UTF-8''vpn-error.png`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'sandbox',
      'cache-control': 'private, no-store',
    });
    expect((await binary(download(image, w.ada)).expect(200)).headers['content-disposition']).toMatch(/^attachment;/);

    const refusals: Array<[() => request.Test, number, string]> = [
      [() => download(noted, w.ada), 404, 'ATTACHMENT_NOT_FOUND'], // golden rule 2
      [() => download(image, w.bob), 404, 'TICKET_NOT_FOUND'], // Bob does not read the origin
      [() => w.as(w.http.get(`/v1/tickets/${origin}/dependencies/${origin}/attachments/${image}`), w.agent(w.ada)), 404, 'TICKET_NOT_FOUND'], // not a dependency of it
    ];
    for (const [call, status, code] of refusals) {
      const res = await call().expect(status);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(w.problem(res).code).toBe(code);
    }
  });
});

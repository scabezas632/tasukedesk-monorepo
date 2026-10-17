import { ticketAssignmentSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { DeactivateAgent } from '../src/identity/application/deactivate-agent.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { FILES } from './support/files.js';
import { expectOk } from './support/result.js';
import { admin, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld, UNKNOWN } from './support/ticketing-world.js';

/** Taking, assigning and unassigning a ticket through the real app (docs/04 "Tomar / asignar ticket", ADR-0017, ADR-0034 §7, ADR-0062). */
describe('tickets through the app: assignment', () => {
  const w = ticketingWorld();

  const open = async (): Promise<string> =>
    ((await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME } }).expect(201)).body as { id: string }).id;
  const assign = (ticketId: string, who: Record<string, string>, body: Record<string, unknown>) => w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), who).send(body);

  it('lets a member of the owner team take the ticket: 200 with who it is assigned to, and the ticket says so', async () => {
    const ticketId = await open();
    const res = await assign(ticketId, w.agent(w.ada), { agentId: w.ada }).expect(200);
    expect(ticketAssignmentSchema.parse(res.body)).toEqual(res.body);
    expect(res.body).toEqual({ assigneeId: w.ada });
    expect(await w.stored(ticketId)).toMatchObject({ assigneeId: toBinary(w.ada), version: 2 });
    expect((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body).toMatchObject({ assigneeId: w.ada });
  });

  it('answers who it is assigned to as the use case says it, in the canonical spelling, when the agent was named in upper case', async () => {
    const ticketId = await open();
    const res = await assign(ticketId, w.agent(w.ada), { agentId: w.ada.toUpperCase() }).expect(200);
    expect(res.body).toEqual({ assigneeId: w.ada });
    expect(await w.stored(ticketId)).toMatchObject({ assigneeId: toBinary(w.ada) });
  });

  it('is idempotent: taking a ticket one already has answers 200 and writes nothing more', async () => {
    const ticketId = await open();
    await assign(ticketId, w.agent(w.ada), { agentId: w.ada }).expect(200);
    const events = await w.count('outbox', { type: 'ticketing.ticket-assigned' });
    await assign(ticketId, w.agent(w.ada), { agentId: w.ada }).expect(200);
    expect(await w.count('outbox', { type: 'ticketing.ticket-assigned' })).toBe(events);
    expect(await w.stored(ticketId)).toMatchObject({ version: 2 });
  });

  // ADR-0062 §3: the assignee is any active agent of the product, whatever their team; one of another product is refused, saying nothing of who works here.
  it('lets a SUPERVISOR put the ticket on any agent of the product, themself included, and refuses an agent of another product', async () => {
    const ticketId = await open();
    await assign(ticketId, w.agent(w.sam), { agentId: w.ada }).expect(200);
    await assign(ticketId, w.agent(w.sam), { agentId: w.grace }).expect(200); // of another team of the product
    await assign(ticketId, w.agent(w.sam), { agentId: w.sam }).expect(200);
    const res = await assign(ticketId, w.agent(w.sam), { agentId: w.bob }).expect(422);
    expect(w.problem(res).code).toBe('ASSIGNEE_NOT_IN_PRODUCT');
    expect(JSON.stringify(res.body)).not.toContain(w.bob);
    expect(w.problem(await assign(ticketId, w.agent(w.sam), { agentId: UNKNOWN }).expect(422)).code).toBe('ASSIGNEE_NOT_IN_PRODUCT');
    expect(await w.stored(ticketId)).toMatchObject({ assigneeId: toBinary(w.sam) });
  });

  it('lets an AGENT put the ticket on somebody else and take it from them: no SUPERVISOR is needed', async () => {
    const ticketId = await open();
    await assign(ticketId, w.agent(w.ada), { agentId: w.sam }).expect(200);
    await assign(ticketId, w.agent(w.ada), { agentId: w.ada }).expect(200);
    expect(await w.stored(ticketId)).toMatchObject({ assigneeId: toBinary(w.ada), version: 3 });
  });

  it('leaves the ticket without an assignee with null, recording ticket-unassigned, and writes nothing when it has none', async () => {
    const ticketId = await open();
    await assign(ticketId, w.agent(w.ada), { agentId: null }).expect(200);
    expect(await w.count('outbox', { type: 'ticketing.ticket-unassigned' })).toBe(0);
    await assign(ticketId, w.agent(w.ada), { agentId: w.ada }).expect(200);
    const res = await assign(ticketId, w.agent(w.ada), { agentId: null }).expect(200);
    expect(ticketAssignmentSchema.parse(res.body)).toEqual({ assigneeId: null });
    expect(await w.stored(ticketId)).toMatchObject({ assigneeId: null, version: 3 });
    expect((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body).toMatchObject({ assigneeId: null });
    await w.dispatcher.drain();
    const trail = (await w.audit.listByAggregate('Ticket', ticketId)).filter((e) => e.eventType === 'ticketing.ticket-unassigned');
    expect(trail.map((e) => [e.facts, e.actor])).toEqual([[{ ticketId, productId: w.productA, from: w.ada }, { type: 'AGENT', id: w.ada }]]);
  });

  // ADR-0062 §1, §5: an agent of another team of the product reads the ticket and works its topic, priority and assignee, and nothing else.
  it('lets an agent of another team of the product see the ticket and assign it, and still refuses them a note, a transition and a split', async () => {
    const ticketId = await open();
    const detail = (await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.grace)).expect(200)).body as { productAccess?: boolean; messages: Array<{ id: string; body: string }> };
    expect(detail).toMatchObject({ viewer: 'AGENT', id: ticketId, productAccess: true, messages: [{ body: SECRET_BODY }] });
    expect(JSON.stringify(detail)).not.toContain(SECRET_EMAIL);
    const listed = (await w.as(w.http.get('/v1/tickets'), w.agent(w.grace)).expect(200)).body as { items: Array<{ id: string }> };
    expect(listed.items.map((item) => item.id)).toContain(ticketId);
    expect((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body).not.toHaveProperty('productAccess');

    await assign(ticketId, w.agent(w.grace), { agentId: w.grace }).expect(200);
    await assign(ticketId, w.agent(w.grace), { agentId: w.ada }).expect(200);
    await assign(ticketId, w.agent(w.grace), { agentId: null }).expect(200);
    await w.as(w.http.put(`/v1/tickets/${ticketId}/priority`), w.agent(w.grace)).send({ priority: 'HIGH' }).expect(204);

    const firstMessage = detail.messages[0]?.id as string;
    const refusals = [
      await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.grace)).send({ body: 'A note' }),
      await w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), w.agent(w.grace)).send({ statusId: UNKNOWN }),
      await w.as(w.http.post(`/v1/tickets/${ticketId}/messages/${firstMessage}/split`), w.agent(w.grace)),
      await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.grace)).send({ body: 'Hello customer' }),
      await w.as(w.http.put(`/v1/tickets/${ticketId}/subject`), w.agent(w.grace)).send({ subject: 'Rewritten' }),
    ];
    for (const res of refusals) expect([res.status, w.problem(res).code]).toEqual([404, 'TICKET_NOT_FOUND']); // every other write keeps viewerOf
    expect(await w.stored(ticketId)).toMatchObject({ assigneeId: null, priority: 'HIGH', messageCount: 1 });
  });

  // ADR-0062 §7: the current assignee of another team works the ticket like its owner team (notes, attachments, transitions, split), never more, and only while assigned.
  it('lets the current assignee of another team note, upload, transition and split, refuses them reply, subject and discard, and takes it all back on unassign', async () => {
    const ticketId = await open();
    await assign(ticketId, w.agent(w.ada), { agentId: w.grace }).expect(200);
    const detail = (await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.grace)).expect(200)).body as { assigneeAccess?: boolean; messages: Array<{ id: string }> };
    expect(detail).toMatchObject({ viewer: 'AGENT', assigneeAccess: true });
    expect(detail).not.toHaveProperty('productAccess');
    expect(JSON.stringify(detail)).not.toContain(SECRET_EMAIL);
    const firstMessage = detail.messages[0]?.id as string;

    const refusals = [
      await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.grace)).send({ body: 'Hello customer' }),
      await w.as(w.http.put(`/v1/tickets/${ticketId}/subject`), w.agent(w.grace)).send({ subject: 'Rewritten' }),
      await w.as(w.http.post(`/v1/tickets/${ticketId}/discard`), w.agent(w.grace)).send({ reason: 'SPAM' }),
    ];
    for (const res of refusals) expect([res.status, w.problem(res).code]).toEqual([404, 'TICKET_NOT_FOUND']); // golden rule 1, ADR-0024, ADR-0039: viewerOf

    const file = ((await w.as(w.http.post(`/v1/tickets/${ticketId}/attachments`), w.agent(w.grace)).attach('file', Buffer.from(FILES.png), { filename: 'captura.png', contentType: 'image/png' }).expect(201)).body as { id: string }).id;
    await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.grace)).send({ body: 'A note', attachmentIds: [file] }).expect(201)
    await w.as(w.http.post(`/v1/tickets/${ticketId}/messages/${firstMessage}/split`), w.agent(w.grace)).expect(201);
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const inProgress = catalog.statuses.find((s) => s.category === 'OPEN' && s.syncRole === 'REOPEN')?.id as string;
    expect((await w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), w.agent(w.grace)).send({ statusId: inProgress }).expect(200)).body).toMatchObject({ statusCategory: 'OPEN' });
    expect(await w.stored(ticketId)).toMatchObject({ statusCategory: 'OPEN', messageCount: 2 });
    expect((await w.stored(ticketId))?.['subject']).not.toBe('Rewritten');

    await assign(ticketId, w.agent(w.ada), { agentId: null }).expect(200);
    const afterwards = [
      await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.grace)).send({ body: 'Another note' }),
      await w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), w.agent(w.grace)).send({ statusId: UNKNOWN }),
      await w.as(w.http.post(`/v1/tickets/${ticketId}/attachments`), w.agent(w.grace)).attach('file', Buffer.from(FILES.png), { filename: 'captura.png', contentType: 'image/png' }),
    ];
    for (const res of afterwards) expect([res.status, w.problem(res).code]).toEqual([404, 'TICKET_NOT_FOUND']);
    expect((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.grace)).expect(200)).body).toMatchObject({ productAccess: true });
    expect(await w.stored(ticketId)).toMatchObject({ messageCount: 2 });
  });

  // ADR-0062 §3, through the real AGENT_PRODUCT_ACCESS adapter of identity: a deactivated agent of the product is no assignee.
  it('refuses to assign a deactivated agent of the product with ASSIGNEE_NOT_IN_PRODUCT, naming nobody', async () => {
    const ticketId = await open();
    await assign(ticketId, w.agent(w.ada), { agentId: w.sam }).expect(200);
    await assign(ticketId, w.agent(w.ada), { agentId: null }).expect(200);
    expectOk(await w.app.get(DeactivateAgent).execute({ actor: admin, agentId: w.sam }));
    const res = await assign(ticketId, w.agent(w.ada), { agentId: w.sam }).expect(422);
    expect(w.problem(res).code).toBe('ASSIGNEE_NOT_IN_PRODUCT');
    expect(JSON.stringify(res.body)).not.toContain(w.sam);
    expect(await w.stored(ticketId)).toMatchObject({ assigneeId: null });
  });

  it('tells a platform admin without a membership and an agent of another product that the ticket does not exist', async () => {
    const ticketId = await open();
    for (const who of [w.root, w.bob]) expect(w.problem(await assign(ticketId, w.agent(who), { agentId: who }).expect(404)).code).toBe('TICKET_NOT_FOUND');
    await assign(UNKNOWN, w.agent(w.ada), { agentId: w.ada }).expect(404);
    await assign('AAA-1', w.agent(w.ada), { agentId: w.ada }).expect(404);
  });

  it('is for agents: a customer, a key and no credentials get a 401', async () => {
    const ticketId = await open();
    await assign(ticketId, await w.customer(), { agentId: w.ada }).expect(401);
    await assign(ticketId, w.service(w.serviceKeyA), { agentId: w.ada }).expect(401);
    await w.http.put(`/v1/tickets/${ticketId}/assignee`).send({ agentId: w.ada }).expect(401);
    expect(await w.stored(ticketId)).toMatchObject({ assigneeId: null });
  });

  it('refuses a ticket that is CLOSED: it is immutable', async () => {
    const ticketId = await open();
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const closed = catalog.statuses.find((s) => s.category === 'CLOSED')?.id as string;
    await w.connection.collection('tickets').updateOne({ _id: toBinary(ticketId) }, { $set: { statusId: toBinary(closed), statusCategory: 'CLOSED' } });
    expect(w.problem(await assign(ticketId, w.agent(w.ada), { agentId: w.ada }).expect(409)).code).toBe('TICKET_NOT_MODIFIABLE');
  });

  it.each([
    ['no agent', {}],
    ['an agent that is not an id', { agentId: 'ada' }],
    ['a team or a status next to the agent', { agentId: UNKNOWN, teamId: UNKNOWN }],
  ])('answers 422 for %s, writing nothing', async (_, body) => {
    const ticketId = await open();
    expect(w.problem(await assign(ticketId, w.agent(w.ada), body).expect(422)).code).toBe('VALIDATION_FAILED');
    expect(await w.stored(ticketId)).toMatchObject({ assigneeId: null, version: 1 });
  });

  it('records ticket-assigned and the audit trail keeps who it was and who it is, never a name or an address', async () => {
    const ticketId = await open();
    await assign(ticketId, w.agent(w.sam), { agentId: w.ada }).expect(200);
    await w.dispatcher.drain();
    const trail = (await w.audit.listByAggregate('Ticket', ticketId)).filter((e) => e.eventType === 'ticketing.ticket-assigned');
    expect(trail.map((e) => [e.facts, e.actor])).toEqual([[{ ticketId, productId: w.productA, from: null, to: w.ada }, { type: 'AGENT', id: w.sam }]]);
    const everything = JSON.stringify([await w.connection.collection('outbox').find({}).toArray(), await w.connection.collection('audit_entries').find({}).toArray()]);
    for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, 'Ada']) expect(everything, secret).not.toContain(secret);
  });
});

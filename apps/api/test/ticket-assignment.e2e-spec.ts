import { ticketAssignmentSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld, UNKNOWN } from './support/ticketing-world.js';

/** Taking and assigning a ticket through the real app (docs/04 "Tomar / asignar ticket", ADR-0017, ADR-0025, ADR-0034 §7). */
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

  it('lets a SUPERVISOR put the ticket on a member of the owner team, and refuses an agent that does not belong to it, saying nothing of who does', async () => {
    const ticketId = await open();
    await assign(ticketId, w.agent(w.sam), { agentId: w.ada }).expect(200);
    const res = await assign(ticketId, w.agent(w.sam), { agentId: w.grace }).expect(422);
    expect(w.problem(res).code).toBe('ASSIGNEE_NOT_IN_TEAM');
    expect(JSON.stringify(res.body)).not.toContain(w.grace);
    await assign(ticketId, w.agent(w.sam), { agentId: w.sam }).expect(422); // a SUPERVISOR outside the team does not take the ticket for themselves
    expect(await w.stored(ticketId)).toMatchObject({ assigneeId: toBinary(w.ada) });
  });

  it('refuses an AGENT that puts the ticket on somebody else: that is a reassignment and needs a SUPERVISOR', async () => {
    const ticketId = await open();
    expect(w.problem(await assign(ticketId, w.agent(w.ada), { agentId: w.sam }).expect(403)).code).toBe('ASSIGNMENT_NOT_ALLOWED');
    expect(await w.stored(ticketId)).toMatchObject({ assigneeId: null, version: 1 });
  });

  it('tells a specialist, a platform admin without a membership and an agent of another product that the ticket does not exist', async () => {
    const ticketId = await open();
    for (const who of [w.grace, w.root, w.bob]) expect(w.problem(await assign(ticketId, w.agent(who), { agentId: who }).expect(404)).code).toBe('TICKET_NOT_FOUND');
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
    ['nobody', { agentId: null }],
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

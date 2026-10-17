import { describe, expect, it } from 'vitest';
import { DiscardTicket } from '../src/ticketing/application/discard-ticket.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';
import { TEST_TENANT_ID } from './support/tenant.js';

interface Row {
  id: string;
  priority: string;
}

/**
 * Setting the priority of a ticket through the real app (A7): the help desk (the members of the owner team) sets it, the stored rank the list sorts by follows it, and nothing of it
 * reaches the customer. The event and the audit trail carry the ticket, its product and the two priorities.
 */
describe('tickets through the app: changing the priority', () => {
  const w = ticketingWorld();

  const open = async (): Promise<string> => {
    const res = await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME } }).expect(201);
    w.clock.advance({ minutes: 1 });
    return (res.body as { id: string }).id;
  };
  const setPriority = (who: Headers, ticketId: string, body: unknown) => w.as(w.http.put(`/v1/tickets/${ticketId}/priority`), who).send(body as object);
  const view = async (ticketId: string, who: Headers = w.agent(w.ada)) => (await w.as(w.http.get(`/v1/tickets/${ticketId}`), who).expect(200)).body as Record<string, unknown>;
  const list = async (query = ''): Promise<Row[]> => ((await w.as(w.http.get(`/v1/tickets${query}`), w.agent(w.ada)).expect(200)).body as { items: Row[] }).items;
  const idsOf = (rows: Row[]): string[] => rows.map((row) => row.id);

  it('lets a member of the owner team set it: 204, and the ticket and the list say so', async () => {
    const ticketId = await open();
    expect(await view(ticketId)).toMatchObject({ priority: 'NORMAL' });
    await setPriority(w.agent(w.ada), ticketId, { priority: 'URGENT' }).expect(204);
    expect(await view(ticketId)).toMatchObject({ priority: 'URGENT' });
    expect(await list()).toMatchObject([{ id: ticketId, priority: 'URGENT' }]);
  });

  // The rank is what the sort and the filter read: it must follow the priority on every change, in both directions.
  it('keeps the stored rank in step with the priority: the sort by priority and the filter by priority reflect every change', async () => {
    const [first, second, third] = [await open(), await open(), await open()];
    await setPriority(w.agent(w.ada), first, { priority: 'LOW' }).expect(204);
    await setPriority(w.agent(w.ada), second, { priority: 'URGENT' }).expect(204);
    await setPriority(w.agent(w.ada), third, { priority: 'HIGH' }).expect(204);
    expect(idsOf(await list('?sort=priority'))).toEqual([second, third, first]);
    expect(idsOf(await list('?priority=URGENT'))).toEqual([second]);
    expect(await w.stored(second)).toMatchObject({ priority: 'URGENT', priorityRank: 0 });

    await setPriority(w.agent(w.ada), second, { priority: 'LOW' }).expect(204); // down again
    await setPriority(w.agent(w.ada), first, { priority: 'URGENT' }).expect(204); // up again
    expect(idsOf(await list('?sort=priority'))).toEqual([first, third, second]);
    expect(idsOf(await list('?priority=URGENT'))).toEqual([first]);
    expect(idsOf(await list('?priority=LOW'))).toEqual([second]);
    expect(await w.stored(first)).toMatchObject({ priority: 'URGENT', priorityRank: 0 });
    expect(await w.stored(second)).toMatchObject({ priority: 'LOW', priorityRank: 3 });
  });

  it('keeps the rank of a ticket whose other fields change afterwards', async () => {
    const ticketId = await open();
    await setPriority(w.agent(w.ada), ticketId, { priority: 'HIGH' }).expect(204);
    await w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), w.agent(w.ada)).send({ agentId: w.ada }).expect(200);
    await w.as(w.http.put(`/v1/tickets/${ticketId}/subject`), w.agent(w.ada)).send({ subject: 'Cobro doble' }).expect(204);
    expect(await w.stored(ticketId)).toMatchObject({ priority: 'HIGH', priorityRank: 1 });
    expect(idsOf(await list('?priority=HIGH'))).toEqual([ticketId]);
  });

  it('records ticket-priority-changed once per change and the audit trail keeps the ticket, its product and the two priorities, and nothing else', async () => {
    const ticketId = await open();
    await setPriority(w.agent(w.ada), ticketId, { priority: 'HIGH' }).expect(204);
    await setPriority(w.agent(w.ada), ticketId, { priority: 'HIGH' }).expect(204); // the same one: nothing more
    await setPriority(w.agent(w.ada), ticketId, { priority: 'LOW' }).expect(204);
    await w.dispatcher.drain();
    const trail = (await w.audit.listByAggregate('Ticket', ticketId)).filter((e) => e.eventType === 'ticketing.ticket-priority-changed');
    expect(trail.map((e) => [e.facts, e.actor])).toEqual([
      [{ ticketId, productId: w.productA, from: 'NORMAL', to: 'HIGH' }, { type: 'AGENT', id: w.ada }],
      [{ ticketId, productId: w.productA, from: 'HIGH', to: 'LOW' }, { type: 'AGENT', id: w.ada }],
    ]);
    const everything = JSON.stringify([await w.connection.collection('outbox').find({}).toArray(), await w.connection.collection('audit_entries').find({}).toArray()]);
    for (const secret of [SECRET_BODY, SECRET_EMAIL, SECRET_NAME]) expect(everything, secret).not.toContain(secret);
  });

  it('is invisible to the customer: their view of the ticket and their list never carry a priority', async () => {
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    await setPriority(w.agent(w.ada), ticketId, { priority: 'URGENT' }).expect(204);
    const mine = (await w.as(w.http.get('/v1/me/tickets'), await w.customer()).expect(200)).body;
    expect(JSON.stringify([await view(ticketId, await w.customer()), mine])).not.toMatch(/priority|URGENT/i);
  });

  // ADR-0062 §2: every agent with a role in the product sets the priority, whatever their team.
  it('lets a supervisor outside the owner team and an agent of another team of the product set it', async () => {
    const ticketId = await open();
    await setPriority(w.agent(w.sam), ticketId, { priority: 'URGENT' }).expect(204);
    expect(await view(ticketId)).toMatchObject({ priority: 'URGENT' });
    await setPriority(w.agent(w.grace), ticketId, { priority: 'LOW' }).expect(204);
    expect(await view(ticketId)).toMatchObject({ priority: 'LOW' });
  });

  it('answers 404 to whoever does not see the ticket, 401 to a customer or an API key', async () => {
    const ticketId = await open();
    await setPriority(w.agent(w.bob), ticketId, { priority: 'HIGH' }).expect(404);
    await setPriority(await w.customer(), ticketId, { priority: 'HIGH' }).expect(401);
    await setPriority(w.service(w.serviceKeyA), ticketId, { priority: 'HIGH' }).expect(401);
    expect(await view(ticketId)).toMatchObject({ priority: 'NORMAL' });
  });

  it('answers 422 to a priority that is not in the fixed set, to null, to nothing and to anything next to it', async () => {
    const ticketId = await open();
    for (const body of [{}, { priority: 'CRITICAL' }, { priority: 'high' }, { priority: null }, { priority: 'HIGH', priorityRank: 0 }]) {
      expect(w.problem(await setPriority(w.agent(w.ada), ticketId, body).expect(422)).code).toBe('VALIDATION_FAILED');
    }
    expect(await view(ticketId)).toMatchObject({ priority: 'NORMAL' });
  });

  it('answers 409 TICKET_NOT_MODIFIABLE for a discarded ticket, as for its subject', async () => {
    const ticketId = await open();
    const ada: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) };
    await w.app.get(DiscardTicket).execute({ actor: ada, ticketId, reason: 'SPAM' });
    expect(w.problem(await setPriority(w.agent(w.ada), ticketId, { priority: 'HIGH' }).expect(409)).code).toBe('TICKET_NOT_MODIFIABLE');
  });
});

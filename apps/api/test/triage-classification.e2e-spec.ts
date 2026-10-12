import { triagedTicketSchema, triageTicketViewSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { SECRET_EMAIL, ticketingWorld } from './support/ticketing-world.js';
import { seedTriageTicket } from './support/triage-seed.mjs';

/**
 * Classifying a ticket in triage through the real wiring (ADR-0018, `TriageTicket`): an agent with a team (Ada, of product A's help desk, ADR-0051) sends it to product B,
 * where she has no role. It leaves the queue, becomes B's with B's help desk and default NEW status, keeps its TRI- number, and Ada no longer sees it; B's agent does.
 */
describe('classifying a triage ticket through the app', () => {
  const w = ticketingWorld();
  const seed = () => seedTriageTicket(w.connection.db as NonNullable<typeof w.connection.db>, { email: SECRET_EMAIL });

  it('sends it to any product: B\'s help desk owns it in B\'s NEW status, it keeps TRI-n, leaves the queue and the audit trail keeps ids only', async () => {
    const ticket = await seed();
    const { version } = triageTicketViewSchema.parse((await w.as(w.http.get(`/v1/triage/tickets/${ticket.id}`), w.agent(w.ada)).expect(200)).body);
    const res = await w.as(w.http.post(`/v1/triage/tickets/${ticket.id}/classification`), w.agent(w.ada)).send({ productId: w.productB, expectedVersion: version }).expect(200);
    const triaged = triagedTicketSchema.parse(res.body);
    const [helpDeskB] = await w.teamIdsOf(w.bob);
    expect(triaged).toMatchObject({ id: ticket.id, productId: w.productB, ownerTeamId: helpDeskB, statusCategory: 'NEW' });

    expect((await w.as(w.http.get('/v1/triage'), w.agent(w.ada)).expect(200)).body).toMatchObject({ pending: 0 });
    await w.as(w.http.get(`/v1/triage/tickets/${ticket.id}`), w.agent(w.ada)).expect(404); // no longer in triage
    await w.as(w.http.get(`/v1/tickets/${ticket.id}`), w.agent(w.ada)).expect(404); // not hers: she is no member of B
    const asBob = (await w.as(w.http.get(`/v1/tickets/${ticket.id}`), w.agent(w.bob)).expect(200)).body as Record<string, unknown>;
    expect(asBob).toMatchObject({ number: ticket.number, productId: w.productB, ownerTeamId: helpDeskB, statusId: triaged.statusId, statusCategory: 'NEW', assigneeId: null });
    // Golden rule 1 now holds through the owner help desk: B's agent can answer the customer, nothing was sent at classification (ADR-0050).
    expect(await w.count('scheduled_tasks')).toBe(0);

    await w.dispatcher.drain();
    const trail = await w.audit.listByAggregate('Ticket', ticket.id);
    expect(trail.map((e) => [e.eventType, e.actor])).toEqual([['ticketing.ticket-triaged', { type: 'AGENT', id: w.ada }]]);
    expect(trail[0]?.facts).toEqual({ ticketId: ticket.id, productId: w.productB, ownerTeamId: helpDeskB, statusId: triaged.statusId });
    const everything = JSON.stringify([await w.connection.collection('outbox').find({}).toArray(), await w.connection.collection('audit_entries').find({}).toArray()]);
    for (const secret of [SECRET_EMAIL, ticket.number]) expect(everything, secret).not.toContain(secret);
  });

  it('answers the same for the same product again; another product is 409 TICKET_NOT_IN_TRIAGE; a stale version is 409 CONCURRENT_MODIFICATION', async () => {
    const ticket = await seed();
    const stale = await seed();
    expect(w.problem(await w.as(w.http.post(`/v1/triage/tickets/${stale.id}/classification`), w.agent(w.ada)).send({ productId: w.productB, expectedVersion: 7 }).expect(409)).code).toBe('CONCURRENT_MODIFICATION');
    await w.as(w.http.post(`/v1/triage/tickets/${ticket.id}/classification`), w.agent(w.ada)).send({ productId: w.productB }).expect(200);
    await w.as(w.http.post(`/v1/triage/tickets/${ticket.id}/classification`), w.agent(w.ada)).send({ productId: w.productB }).expect(200);
    expect(w.problem(await w.as(w.http.post(`/v1/triage/tickets/${ticket.id}/classification`), w.agent(w.ada)).send({ productId: w.productA }).expect(409)).code).toBe('TICKET_NOT_IN_TRIAGE');
    expect(await w.count('outbox', { type: 'ticketing.ticket-triaged' })).toBe(1);
  });

  it('refuses a product that takes no tickets (409), a body that is not the contract (422), and an agent in no team (404)', async () => {
    const ticket = await seed();
    expect(w.problem(await w.as(w.http.post(`/v1/triage/tickets/${ticket.id}/classification`), w.agent(w.ada)).send({ productId: w.productEmpty }).expect(409)).code).toBe('PRODUCT_NOT_ACCEPTING_TICKETS');
    await w.as(w.http.post(`/v1/triage/tickets/${ticket.id}/classification`), w.agent(w.ada)).send({ productId: w.productB, number: 'BBB-1' }).expect(422);
    for (const agentId of [w.sam, w.root]) await w.as(w.http.post(`/v1/triage/tickets/${ticket.id}/classification`), w.agent(agentId)).send({ productId: w.productB }).expect(404);
    expect((await w.stored(ticket.id))?.['state']).toBe('PENDING_TRIAGE');
  });

  // Review R3-idempotent-retry-500: a double click or a retry must get the same successful answer, never a 409 of the race nor a 500.
  it('answers a double click, and a retry after the product team discarded it, with the same success', async () => {
    const ticket = await seed();
    const classify = () => w.as(w.http.post(`/v1/triage/tickets/${ticket.id}/classification`), w.agent(w.ada)).send({ productId: w.productB });
    const [first, second] = await Promise.all([classify(), classify()]);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(second.body).toEqual(first.body);
    expect(await w.count('outbox', { type: 'ticketing.ticket-triaged' })).toBe(1);

    await w.as(w.http.post(`/v1/tickets/${ticket.id}/discard`), w.agent(w.bob)).send({ reason: 'SPAM' }).expect(200);
    const retried = await classify();
    expect(retried.status).toBe(200);
    expect(retried.body).toEqual(first.body); // the product, its help desk and the NEW status it went to
  });
});

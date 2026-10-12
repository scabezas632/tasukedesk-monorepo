import { triageProductListSchema, triageSummarySchema, triageTicketListSchema, triageTicketViewSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { admin, SECRET_EMAIL, ticketingWorld } from './support/ticketing-world.js';
import { expectOk } from './support/result.js';
import { seedTriageTicket } from './support/triage-seed.mjs';

/**
 * The triage queue through the real wiring (ADR-0018 as modified by ADR-0051): every agent who belongs to a team reads the tickets that have no product, whatever the
 * product of the team (Ada of A's help desk, Grace of A's specialists, Bob of B's help desk); an agent in no team (the supervisor Sam, the administrator) does not.
 */
describe('the triage queue through the app', () => {
  const w = ticketingWorld();
  const seed = (input: Parameters<typeof seedTriageTicket>[1] = {}) => seedTriageTicket(w.connection.db as NonNullable<typeof w.connection.db>, { email: SECRET_EMAIL, ...input });

  it('lets an agent with a team see the queue in the triage order, each ticket, and the products it can go to; never an address', async () => {
    const normal = await seed({ at: new Date(w.clock.now().getTime() - 60_000) });
    const urgent = await seed({ priority: 'URGENT' });
    const summary = triageSummarySchema.parse((await w.as(w.http.get('/v1/triage'), w.agent(w.ada)).expect(200)).body);
    expect(summary).toEqual({ member: true, pending: 2 });

    const page = await w.as(w.http.get('/v1/triage/tickets?limit=1'), w.agent(w.ada)).expect(200);
    const first = triageTicketListSchema.parse(page.body);
    expect(first.items.map((row) => row.number)).toEqual([urgent.number]);
    const second = triageTicketListSchema.parse((await w.as(w.http.get(`/v1/triage/tickets?limit=1&cursor=${first.nextCursor as string}`), w.agent(w.ada)).expect(200)).body);
    expect(second).toMatchObject({ items: [{ id: normal.id, number: normal.number, source: 'EMAIL' }], nextCursor: null });

    const view = triageTicketViewSchema.parse((await w.as(w.http.get(`/v1/triage/tickets/${normal.id}`), w.agent(w.ada)).expect(200)).body);
    expect(view).toMatchObject({ id: normal.id, number: normal.number, discard: null, messages: [{ visibility: 'PUBLIC', author: { type: 'CONTACT' } }] });
    const products = triageProductListSchema.parse((await w.as(w.http.get('/v1/triage/products'), w.agent(w.ada)).expect(200)).body);
    expect(products.items.map((p) => p.prefix)).toEqual(['AAA', 'BBB']); // the empty product takes no tickets

    expect(JSON.stringify([page.body, view])).not.toContain(SECRET_EMAIL);
  });

  it('lets every agent with a team in, whatever its product, and keeps the agents in no team out, the administrator included; a triage ticket is no product ticket', async () => {
    const ticket = await seed();
    for (const agentId of [w.grace, w.bob]) {
      expect((await w.as(w.http.get('/v1/triage'), w.agent(agentId)).expect(200)).body).toEqual({ member: true, pending: 1 });
      await w.as(w.http.get(`/v1/triage/tickets/${ticket.id}`), w.agent(agentId)).expect(200);
    }
    expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true }));
    for (const agentId of [w.sam, w.root]) {
      expect((await w.as(w.http.get('/v1/triage'), w.agent(agentId)).expect(200)).body).toEqual({ member: false, pending: null });
      expect(w.problem(await w.as(w.http.get('/v1/triage/tickets'), w.agent(agentId)).expect(403)).code).toBe('TRIAGE_NOT_ALLOWED');
      expect(w.problem(await w.as(w.http.get('/v1/triage/products'), w.agent(agentId)).expect(403)).code).toBe('TRIAGE_NOT_ALLOWED');
      expect(w.problem(await w.as(w.http.get(`/v1/triage/tickets/${ticket.id}`), w.agent(agentId)).expect(404)).code).toBe('TICKET_NOT_FOUND');
    }
    // A ticket without a product is in no product: the agents' list and their view of a ticket do not show it, not even to the triage team.
    await w.as(w.http.get(`/v1/tickets/${ticket.id}`), w.agent(w.ada)).expect(404);
    const listed = (await w.as(w.http.get('/v1/tickets'), w.agent(w.ada)).expect(200)).body as { items: unknown[] };
    expect(listed.items).toEqual([]);
    await w.http.get('/v1/triage/tickets').expect(401);
  });

  it('refuses a page size out of range, a filter it does not have and a cursor it did not make (422)', async () => {
    await w.as(w.http.get('/v1/triage/tickets?limit=0'), w.agent(w.ada)).expect(422);
    await w.as(w.http.get('/v1/triage/tickets?productId=x'), w.agent(w.ada)).expect(422);
    expect(w.problem(await w.as(w.http.get('/v1/triage/tickets?cursor=garbage'), w.agent(w.ada)).expect(422)).code).toBe('INVALID_TICKET_QUERY');
  });
});

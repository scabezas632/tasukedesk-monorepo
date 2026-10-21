import { randomUUID } from 'node:crypto';
import { relatedTicketListSchema, ticketActivityPageSchema, ticketsRelatedSchema, ticketsUnrelatedSchema } from '@tasuke/contracts';
import type request from 'supertest';
import { describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { AddTeamMember } from '../src/products/application/add-team-member.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { MAX_RELATED_TICKETS, TicketRelation } from '../src/ticketing/domain/ticket-relation.js';
import type { TicketRelationRepository } from '../src/ticketing/domain/ticket-relation.repository.js';
import { TICKET_RELATION_REPOSITORY } from '../src/ticketing/ticketing.tokens.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { helpDeskOf } from './support/help-desk.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { admin, adminOf, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, UNKNOWN, ticketingWorld } from './support/ticketing-world.js';

/**
 * Related tickets through the real wiring (ADR-0076 §1): the three endpoints, the `ticket_relations` store, the outbox events, the history of both tickets and the
 * Problem Details of every refusal. No answer and no event carries the customer's contact (golden rule 7).
 */
describe('relating tickets through the app (ADR-0076 §1)', () => {
  const w = ticketingWorld();

  const openTicket = async (product: 'A' | 'B' = 'A'): Promise<string> => {
    const customer = product === 'A' ? await w.customer() : await w.customer({}, w.productB, 'B');
    return ((await w.as(w.http.post('/v1/tickets'), customer).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  };
  const relate = (ticketId: string, relatedTicketId: unknown, who = w.agent(w.ada)): request.Test => w.as(w.http.post(`/v1/tickets/${ticketId}/related-tickets`), who).send({ relatedTicketId });
  const unrelate = (ticketId: string, relatedTicketId: string, who = w.agent(w.ada)): request.Test => w.as(w.http.delete(`/v1/tickets/${ticketId}/related-tickets/${relatedTicketId}`), who);
  const related = (ticketId: string, who = w.agent(w.ada)): request.Test => w.as(w.http.get(`/v1/tickets/${ticketId}/related-tickets`), who);
  const events = async (type: string) => w.connection.collection('outbox').find({ type }, { sort: { occurredAt: 1 } }).toArray();
  const expectNoContact = (res: request.Response): void => {
    expect(JSON.stringify(res.body)).not.toMatch(new RegExp(`${SECRET_EMAIL}|${SECRET_NAME}|\\+56 9 8765 4321|4242`));
  };

  it('relates two tickets, lists them from either side, and a repeated relate changes nothing', async () => {
    const [main, other] = [await openTicket(), await openTicket()];

    const made = await relate(main, other).expect(200);
    expect(ticketsRelatedSchema.parse(made.body)).toEqual({ ticketId: main, relatedTicketId: other, related: true });
    expectNoContact(made);
    const [event] = await events('ticketing.tickets-related');
    expect(event?.['payload']).toEqual({ ticketId: main, relatedTicketId: other, productId: w.productA });

    const fromMain = relatedTicketListSchema.parse((await related(main).expect(200)).body);
    expect(fromMain.items.map((item) => item.id)).toEqual([other]);
    expect(fromMain.items[0]).toMatchObject({ statusCategory: 'NEW', discard: null, assigneeId: null });
    const fromOther = await related(other).expect(200);
    expect(relatedTicketListSchema.parse(fromOther.body).items.map((item) => item.id)).toEqual([main]);
    expectNoContact(fromOther);

    expect((await relate(other, main).expect(200)).body).toEqual({ ticketId: other, relatedTicketId: main, related: false });
    expect(await events('ticketing.tickets-related')).toHaveLength(1);
  });

  it('unrelates a pair, answers success for one not related, and writes the fact on the history of both tickets', async () => {
    const [main, other] = [await openTicket(), await openTicket()];
    await relate(main, other).expect(200);

    const undone = await unrelate(other, main).expect(200);
    expect(ticketsUnrelatedSchema.parse(undone.body)).toEqual({ ticketId: other, relatedTicketId: main, unrelated: true });
    expect(relatedTicketListSchema.parse((await related(main).expect(200)).body).items).toEqual([]);
    expect((await unrelate(other, main).expect(200)).body).toEqual({ ticketId: other, relatedTicketId: main, unrelated: false });
    expect(await events('ticketing.tickets-unrelated')).toHaveLength(1);

    await w.dispatcher.drain();
    const factsOf = async (ticketId: string) =>
      ticketActivityPageSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), w.agent(w.ada)).expect(200)).body).items.filter((item) => item.type === 'TICKET_RELATED' || item.type === 'TICKET_UNRELATED');
    expect((await factsOf(main)).map((item) => [item.type, 'relatedTicketId' in item ? item.relatedTicketId : null])).toEqual([['TICKET_UNRELATED', other], ['TICKET_RELATED', other]]);
    expect((await factsOf(other)).map((item) => [item.type, 'relatedTicketId' in item ? item.relatedTicketId : null])).toEqual([['TICKET_UNRELATED', main], ['TICKET_RELATED', main]]);
  });

  it('keeps a relation when a ticket is discarded, and refuses a new one with it (409 DISCARDED); a ticket is never related with itself', async () => {
    const [main, kept, discarded] = [await openTicket(), await openTicket(), await openTicket()];
    await relate(main, kept).expect(200);
    await w.as(w.http.post(`/v1/tickets/${kept}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(200);
    await w.as(w.http.post(`/v1/tickets/${discarded}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(200);

    const list = relatedTicketListSchema.parse((await related(main).expect(200)).body);
    expect(list.items.map((item) => [item.id, item.discard?.reason])).toEqual([[kept, 'SPAM']]);
    const refused = await relate(main, discarded).expect(409);
    expect(w.problem(refused)).toMatchObject({ status: 409, code: 'TICKET_NOT_RELATABLE', field: 'relatedTicketId', reason: 'DISCARDED' });
    expect(refused.headers['content-type']).toContain('application/problem+json');
    expectNoContact(refused);
    expect(w.problem(await relate(main, main).expect(409))).toMatchObject({ code: 'TICKET_NOT_RELATABLE', reason: 'SAME_TICKET' });
  });

  it('answers every refusal with a problem: 404 to who does not see, 403 to who sees and is not the help desk, 422 for a body that is not a ticket id', async () => {
    const [main, other] = [await openTicket(), await openTicket()];

    expect(w.problem(await relate(main, other, w.agent(w.bob)).expect(404))).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    expect(w.problem(await relate(main, UNKNOWN).expect(404))).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    expect(w.problem(await relate('not-an-id', other).expect(404))).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    expect(w.problem(await unrelate(main, 'not-an-id').expect(404))).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    expect(w.problem(await related(main, w.agent(w.bob)).expect(404))).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    // The product's supervisor and a specialist see the tickets and are not their help desk: 403, and the related list is not theirs either.
    for (const agentId of [w.sam, w.grace]) {
      expect(w.problem(await relate(main, other, w.agent(agentId)).expect(403))).toMatchObject({ code: 'TICKET_RELATION_NOT_ALLOWED' });
      expect(w.problem(await unrelate(main, other, w.agent(agentId)).expect(403))).toMatchObject({ code: 'TICKET_RELATION_NOT_ALLOWED' });
      expect(w.problem(await related(main, w.agent(agentId)).expect(403))).toMatchObject({ code: 'TICKET_RELATION_NOT_ALLOWED' });
    }
    expect(w.problem(await relate(main, 'IBU-2').expect(422))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(w.problem(await w.as(w.http.post(`/v1/tickets/${main}/related-tickets`), w.agent(w.ada)).send({ relatedTicketId: other, productId: w.productA }).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED' });
    await w.http.post(`/v1/tickets/${main}/related-tickets`).send({ relatedTicketId: other }).expect(401);
    await w.http.get(`/v1/tickets/${main}/related-tickets`).expect(401);
    await w.http.delete(`/v1/tickets/${main}/related-tickets/${other}`).expect(401);
    expect(await events('ticketing.tickets-related')).toEqual([]);
  });

  it('answers 409 OTHER_PRODUCT for tickets of two products, even to an agent of both help desks', async () => {
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: w.ada, productId: w.productB, role: 'AGENT' }));
    expectOk(await w.app.get(AddTeamMember).execute({ actor: adminOf(w.productB), teamId: await helpDeskOf(w.app, w.productB), agentId: w.ada }));
    const [main, foreign] = [await openTicket(), await openTicket('B')];
    const refused = await relate(main, foreign).expect(409);
    expect(w.problem(refused)).toMatchObject({ code: 'TICKET_NOT_RELATABLE', field: 'relatedTicketId', reason: 'OTHER_PRODUCT' });
    expectNoContact(refused);
  });

  it(`answers 409 RELATION_LIMIT_REACHED once a ticket has ${MAX_RELATED_TICKETS} related tickets`, async () => {
    const [full, other] = [await openTicket(), await openTicket()];
    const repository = w.app.get<TicketRelationRepository>(TICKET_RELATION_REPOSITORY);
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
    for (let n = 0; n < MAX_RELATED_TICKETS; n += 1) {
      const made = expectOk(TicketRelation.relate({ ticketId: full, relatedTicketId: randomUUID(), productId: w.productA }, { ...ctx, nextId: () => randomUUID() }));
      expectOk(await repository.add(made));
    }
    expect(w.problem(await relate(other, full).expect(409))).toMatchObject({ code: 'RELATION_LIMIT_REACHED' });
    expect(w.problem(await relate(full, other).expect(409))).toMatchObject({ code: 'RELATION_LIMIT_REACHED' });
  });
});

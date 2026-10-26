import { escalationSchema, escalationTicketLinkedSchema, escalationTicketUnlinkedSchema } from '@tasuke/contracts';
import type request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AddTeamMember } from '../src/products/application/add-team-member.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { helpDeskOf } from './support/help-desk.js';
import { expectOk } from './support/result.js';
import { admin, adminOf, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, UNKNOWN, ticketingWorld } from './support/ticketing-world.js';

/**
 * Linking several tickets to one escalation through the real wiring (ADR-0066 §6): the two endpoints, the Mongo stores, the ticket's synchronization in the
 * same transaction and the Problem Details of every refusal. No answer and no event carries the customer's contact (golden rule 7).
 */
describe('linking tickets to an escalation through the app (ADR-0066)', () => {
  const w = ticketingWorld();

  const openTicket = async (product: 'A' | 'B' = 'A'): Promise<string> => {
    const customer = product === 'A' ? await w.customer() : await w.customer({}, w.productB, 'B');
    return ((await w.as(w.http.post('/v1/tickets'), customer).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  };
  const statuses = async () => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const role = (syncRole: string) => catalog.statuses.find((s) => s.syncRole === syncRole)?.id as string;
    const category = (name: string) => catalog.statuses.find((s) => s.category === name)?.id as string;
    return { REOPEN: role('REOPEN'), REVIEW: role('INTERNAL_REVIEW'), SOLVED: category('SOLVED') };
  };
  const escalate = async (ticketId: string): Promise<string> => {
    const teamId = (await w.teamIdsOf(w.grace))[0] as string;
    const created = await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId, reason: 'Duplicated charge', summary: 'Canary summary' }).expect(201);
    return (created.body as { escalationId: string }).escalationId;
  };
  const link = (escalationId: string, ticketId: unknown, who = w.agent(w.ada)): request.Test => w.as(w.http.post(`/v1/escalations/${escalationId}/tickets`), who).send({ ticketId });
  const unlink = (escalationId: string, ticketId: string, who = w.agent(w.ada)): request.Test => w.as(w.http.delete(`/v1/escalations/${escalationId}/tickets/${ticketId}`), who);
  const statusOf = async (ticketId: string) => (await w.stored(ticketId))?.['statusId'] as unknown;
  const view = async (escalationId: string) => escalationSchema.parse((await w.as(w.http.get(`/v1/escalations/${escalationId}`), w.agent(w.ada)).expect(200)).body);
  const events = async (type: string) => w.connection.collection('outbox').find({ type }, { sort: { aggregateVersion: 1 } }).toArray();
  /** Golden rule 7: what a refusal or an answer says never names the customer. */
  const expectNoContact = (res: request.Response): void => {
    expect(JSON.stringify(res.body)).not.toMatch(new RegExp(`${SECRET_EMAIL}|${SECRET_NAME}|\\+56 9 8765 4321|4242`));
  };

  it('links a second ticket: it moves to internal review, the escalation lists both, and a repeated link changes nothing', async () => {
    const [origin, other, status] = [await openTicket(), await openTicket(), await statuses()];
    const id = await escalate(origin);

    const linked = await link(id, other).expect(200);
    expect(escalationTicketLinkedSchema.parse(linked.body)).toEqual({ escalationId: id, ticketId: other, linked: true });
    expectNoContact(linked);
    expect(await statusOf(other)).toEqual(toBinary(status.REVIEW));
    expect(await view(id)).toMatchObject({ ticketIds: [origin, other], originTicketId: origin });
    // ADR-0053, ADR-0085 §9: the linked ticket opened its own window, announced for its pre-created rule; no old notice is scheduled any more
    expect(await w.count('outbox', { type: 'ticketing.escalation-window-opened', 'payload.ticketId': other })).toBe(1);
    expect(await w.count('scheduled_tasks', { type: 'ticketing.send-system-notice', 'payload.ticketId': other })).toBe(0);
    const [event] = await events('escalations.ticket-linked');
    expect(event?.['payload']).toEqual({ escalationId: id, productId: w.productA, ticketId: other, windowKey: id, teamId: (await w.teamIdsOf(w.grace))[0] });

    expect((await link(id, other).expect(200)).body).toEqual({ escalationId: id, ticketId: other, linked: false });
    expect(await events('escalations.ticket-linked')).toHaveLength(1);
  });

  it('unlinks a linked ticket back to the REOPEN status, answers success for one not linked, and never unlinks the origin', async () => {
    const [origin, other, status] = [await openTicket(), await openTicket(), await statuses()];
    const id = await escalate(origin);
    await link(id, other).expect(200);

    const unlinked = await unlink(id, other).expect(200);
    expect(escalationTicketUnlinkedSchema.parse(unlinked.body)).toEqual({ escalationId: id, ticketId: other, unlinked: true });
    expect(await statusOf(other)).toEqual(toBinary(status.REOPEN));
    expect((await view(id)).ticketIds).toEqual([origin]);
    expect((await events('escalations.ticket-unlinked')).map((row) => row['payload'] as unknown)).toEqual([{ escalationId: id, productId: w.productA, ticketId: other, windowKey: id, teamId: (await w.teamIdsOf(w.grace))[0] }]);

    expect((await unlink(id, other).expect(200)).body).toEqual({ escalationId: id, ticketId: other, unlinked: false });
    expect(await events('escalations.ticket-unlinked')).toHaveLength(1);

    const refused = await unlink(id, origin).expect(409);
    expect(w.problem(refused)).toMatchObject({ status: 409, code: 'TICKET_NOT_UNLINKABLE', field: 'ticketId', reason: 'ORIGIN' });
    expect(refused.headers['content-type']).toContain('application/problem+json');
    expectNoContact(refused);
    expect(await statusOf(origin)).toEqual(toBinary(status.REVIEW));
  });

  it('answers every refusal with a problem: 404 to who does not see, 403 to who sees and is not the help desk, 422 for a body that is not a ticket id', async () => {
    const [origin, other] = [await openTicket(), await openTicket()];
    const id = await escalate(origin);

    expect(w.problem(await link(id, other, w.agent(w.bob)).expect(404))).toMatchObject({ code: 'ESCALATION_NOT_FOUND' });
    expect(w.problem(await link(UNKNOWN, other).expect(404))).toMatchObject({ code: 'ESCALATION_NOT_FOUND' });
    expect(w.problem(await link('not-an-id', other).expect(404))).toMatchObject({ code: 'ESCALATION_NOT_FOUND' });
    expect(w.problem(await link(id, UNKNOWN).expect(404))).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    expect(w.problem(await unlink(id, 'not-an-id').expect(404))).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    // The product's supervisor sees both and is not the help desk: 403. The target team proposes a link in a note (docs/04): it reads the escalation, but
    // does not see its tickets as ticketing's rule does (as when escalating), so it is told the ticket does not exist.
    expect(w.problem(await link(id, other, w.agent(w.sam)).expect(403))).toMatchObject({ code: 'ESCALATION_ACTION_NOT_ALLOWED' });
    expect(w.problem(await unlink(id, origin, w.agent(w.sam)).expect(403))).toMatchObject({ code: 'ESCALATION_ACTION_NOT_ALLOWED' });
    expect(w.problem(await link(id, other, w.agent(w.grace)).expect(404))).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    expect(w.problem(await unlink(id, origin, w.agent(w.grace)).expect(404))).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    expect(w.problem(await link(id, 'IBU-2').expect(422))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(w.problem(await w.as(w.http.post(`/v1/escalations/${id}/tickets`), w.agent(w.ada)).send({ ticketId: other, productId: w.productA }).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED' });
    await w.http.post(`/v1/escalations/${id}/tickets`).send({ ticketId: other }).expect(401);
    await w.http.delete(`/v1/escalations/${id}/tickets/${other}`).expect(401);
    expect(await events('escalations.ticket-linked')).toEqual([]);
  });

  it('answers 409 TICKET_NOT_LINKABLE with the reason for a SOLVED ticket and for a ticket of another product, and 409 once the escalation is closed', async () => {
    const [origin, solved, other, status] = [await openTicket(), await openTicket(), await openTicket(), await statuses()];
    const id = await escalate(origin);
    await w.as(w.http.post(`/v1/tickets/${solved}/transitions`), w.agent(w.ada)).send({ statusId: status.REOPEN }).expect(200);
    await w.as(w.http.post(`/v1/tickets/${solved}/transitions`), w.agent(w.ada)).send({ statusId: status.SOLVED }).expect(200);
    const refused = await link(id, solved).expect(409);
    expect(w.problem(refused)).toMatchObject({ status: 409, code: 'TICKET_NOT_LINKABLE', field: 'ticketId', reason: 'SOLVED' });
    expectNoContact(refused);

    // Ada is of the help desks of both products, so she sees the ticket of product B: the product rule answers, never a 404.
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: w.ada, productId: w.productB, role: 'AGENT' }));
    expectOk(await w.app.get(AddTeamMember).execute({ actor: adminOf(w.productB), teamId: await helpDeskOf(w.app, w.productB), agentId: w.ada }));
    const foreign = await openTicket('B');
    const otherProduct = await link(id, foreign).expect(409);
    expect(w.problem(otherProduct)).toMatchObject({ code: 'TICKET_NOT_LINKABLE', field: 'ticketId', reason: 'OTHER_PRODUCT' });
    expectNoContact(otherProduct);

    await w.as(w.http.post(`/v1/escalations/${id}/return`), w.agent(w.grace)).send({ reason: 'Not ours' }).expect(200);
    expect(w.problem(await link(id, other).expect(409))).toMatchObject({ code: 'INVALID_ESCALATION_TRANSITION' });
    expect(w.problem(await unlink(id, origin).expect(409))).toMatchObject({ code: 'INVALID_ESCALATION_TRANSITION' });
    expect(await events('escalations.ticket-linked')).toEqual([]);
  });

  it('settles two simultaneous links of different tickets on one escalation: each one is either persisted or refused as a concurrent modification', async () => {
    const [origin, first, second] = [await openTicket(), await openTicket(), await openTicket()];
    const id = await escalate(origin);

    const answers = await Promise.all([link(id, first), link(id, second)]);

    const persisted = [first, second].filter((_, index) => answers[index]?.status === 200);
    for (const answer of answers) {
      if (answer.status === 200) continue;
      expect(answer.status).toBe(409);
      expect(w.problem(answer)).toMatchObject({ code: 'CONCURRENT_MODIFICATION' });
    }
    expect(persisted.length).toBeGreaterThan(0);
    expect((await view(id)).ticketIds.toSorted()).toEqual([origin, ...persisted].toSorted());
    expect(await events('escalations.ticket-linked')).toHaveLength(persisted.length);
  });
});

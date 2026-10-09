import { ticketTransitionSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { PublishWorkflowVersion } from '../src/products/application/publish-workflow-version.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import type { WorkflowRepository } from '../src/products/domain/workflow.repository.js';
import { STATUS_CATALOG_REPOSITORY, WORKFLOW_REPOSITORY } from '../src/products/products.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { InvalidTransitionError, TicketNotModifiableError, TransitionNotAllowedError } from '../src/ticketing/domain/ticketing.errors.js';
import { TransitionTicket } from '../src/ticketing/application/transition-ticket.js';
import { adminOf, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';
import { expectErr, expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/**
 * Moving a ticket along its workflow through the real wiring (docs/04, ADR-0027): the products context answers the edges of the
 * version the ticket runs on, the ticket and its event are written in one transaction, and the audit trail keeps ids and categories.
 */
describe('tickets through the app: transitions', () => {
  const w = ticketingWorld();

  const openTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const agentOf = async (agentId: string, role: 'AGENT' | 'SUPERVISOR', teamIds?: readonly string[]): Promise<ActorRef> => ({
    type: 'AGENT',
    tenantId: TEST_TENANT_ID,
    agentId,
    platformAdmin: false,
    memberships: [{ productId: w.productA, role }],
    teamIds: teamIds ?? (await w.teamIdsOf(agentId)),
  });
  const statuses = async () => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const of = (category: string, syncRole: string | null = null) => catalog.statuses.find((s) => s.category === category && s.syncRole === syncRole)?.id as string;
    return { NEW: of('NEW'), IN_PROGRESS: of('OPEN', 'REOPEN'), SOLVED: of('SOLVED'), CLOSED: of('CLOSED') };
  };
  const move = async (actor: ActorRef, ticketId: string, toStatusId: string) => w.app.get(TransitionTicket).execute({ actor, ticketId, toStatusId });

  it('walks a ticket along the default workflow of its product, one status at a time, saving each move with its event', async () => {
    const [ticketId, status] = [await openTicket(), await statuses()];
    const ada = await agentOf(w.ada, 'AGENT');
    expect(expectOk(await move(ada, ticketId, status.IN_PROGRESS))).toEqual({ statusId: status.IN_PROGRESS, statusCategory: 'OPEN' });
    expect(expectOk(await move(ada, ticketId, status.SOLVED))).toEqual({ statusId: status.SOLVED, statusCategory: 'SOLVED' }); // no escalation exists in Phase 1
    expect(expectOk(await move(ada, ticketId, status.CLOSED))).toEqual({ statusId: status.CLOSED, statusCategory: 'CLOSED' });
    expect(await w.stored(ticketId)).toMatchObject({ version: 4, statusCategory: 'CLOSED', workflowVersion: 1 }); // opened + three moves; the version of the flow never moved
    expect(expectErr(await move(ada, ticketId, status.IN_PROGRESS), TicketNotModifiableError).reason).toBe('CLOSED');
  });

  it('refuses what the workflow does not have, writing nothing', async () => {
    const [ticketId, status] = [await openTicket(), await statuses()];
    const before = await w.count('outbox', { type: 'ticketing.ticket-status-changed' });
    expect(expectErr(await move(await agentOf(w.ada, 'AGENT'), ticketId, status.CLOSED), InvalidTransitionError).reason).toBe('NOT_IN_WORKFLOW'); // NEW does not lead to CLOSED
    expect(await w.count('outbox', { type: 'ticketing.ticket-status-changed' })).toBe(before);
    expect(await w.stored(ticketId)).toMatchObject({ version: 1, statusCategory: 'NEW' });
  });

  // ADR-0027: every version is a document of its own and a ticket keeps the one it was opened on, whatever is published later.
  it('keeps a ticket on the version it was opened on, and puts the tickets opened afterwards on the new one with its conditions', async () => {
    const [oldTicket, status] = [await openTicket(), await statuses()];
    const published = await w.app.get(PublishWorkflowVersion).execute({
      actor: adminOf(w.productA),
      productId: w.productA,
      basedOnVersion: 1,
      transitions: [{ fromStatusId: status.NEW, toStatusId: status.IN_PROGRESS, conditions: { minimumRole: 'SUPERVISOR' } }],
    });
    expect(expectOk(published)).toEqual({ number: 2 });
    expect((await w.app.get<WorkflowRepository>(WORKFLOW_REPOSITORY).findCurrent(w.productA)).unwrap().number).toBe(2);
    const newTicket = await openTicket();
    expect(await w.stored(newTicket)).toMatchObject({ workflowVersion: 2 });

    const ada = await agentOf(w.ada, 'AGENT');
    expectOk(await move(ada, oldTicket, status.IN_PROGRESS)); // version 1: any agent
    expectErr(await move(ada, newTicket, status.IN_PROGRESS), TransitionNotAllowedError); // version 2: SUPERVISOR
    expectOk(await move(await agentOf(w.sam, 'SUPERVISOR', []), newTicket, status.IN_PROGRESS));
  });

  describe('POST /v1/tickets/:id/transitions', () => {
    const post = (ticketId: string, who: Record<string, string>, body: Record<string, unknown>) => w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), who).send(body);

    it('moves the ticket along its workflow: 200 with the status it is in and its category, and the agent view says so', async () => {
      const [ticketId, status] = [await openTicket(), await statuses()];
      const res = await post(ticketId, w.agent(w.ada), { statusId: status.IN_PROGRESS }).expect(200);
      expect(ticketTransitionSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({ statusId: status.IN_PROGRESS, statusCategory: 'OPEN' });
      expect((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body).toMatchObject({ statusId: status.IN_PROGRESS, statusCategory: 'OPEN' });
      expect(await w.stored(ticketId)).toMatchObject({ statusCategory: 'OPEN', version: 2 });
    });

    it('answers a transition the workflow does not have with a 409 that names no status, writing nothing', async () => {
      const [ticketId, status] = [await openTicket(), await statuses()];
      const res = await post(ticketId, w.agent(w.ada), { statusId: status.CLOSED }).expect(409);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_TRANSITION' });
      expect(JSON.stringify(res.body)).not.toContain(status.CLOSED);
      expect(await w.stored(ticketId)).toMatchObject({ version: 1, statusCategory: 'NEW' });
    });

    it('answers 403 when the conditions of the transition do not hold, and 404 to whoever does not see the ticket', async () => {
      const [ticketId, status] = [await openTicket(), await statuses()];
      await w.app.get(PublishWorkflowVersion).execute({ actor: adminOf(w.productA), productId: w.productA, basedOnVersion: 1, transitions: [{ fromStatusId: status.NEW, toStatusId: status.IN_PROGRESS, conditions: { minimumRole: 'SUPERVISOR' } }] });
      const onV2 = await openTicket();
      expect(w.problem(await post(onV2, w.agent(w.ada), { statusId: status.IN_PROGRESS }).expect(403)).code).toBe('TRANSITION_NOT_ALLOWED');
      await post(onV2, w.agent(w.sam), { statusId: status.IN_PROGRESS }).expect(200);
      for (const who of [w.grace, w.root, w.bob]) expect(w.problem(await post(ticketId, w.agent(who), { statusId: status.IN_PROGRESS }).expect(404)).code).toBe('TICKET_NOT_FOUND');
      await post(ticketId, await w.customer(), { statusId: status.IN_PROGRESS }).expect(401); // a customer token is not an agent's
    });

    // ADR-0017: the conditions of an edge all hold and no role skips one. The test above reaches the role; these are the other two, over HTTP.
    it('answers 403 for the other conditions of an edge, only the assignee and members of some teams, whatever the role, and 401 to a key and to no credentials', async () => {
      const status = await statuses();
      const [specialists] = await w.teamIdsOf(w.grace);
      expectOk(
        await w.app.get(PublishWorkflowVersion).execute({
          actor: adminOf(w.productA),
          productId: w.productA,
          basedOnVersion: 1,
          transitions: [
            { fromStatusId: status.NEW, toStatusId: status.IN_PROGRESS, conditions: { assigneeOnly: true } },
            { fromStatusId: status.IN_PROGRESS, toStatusId: status.SOLVED, conditions: { teamIds: [specialists as string] }, validators: ['NO_OPEN_ESCALATIONS'] },
          ],
        }),
      );
      const ticketId = await openTicket(); // on version 2
      const forbidden = async (who: string, to: string) => expect(w.problem(await post(ticketId, w.agent(who), { statusId: to }).expect(403)).code).toBe('TRANSITION_NOT_ALLOWED');

      await forbidden(w.ada, status.IN_PROGRESS); // only the assignee: nobody is yet
      await forbidden(w.sam, status.IN_PROGRESS); // and a SUPERVISOR is not the assignee
      await w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), w.agent(w.ada)).send({ agentId: w.ada }).expect(200);
      await post(ticketId, w.agent(w.ada), { statusId: status.IN_PROGRESS }).expect(200); // the assignee may

      await forbidden(w.ada, status.SOLVED); // members of the specialists team: the owner team's agent is not one
      await forbidden(w.sam, status.SOLVED); // and a SUPERVISOR in no team is not one either: no role skips a condition
      expect(await w.stored(ticketId)).toMatchObject({ statusCategory: 'OPEN' });
      await post(ticketId, w.service(w.serviceKeyA), { statusId: status.SOLVED }).expect(401);
      await w.http.post(`/v1/tickets/${ticketId}/transitions`).send({ statusId: status.SOLVED }).expect(401);
    });

    it('answers 409 for a CLOSED ticket, and 422 for a body that is not a status id or that carries more', async () => {
      const [ticketId, status] = [await openTicket(), await statuses()];
      expect(w.problem(await post(ticketId, w.agent(w.ada), { statusId: 'En progreso' }).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(w.problem(await post(ticketId, w.agent(w.ada), { statusId: status.IN_PROGRESS, teamId: status.NEW }).expect(422)).code).toBe('VALIDATION_FAILED');
      for (const to of [status.IN_PROGRESS, status.SOLVED, status.CLOSED]) await post(ticketId, w.agent(w.ada), { statusId: to }).expect(200);
      expect(w.problem(await post(ticketId, w.agent(w.ada), { statusId: status.IN_PROGRESS }).expect(409)).code).toBe('TICKET_NOT_MODIFIABLE');
    });
  });

  it('records ticket-status-changed with ids and categories, and the audit trail keeps them: no status name, no address, no number', async () => {
    const [ticketId, status] = [await openTicket(), await statuses()];
    expectOk(await move(await agentOf(w.ada, 'AGENT'), ticketId, status.IN_PROGRESS));
    await w.dispatcher.drain();
    const trail = (await w.audit.listByAggregate('Ticket', ticketId)).filter((e) => e.eventType === 'ticketing.ticket-status-changed');
    expect(trail.map((e) => [e.facts, e.actor.type])).toEqual([
      [{ ticketId, productId: w.productA, fromStatusId: status.NEW, toStatusId: status.IN_PROGRESS, from: 'NEW', to: 'OPEN' }, 'AGENT'],
    ]);
    const everything = JSON.stringify([await w.connection.collection('outbox').find({}).toArray(), await w.connection.collection('audit_entries').find({}).toArray()]);
    for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, 'AAA-1', 'En progreso', 'Nuevo']) expect(everything, secret).not.toContain(secret);
  });
});

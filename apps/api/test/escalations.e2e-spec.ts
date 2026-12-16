import { escalationQueueSchema, escalationSchema, escalationStateCountsSchema, ticketEscalationListSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { CreateTeam } from '../src/products/application/create-team.js';
import { expectOk } from './support/result.js';
import { adminOf, SECRET_BODY, SECRET_EMAIL, ticketingWorld } from './support/ticketing-world.js';

/**
 * Escalations through the real wiring (ADR-0055, docs/04): the use cases, the Mongo stores, the ticket's synchronization in the same transaction, the validator of
 * golden rule 6 over the real reader, the ADR-0053 notice and the Problem Details of every refusal.
 */
describe('escalations through the app', () => {
  const w = ticketingWorld();

  const openTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const statuses = async () => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const role = (syncRole: string) => catalog.statuses.find((s) => s.syncRole === syncRole)?.id as string;
    const category = (name: string) => catalog.statuses.find((s) => s.category === name)?.id as string;
    return { IN_PROGRESS: role('REOPEN'), REVIEW: role('INTERNAL_REVIEW'), PENDING: role('PENDING_COMMUNICATION'), ASKED: role('INFORMATION_REQUESTED'), SOLVED: category('SOLVED'), WAITING: category('WAITING_CUSTOMER') };
  };
  const specialists = async (): Promise<string> => (await w.teamIdsOf(w.grace))[0] as string;
  /** Escalates the ticket and checks the status of the answer (an async helper cannot hand back an unsent request: awaiting it sends it). */
  const escalate = async (ticketId: string, status: number, who = w.agent(w.ada), teamId?: string) =>
    w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), who).send({ teamId: teamId ?? (await specialists()), reason: 'Duplicated charge', summary: 'Canary summary: card 4242' }).expect(status);
  const act = (escalationId: string, action: string, who: Record<string, string>, body: Record<string, unknown> = {}) => w.as(w.http.post(`/v1/escalations/${escalationId}/${action}`), who).send(body);
  const statusOf = async (ticketId: string) => (await w.stored(ticketId))?.['statusId'] as unknown;

  it('walks an escalation from the help desk to the specialists and back, moving the ticket as the system (ADR-0055 §5)', async () => {
    const [ticketId, status] = [await openTicket(), await statuses()];
    const created = (await escalate(ticketId, 201)).body as { escalationId: string };
    const id = created.escalationId;
    expect(await statusOf(ticketId)).toEqual(toBinary(status.REVIEW));
    // ADR-0053 §7: the customer keeps reading «En curso» while the ticket is in internal review.
    expect((await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200)).body).toMatchObject({ viewer: 'CONTACT', statusCategory: 'OPEN' });
    // ADR-0053 §4-5, ADR-0085 §9: the window is announced, keyed by the escalation that opened it, for the pre-created rule; no old notice is scheduled.
    expect(await w.count('outbox', { type: 'ticketing.escalation-window-opened', 'payload.escalationId': id })).toBe(1);
    expect(await w.count('scheduled_tasks', { type: 'ticketing.send-system-notice', 'payload.windowKey': id })).toBe(0);

    expect((await act(id, 'take', w.agent(w.grace)).expect(200)).body).toEqual({ escalationId: id, state: 'IN_PROGRESS' });
    expect((await act(id, 'request-information', w.agent(w.grace), { question: 'Which card?' }).expect(200)).body).toMatchObject({ escalationId: id, state: 'AWAITING_INFORMATION' });
    await w.dispatcher.drain();
    expect(await statusOf(ticketId)).toEqual(toBinary(status.ASKED)); // ADR-0125 §3: the help desk's turn
    await act(id, 'provide-information', w.agent(w.ada), { answer: 'The Visa' }).expect(200);
    await w.dispatcher.drain();
    expect(await statusOf(ticketId)).toEqual(toBinary(status.REVIEW)); // and back to the specialists
    await act(id, 'notes', w.agent(w.grace), { body: 'Refund requested' }).expect(201);
    await act(id, 'notes', w.agent(w.ada), { body: 'Customer confirmed' }).expect(201); // ADR-0056 §1: the help desk adds notes too
    expect((await act(id, 'resolve', w.agent(w.grace), { resolution: 'Refunded' }).expect(200)).body).toEqual({ escalationId: id, state: 'RESOLVED' });
    expect(await statusOf(ticketId)).toEqual(toBinary(status.PENDING));
    expect((await act(id, 'notes', w.agent(w.ada), { body: 'Too late' }).expect(409)).body).toMatchObject({ code: 'INVALID_ESCALATION_TRANSITION' }); // closed: no notes

    const view = escalationSchema.parse((await w.as(w.http.get(`/v1/escalations/${id}`), w.agent(w.ada)).expect(200)).body);
    expect(view).toMatchObject({ state: 'RESOLVED', ticketIds: [ticketId], reason: 'Duplicated charge', closure: { kind: 'RESOLVED', text: 'Refunded', by: w.grace } });
    expect(view.informationRequests).toMatchObject([{ question: 'Which card?', answer: 'The Visa', askedBy: w.grace, answeredBy: w.ada }]);

    // The moves of the ticket are the system's, recorded like any change of status; the escalation's events carry no text (golden rule 7).
    const moves = await w.connection.collection('outbox').find({ type: 'ticketing.ticket-status-changed', aggregateId: toBinary(ticketId) }).toArray();
    expect(moves.map((row) => row['actor'] as unknown)).toEqual(Array.from({ length: 4 }, () => ({ type: 'SYSTEM', id: 'escalation-sync' })));
    // In the order they were written: an aggregate's version orders its events, whatever order the store reads them in.
    const events = await w.connection.collection('outbox').find({ aggregateType: 'Escalation' }, { sort: { aggregateVersion: 1 } }).toArray();
    expect(events.map((row) => row['type'] as unknown)).toEqual(['escalations.escalation-opened', 'escalations.escalation-taken', 'escalations.information-requested', 'escalations.information-provided', 'escalations.note-added', 'escalations.note-added', 'escalations.escalation-resolved']);
    expect(JSON.stringify(events)).not.toMatch(/Canary|Duplicated|Which card|Visa|Refund|confirmed/);
  });

  it('refuses SOLVED while an escalation is open (golden rule 6), and puts a returned-only window back in the REOPEN status', async () => {
    const [ticketId, status] = [await openTicket(), await statuses()];
    const { escalationId } = (await escalate(ticketId, 201)).body as { escalationId: string };
    await w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), w.agent(w.ada)).send({ statusId: status.IN_PROGRESS }).expect(200); // the help desk may work on it meanwhile
    const refused = await w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), w.agent(w.ada)).send({ statusId: status.SOLVED }).expect(409);
    expect(w.problem(refused)).toMatchObject({ code: 'TRANSITION_VALIDATION_FAILED', field: 'statusId', reason: 'NO_OPEN_ESCALATIONS' });
    // Out of the REOPEN status before the return, so that only the return can bring the ticket back to it.
    await w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), w.agent(w.ada)).send({ statusId: status.WAITING }).expect(200);

    await act(escalationId, 'return', w.agent(w.grace), { reason: 'Not ours' }).expect(200);
    expect(await statusOf(ticketId)).toEqual(toBinary(status.IN_PROGRESS));
    const moves = await w.connection.collection('outbox').find({ type: 'ticketing.ticket-status-changed', aggregateId: toBinary(ticketId) }, { sort: { aggregateVersion: 1 } }).toArray();
    expect(moves.at(-1)).toMatchObject({ actor: { type: 'SYSTEM', id: 'escalation-sync' }, payload: { fromStatusId: status.WAITING, toStatusId: status.IN_PROGRESS } });
    await w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), w.agent(w.ada)).send({ statusId: status.SOLVED }).expect(200);
    // A SOLVED ticket takes no escalation: the help desk reopens it first.
    expect(w.problem(await escalate(ticketId, 409))).toMatchObject({ code: 'TICKET_NOT_ESCALATABLE' });
  });

  it('redirects an escalation to another specialist team of the product: the escalation moves to its queue and the ticket stays in review', async () => {
    const [ticketId, status] = [await openTicket(), await statuses()];
    const technology = expectOk(await w.app.get(CreateTeam).execute({ actor: adminOf(w.productA), productId: w.productA, name: 'Tecnología', level: 3 })).teamId;
    const { escalationId } = (await escalate(ticketId, 201)).body as { escalationId: string };

    expect((await act(escalationId, 'redirect', w.agent(w.grace), { teamId: technology, reason: 'A system error' }).expect(200)).body).toEqual({ escalationId, state: 'PENDING' });

    const view = escalationSchema.parse((await w.as(w.http.get(`/v1/escalations/${escalationId}`), w.agent(w.ada)).expect(200)).body);
    expect(view).toMatchObject({ teamId: technology, level: 3, redirectCount: 1, state: 'PENDING' });
    expect(await statusOf(ticketId)).toEqual(toBinary(status.REVIEW));
    const events = await w.connection.collection('outbox').find({ aggregateType: 'Escalation', aggregateId: toBinary(escalationId) }, { sort: { aggregateVersion: 1 } }).toArray();
    expect(events.map((row) => row['type'] as unknown)).toEqual(['escalations.escalation-opened', 'escalations.escalation-redirected']);
  });

  it('answers every refusal with a problem: 404 to who does not see, 403 to who sees and may not, 422 for a bad target, 409 for the state', async () => {
    const ticketId = await openTicket();
    expect(w.problem(await escalate(ticketId, 404, w.agent(w.bob)))).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    expect(w.problem(await escalate(ticketId, 403, w.agent(w.sam)))).toMatchObject({ code: 'ESCALATION_ACTION_NOT_ALLOWED' });
    expect(w.problem(await escalate(ticketId, 422, w.agent(w.ada), w.helpDeskA))).toMatchObject({ code: 'INVALID_ESCALATION_TARGET' });
    const invalid = await w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId: await specialists(), reason: '', summary: 'x' }).expect(422);
    expect(w.problem(invalid)).toMatchObject({ code: 'VALIDATION_FAILED' });

    const { escalationId } = (await escalate(ticketId, 201)).body as { escalationId: string };
    expect(w.problem(await act(escalationId, 'take', w.agent(w.bob)).expect(404))).toMatchObject({ code: 'ESCALATION_NOT_FOUND' });
    expect(w.problem(await act(escalationId, 'take', w.agent(w.ada)).expect(403))).toMatchObject({ code: 'ESCALATION_ACTION_NOT_ALLOWED' });
    expect(w.problem(await act(escalationId, 'resolve', w.agent(w.grace), { resolution: 'x' }).expect(403))).toMatchObject({ code: 'ESCALATION_ACTION_NOT_ALLOWED' }); // nobody took it
    expect(w.problem(await act(escalationId, 'request-information', w.agent(w.grace), { question: 'x' }).expect(409))).toMatchObject({ code: 'INVALID_ESCALATION_TRANSITION' });
    expect(w.problem(await act(escalationId, 'redirect', w.agent(w.grace), { teamId: w.helpDeskA, reason: 'x' }).expect(422))).toMatchObject({ code: 'INVALID_ESCALATION_TARGET' });
    expect(w.problem(await act('not-an-id', 'take', w.agent(w.grace)).expect(404))).toMatchObject({ code: 'ESCALATION_NOT_FOUND' });
    await w.http.post(`/v1/escalations/${escalationId}/take`).expect(401);
  });

  // ADR-0071 §2, §8, §9: a product supervisor outside the team assigns it to a member and releases it; the help desk may not; nobody else learns it exists.
  it('assigns an escalation to a member of its team and releases it back to the team queue, with its problems, notices and history', async () => {
    const ticketId = await openTicket();
    const { escalationId: id } = (await escalate(ticketId, 201)).body as { escalationId: string };
    const assign = (who: Record<string, string>, agentId: string) => w.as(w.http.put(`/v1/escalations/${id}/assignee`), who).send({ agentId });

    expect(w.problem(await assign(w.agent(w.bob), w.grace).expect(404))).toMatchObject({ code: 'ESCALATION_NOT_FOUND' });
    expect(w.problem(await assign(w.agent(w.ada), w.grace).expect(403))).toMatchObject({ code: 'ESCALATION_ACTION_NOT_ALLOWED' });
    expect(w.problem(await assign(w.agent(w.sam), w.sam).expect(422))).toMatchObject({ code: 'ASSIGNEE_NOT_IN_TEAM', field: 'agentId' });
    expect(w.problem(await assign(w.agent(w.sam), w.ada).expect(422))).toMatchObject({ code: 'ASSIGNEE_NOT_IN_TEAM' });
    expect(w.problem(await act(id, 'release', w.agent(w.sam)).expect(409))).toMatchObject({ code: 'INVALID_ESCALATION_TRANSITION' }); // nobody holds it

    // ADR-0130 §1: assigning leaves it PENDING (the response used to say IN_PROGRESS), assigned and untaken.
    expect((await assign(w.agent(w.sam), w.grace).expect(200)).body).toEqual({ escalationId: id, state: 'PENDING' });
    await assign(w.agent(w.sam), w.grace).expect(200); // the same holder: nothing new
    expect(w.problem(await act(id, 'release', w.agent(w.ada)).expect(403))).toMatchObject({ code: 'ESCALATION_ACTION_NOT_ALLOWED' });
    expect((await act(id, 'release', w.agent(w.sam)).expect(200)).body).toEqual({ escalationId: id, state: 'PENDING' });

    const events = await w.connection.collection('outbox').find({ aggregateType: 'Escalation' }, { sort: { aggregateVersion: 1 } }).toArray();
    expect(events.map((row) => row['type'] as unknown)).toEqual(['escalations.escalation-opened', 'escalations.escalation-assigned', 'escalations.escalation-released']);
    await w.dispatcher.drain();
    const notices = (await w.as(w.http.get('/v1/me/notifications'), w.agent(w.grace)).expect(200)).body as { items: Array<{ kind: string; ticketId: string }> };
    expect(notices.items.map((n) => n.kind)).toEqual(['ESCALATION_RELEASED', 'ESCALATION_ASSIGNED', 'ESCALATION_OPENED']);
    const history = (await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), w.agent(w.ada)).expect(200)).body as { items: Array<Record<string, unknown>> };
    expect(history.items.filter((line) => line['type'] === 'ESCALATION_ASSIGNED' || line['type'] === 'ESCALATION_RELEASED')).toMatchObject([
      { type: 'ESCALATION_RELEASED', agentId: w.grace, releasedBy: w.sam, actor: { type: 'AGENT', id: w.sam } },
      { type: 'ESCALATION_ASSIGNED', agentId: w.grace, previousAgentId: null, actor: { type: 'AGENT', id: w.sam } },
    ]);
  });

  // ADR-0130 §2, §5: an assigned escalation is still PENDING and untaken; any member of the team takes it, and the event says whom it was taken from.
  it('takes a PENDING escalation assigned to a colleague, naming the assignee it had', async () => {
    const ticketId = await openTicket();
    const { escalationId: id } = (await escalate(ticketId, 201)).body as { escalationId: string };
    await w.as(w.http.put(`/v1/escalations/${id}/assignee`), w.agent(w.sam)).send({ agentId: w.grace }).expect(200);
    const stored = await w.connection.collection('escalations').findOne({});
    expect(stored).toMatchObject({ state: 'PENDING', legs: [{ takenAt: null }] });
    expect((stored?.['legs'] as Array<{ takenBy: unknown }>)[0]?.takenBy).not.toBeNull();

    expect((await act(id, 'take', w.agent(w.grace)).expect(200)).body).toEqual({ escalationId: id, state: 'IN_PROGRESS' });

    const events = await w.connection.collection('outbox').find({ aggregateType: 'Escalation' }, { sort: { aggregateVersion: 1 } }).toArray();
    expect(events.map((row) => row['type'] as unknown)).toEqual(['escalations.escalation-opened', 'escalations.escalation-assigned', 'escalations.escalation-taken']);
    expect(JSON.stringify(events[2])).toContain(w.grace);
  });

  it('lists the escalations of a ticket and the queue of a team, without their texts', async () => {
    const ticketId = await openTicket();
    const { escalationId } = (await escalate(ticketId, 201)).body as { escalationId: string };
    const list = ticketEscalationListSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).expect(200)).body);
    expect(list.items.map((row) => [row.id, row.state, row.redirectCount])).toEqual([[escalationId, 'PENDING', 0]]);
    const team = await specialists();
    const queue = await w.as(w.http.get(`/v1/escalations?teamId=${team}`), w.agent(w.grace)).expect(200);
    expect(escalationQueueSchema.parse(queue.body)).toMatchObject({ items: [{ id: escalationId, teamId: team, level: 2, ticketIds: [ticketId] }], nextCursor: null });
    // What the queue shows of the ticket, so that the panel reads no ticket per row: never its contact.
    const stored = await w.stored(ticketId);
    expect((queue.body as { items: Array<{ tickets: unknown }> }).items[0]?.tickets).toEqual([{ id: ticketId, number: stored?.['number'], subject: null, excerpt: expect.stringContaining('my card') as unknown, priority: 'NORMAL', statusCategory: stored?.['statusCategory'], discarded: false, topicId: null, tagIds: [] }]);
    expect(stored?.['statusCategory']).toEqual(expect.any(String));
    expect(list.items[0]?.tickets.map((ticket) => ticket.number)).toEqual([stored?.['number']]);
    expect(JSON.stringify(queue.body)).not.toMatch(/Canary summary|Duplicated|canary@/);
    expect(w.problem(await w.as(w.http.get(`/v1/escalations?teamId=${team}`), w.agent(w.ada)).expect(403))).toMatchObject({ code: 'ESCALATION_QUEUE_NOT_ALLOWED' });
    await w.as(w.http.get(`/v1/escalations?teamId=${team}&state=OPEN`), w.agent(w.grace)).expect(422);
    // ADR-0129 §6: without a team the queue is the product's, in every state by default; a product is then required.
    const product = w.productA;
    const everyTeam = escalationQueueSchema.parse((await w.as(w.http.get(`/v1/escalations?productId=${product}`), w.agent(w.grace)).expect(200)).body);
    expect(everyTeam.items.map((row) => row.id)).toEqual([escalationId]);
    await w.as(w.http.get(`/v1/escalations?productId=${product}&state=closed`), w.agent(w.grace)).expect(200).expect((res) => expect(res.body).toEqual({ items: [], nextCursor: null }));
    expect(w.problem(await w.as(w.http.get('/v1/escalations'), w.agent(w.grace)).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await w.as(w.http.get(`/v1/escalations?productId=${product}`), w.agent(w.ada)).expect(200)).body).toEqual({ items: [], nextCursor: null }); // the help desk reads no queue
    const queueCounts = escalationStateCountsSchema.parse((await w.as(w.http.get(`/v1/escalations/state-counts?productId=${product}`), w.agent(w.grace)).expect(200)).body);
    expect(queueCounts.counts.map((row) => [row.state, row.count, row.capped])).toEqual([['PENDING', 1, false], ['IN_PROGRESS', 0, false], ['AWAITING_INFORMATION', 0, false], ['RESOLVED', 0, false], ['RETURNED', 0, false]]);
    expect(escalationStateCountsSchema.parse((await w.as(w.http.get(`/v1/escalations/state-counts?teamId=${team}&states=PENDING`), w.agent(w.grace)).expect(200)).body).counts).toEqual([{ state: 'PENDING', count: 1, capped: false }]);
    await w.as(w.http.get(`/v1/escalations/state-counts?teamId=${team}`), w.agent(w.ada)).expect(403);
    await w.as(w.http.get('/v1/escalations/state-counts'), w.agent(w.grace)).expect(422);
    expect(w.problem(await w.as(w.http.get(`/v1/tickets/${ticketId}/escalations`), w.agent(w.bob)).expect(404))).toMatchObject({ code: 'TICKET_NOT_FOUND' });
  });
  // ADR-0134 §1: the queue of what an agent holds on the current leg, assigned or taken; `me` is the only value.
  it('lists and counts with assignee=me only the escalations the agent holds', async () => {
    const ticketId = await openTicket();
    const { escalationId: id } = (await escalate(ticketId, 201)).body as { escalationId: string };
    const team = await specialists();
    const mine = (agentId: string, path = 'escalations') => w.as(w.http.get(`/v1/${path}?teamId=${team}&assignee=me`), w.agent(agentId));
    expect((await mine(w.grace).expect(200)).body).toEqual({ items: [], nextCursor: null });
    await w.as(w.http.put(`/v1/escalations/${id}/assignee`), w.agent(w.sam)).send({ agentId: w.grace }).expect(200);
    expect(escalationQueueSchema.parse((await mine(w.grace).expect(200)).body).items.map((row) => row.id)).toEqual([id]);
    expect((await mine(w.sam).expect(200)).body).toEqual({ items: [], nextCursor: null });
    expect(escalationStateCountsSchema.parse((await mine(w.grace, 'escalations/state-counts').expect(200)).body).counts.map((row) => row.count)).toEqual([1, 0, 0, 0, 0]);
    expect(w.problem(await w.as(w.http.get(`/v1/escalations?teamId=${team}&assignee=someone`), w.agent(w.grace)).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  // ADR-0055 §6: the target team reads the ticket and its conversation, read-only and without the address; SP-17: it hears of the escalation.
  it('lets the target team read the ticket read-only, and tells its members of the escalation', async () => {
    const ticketId = await openTicket();
    // ADR-0063 §1: an agent of the product reads it before any escalation, marked as such; the escalation marks it as theirs to read through.
    expect((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.grace)).expect(200)).body).toMatchObject({ productAccess: true });
    await escalate(ticketId, 201);
    const view = await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.grace)).expect(200);
    expect(view.body).toMatchObject({ viewer: 'AGENT', id: ticketId, escalationAccess: true, messages: [{ body: SECRET_BODY }] });
    expect(view.body).not.toHaveProperty('productAccess');
    expect(JSON.stringify(view.body)).not.toContain(SECRET_EMAIL);
    expect((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body).not.toHaveProperty('escalationAccess');
    await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.grace)).send({ body: 'Specialist note' }).expect(404); // read-only: every write keeps viewerOf
    await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.grace)).send({ body: 'Hello customer' }).expect(404); // golden rule 1

    await w.dispatcher.drain();
    const notices = (await w.as(w.http.get('/v1/me/notifications'), w.agent(w.grace)).expect(200)).body as { items: Array<{ kind: string; ticketId: string }> };
    expect(notices.items).toMatchObject([{ kind: 'ESCALATION_OPENED', ticketId }]);
    expect(((await w.as(w.http.get('/v1/me/notifications'), w.agent(w.ada)).expect(200)).body as { items: unknown[] }).items).toEqual([]); // not to whoever escalated
  });

  // ADR-0062: «Mis derivaciones», every ticket of the agent's help desk teams by default, the assigned ones, or the escalations the agent opened.
  it('lists the help desk its open escalations, every ticket by default, the assigned ones, waiting ones first, and nothing to a specialist', async () => {
    const [mine, theirs] = [await openTicket(), await openTicket()];
    await w.as(w.http.put(`/v1/tickets/${mine}/assignee`), w.agent(w.ada)).send({ agentId: w.ada }).expect(200);
    const first = ((await escalate(mine, 201)).body as { escalationId: string }).escalationId;
    const waiting = ((await escalate(theirs, 201)).body as { escalationId: string }).escalationId;
    await act(waiting, 'take', w.agent(w.grace)).expect(200);
    await act(waiting, 'request-information', w.agent(w.grace), { question: 'Which card?' }).expect(200);

    const all = escalationQueueSchema.parse((await w.as(w.http.get('/v1/me/escalations'), w.agent(w.ada)).expect(200)).body);
    expect(all.items.map((row) => [row.id, row.closedAt])).toEqual([[waiting, null], [first, null]]);
    const assigned = escalationQueueSchema.parse((await w.as(w.http.get('/v1/me/escalations?scope=assigned'), w.agent(w.ada)).expect(200)).body);
    expect(assigned.items.map((row) => row.id)).toEqual([first]);
    const team = escalationQueueSchema.parse((await w.as(w.http.get('/v1/me/escalations?scope=all&limit=1'), w.agent(w.ada)).expect(200)).body);
    expect(team.items.map((row) => [row.id, row.state])).toEqual([[waiting, 'AWAITING_INFORMATION']]);
    const next = escalationQueueSchema.parse((await w.as(w.http.get(`/v1/me/escalations?scope=all&limit=1&cursor=${team.nextCursor ?? ''}`), w.agent(w.ada)).expect(200)).body);
    expect(next.items.map((row) => row.id)).toEqual([first]);
    expect(JSON.stringify([all, assigned, team, next])).not.toMatch(/Canary summary|Duplicated|Which card/); // no text of the escalation; the ticket digest is the help desk's own

    expect((await w.as(w.http.get('/v1/me/escalations'), w.agent(w.grace)).expect(200)).body).toEqual({ items: [], nextCursor: null });
    for (const query of ['scope=everyone', 'scope=team', 'state=OPEN', 'scope=all&state=nope', 'scope=assigned&state=Closed']) {
      expect(w.problem(await w.as(w.http.get(`/v1/me/escalations?${query}`), w.agent(w.ada)).expect(422)), query).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    // ADR-0129 §6: a state goes with any view.
    for (const query of ['state=closed', 'scope=all&state=open', 'scope=assigned&state=closed', 'scope=opened&state=RESOLVED', 'state=all']) await w.as(w.http.get(`/v1/me/escalations?${query}`), w.agent(w.ada)).expect(200);
    // ADR-0062 §3: a cursor of another view is a 422 `cursor`.
    expect(w.problem(await w.as(w.http.get(`/v1/me/escalations?scope=assigned&cursor=${team.nextCursor ?? ''}`), w.agent(w.ada)).expect(422))).toMatchObject({ code: 'INVALID_LIST_QUERY', field: 'cursor' });
    await w.as(w.http.get('/v1/me/escalations'), await w.customer()).expect(401);
  });

  // ADR-0062 §1-2: «Derivé yo», the escalations the agent opened, open or closed, whoever has the ticket; the closed ones never carry the closing text.
  it('lists the escalations the agent opened, open ones whoever the ticket is assigned to, and closed ones the most recently closed first', async () => {
    const [one, two, three] = [await openTicket(), await openTicket(), await openTicket()];
    const open = ((await escalate(one, 201)).body as { escalationId: string }).escalationId;
    const resolved = ((await escalate(two, 201)).body as { escalationId: string }).escalationId;
    const returned = ((await escalate(three, 201)).body as { escalationId: string }).escalationId;
    await act(resolved, 'take', w.agent(w.grace)).expect(200);
    await act(resolved, 'resolve', w.agent(w.grace), { resolution: 'Canary resolution: refunded' }).expect(200);
    w.clock.advance({ minutes: 5 });
    await act(returned, 'return', w.agent(w.grace), { reason: 'Canary return: not ours' }).expect(200);

    // ADR-0129 §6: every state by default, the open ones first, then the closed ones, the most recently closed first.
    const everything = escalationQueueSchema.parse((await w.as(w.http.get('/v1/me/escalations?scope=opened'), w.agent(w.ada)).expect(200)).body);
    expect(everything.items.map((row) => [row.id, row.closedAt === null])).toEqual([[open, true], [returned, false], [resolved, false]]);
    expect(escalationQueueSchema.parse((await w.as(w.http.get('/v1/me/escalations?scope=opened&state=all'), w.agent(w.ada)).expect(200)).body)).toEqual(everything);
    const opened = escalationQueueSchema.parse((await w.as(w.http.get('/v1/me/escalations?scope=opened&state=open'), w.agent(w.ada)).expect(200)).body);
    expect(opened.items.map((row) => [row.id, row.closedAt])).toEqual([[open, null]]);
    const closed = escalationQueueSchema.parse((await w.as(w.http.get('/v1/me/escalations?scope=opened&state=closed&limit=1'), w.agent(w.ada)).expect(200)).body);
    expect(closed.items.map((row) => row.id)).toEqual([returned]);
    const closedAt = (await w.as(w.http.get(`/v1/escalations/${returned}`), w.agent(w.ada)).expect(200)).body as { closure: { at: string } };
    expect(closed.items[0]?.closedAt).toBe(closedAt.closure.at);
    const rest = escalationQueueSchema.parse((await w.as(w.http.get(`/v1/me/escalations?scope=opened&state=closed&limit=1&cursor=${closed.nextCursor ?? ''}`), w.agent(w.ada)).expect(200)).body);
    expect([rest.items.map((row) => [row.id, row.state]), rest.nextCursor]).toEqual([[[resolved, 'RESOLVED']], null]);
    expect(JSON.stringify([opened, closed, rest])).not.toMatch(/Canary resolution|Canary return|Canary summary|Duplicated/); // the ticket digest is the help desk's own
    // ADR-0062 §3: a cursor of the other state, or of another view, is a 422 `cursor`.
    expect(w.problem(await w.as(w.http.get(`/v1/me/escalations?scope=opened&state=open&cursor=${closed.nextCursor ?? ''}`), w.agent(w.ada)).expect(422))).toMatchObject({ code: 'INVALID_LIST_QUERY', field: 'cursor' });
    expect(w.problem(await w.as(w.http.get(`/v1/me/escalations?scope=all&cursor=${closed.nextCursor ?? ''}`), w.agent(w.ada)).expect(422))).toMatchObject({ code: 'INVALID_LIST_QUERY', field: 'cursor' });
    // ADR-0129 §6: the counts of the states, with the filters of the list.
    const counts = (await w.as(w.http.get('/v1/me/escalations/state-counts?scope=opened'), w.agent(w.ada)).expect(200)).body as unknown;
    expect(escalationStateCountsSchema.parse(counts).counts.map((row) => [row.state, row.count, row.capped])).toEqual([['PENDING', 1, false], ['IN_PROGRESS', 0, false], ['AWAITING_INFORMATION', 0, false], ['RESOLVED', 1, false], ['RETURNED', 1, false]]);
    expect(escalationStateCountsSchema.parse((await w.as(w.http.get('/v1/me/escalations/state-counts?scope=opened&state=closed&states=RETURNED'), w.agent(w.ada)).expect(200)).body).counts).toEqual([{ state: 'RETURNED', count: 1, capped: false }]);
    await w.as(w.http.get('/v1/me/escalations/state-counts?limit=5'), w.agent(w.ada)).expect(422);
    // A specialist opened nothing for a help desk: an empty page.
    expect((await w.as(w.http.get('/v1/me/escalations?scope=opened&state=closed'), w.agent(w.grace)).expect(200)).body).toEqual({ items: [], nextCursor: null });
  });

  // ADR-0056 §2: the agent the ticket is assigned to hears of the question and of the end of the escalation; a ticket nobody has tells nobody.
  it('tells the assignee of the ticket when information is requested and when the escalation is returned', async () => {
    const ticketId = await openTicket();
    await w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), w.agent(w.ada)).send({ agentId: w.ada }).expect(200);
    const { escalationId } = (await escalate(ticketId, 201)).body as { escalationId: string };
    await act(escalationId, 'take', w.agent(w.grace)).expect(200);
    await act(escalationId, 'request-information', w.agent(w.grace), { question: 'Which card?' }).expect(200);
    await act(escalationId, 'provide-information', w.agent(w.ada), { answer: 'Visa' }).expect(200);
    await act(escalationId, 'return', w.agent(w.grace), { reason: 'Not ours' }).expect(200);
    await w.dispatcher.drain();
    const notices = (await w.as(w.http.get('/v1/me/notifications'), w.agent(w.ada)).expect(200)).body as { items: Array<{ kind: string; ticketId: string }> };
    expect(notices.items.map((n) => [n.kind, n.ticketId])).toEqual([['ESCALATION_RETURNED', ticketId], ['ESCALATION_INFORMATION_REQUESTED', ticketId]]);
    expect(JSON.stringify(notices)).not.toMatch(/Which card|Not ours/);
  });

  // R3 review: the escalation keeps the contact and the company of its ticket for the history of a customer, and never shows them.
  it('stores the contact of the ticket on the escalation and never answers it in an escalation response', async () => {
    const [mine, ticketId] = [await openTicket(), await openTicket()];
    await w.as(w.http.put(`/v1/tickets/${mine}/assignee`), w.agent(w.ada)).send({ agentId: w.ada }).expect(200);
    await escalate(mine, 201);
    const { escalationId } = (await escalate(ticketId, 201)).body as { escalationId: string };
    const contactId = (await w.stored(ticketId))?.['contactId'] as { toUUID: () => { toHexString: (dashes: boolean) => string } };
    const contact = contactId.toUUID().toHexString(true);
    const stored = await w.connection.collection('escalations').findOne({ _id: toBinary(escalationId) });
    // ADR-0066: the customer's ids are kept on the link of each ticket, not on the escalation
    const links = stored?.['windows'] as Array<Record<string, unknown>> | undefined;
    expect(links?.[0]?.['contactId']).toEqual(toBinary(contact));
    expect(links?.[0]?.['companyId']).toBeNull();
    expect(stored).not.toHaveProperty('contactId');
    const team = await specialists();
    const answers = [
      (await w.as(w.http.get(`/v1/escalations/${escalationId}`), w.agent(w.ada)).expect(200)).body,
      (await w.as(w.http.get(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).expect(200)).body,
      (await w.as(w.http.get(`/v1/escalations?teamId=${team}`), w.agent(w.grace)).expect(200)).body,
      (await w.as(w.http.get('/v1/me/escalations'), w.agent(w.ada)).expect(200)).body,
    ] as unknown[];
    for (const body of answers) {
      const text = JSON.stringify(body);
      expect(text).not.toContain(contact);
      expect(text).not.toMatch(/"contactId"|"companyId"|"customer"/);
    }
  });
});

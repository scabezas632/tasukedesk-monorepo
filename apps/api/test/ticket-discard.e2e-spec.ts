import { ticketDiscardSchema, ticketTransitionSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { AddStatus } from '../src/products/application/add-status.js';
import { ArchiveStatus } from '../src/products/application/archive-status.js';
import { SetDefaultNewStatus } from '../src/products/application/set-default-new-status.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { DiscardTicket } from '../src/ticketing/application/discard-ticket.js';
import { RestoreDiscardedTicket } from '../src/ticketing/application/restore-discarded-ticket.js';
import { TransitionTicket } from '../src/ticketing/application/transition-ticket.js';
import { TicketDiscardNotAllowedError, TicketNotRestorableError } from '../src/ticketing/domain/ticketing.errors.js';
import { adminOf, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';
import { expectErr, expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/**
 * Discarding a ticket and restoring it through the real wiring (ADR-0024): the roles, the 30 days, what the agent and the customer see, the
 * events and the audit trail, and the status it goes back to when the one it had was archived.
 */
describe('tickets through the app: discard and restore', () => {
  const w = ticketingWorld();

  const openTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const ada = async (): Promise<ActorRef> => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) });
  // The ids of the world are made for every test, so an actor is built when it is used.
  const sam = (): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.sam, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'SUPERVISOR' }], teamIds: [] });
  const discard = async (actor: ActorRef, ticketId: string, reason = 'SPAM') => w.app.get(DiscardTicket).execute({ actor, ticketId, reason });
  const restore = async (actor: ActorRef, ticketId: string) => w.app.get(RestoreDiscardedTicket).execute({ actor, ticketId });
  const agentView = async (ticketId: string) => (await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as Record<string, unknown>;

  it('discards a ticket for a reason: it keeps its number and its messages, the agent reads why and when, and the customer is not told', async () => {
    const ticketId = await openTicket();
    const before = await agentView(ticketId);
    w.clock.advance({ minutes: 10 });
    const result = expectOk(await discard(await ada(), ticketId, 'AUTOMATED'));
    expect(result).toEqual({ reason: 'AUTOMATED', discardedAt: w.clock.now() });
    expect(await w.stored(ticketId)).toMatchObject({ state: 'DISCARDED', statusId: null, discard: { reason: 'AUTOMATED', discardedAt: w.clock.now() } });
    expect(await w.count('messages')).toBe(1); // never deleted

    expect(await agentView(ticketId)).toMatchObject({ number: before['number'], statusId: before['statusId'], statusCategory: 'NEW', discard: { reason: 'AUTOMATED', discardedAt: w.clock.now().toISOString() } });
    const customerView = await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200);
    expect(JSON.stringify(customerView.body)).not.toMatch(/discard|AUTOMATED/i);
    expect(await w.count('outbox', { type: /^ticketing\.(ticket-discarded|customer-message-added|internal-note-added)/ })).toBe(1); // nothing for the customer: no message, no notification
  });

  // ADR-0035 section 3 (replaces the 409 TICKET_NOT_MODIFIABLE of ADR-0034): the customer is told the conversation is closed and nothing says why.
  it('takes no message once discarded: the customer\'s message gets a 409 CONVERSATION_CLOSED that does not reveal the discard, and nothing is stored', async () => {
    const ticketId = await openTicket();
    expectOk(await discard(await ada(), ticketId, 'NOT_SUPPORT'));
    const res = await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'hello?' }).expect(409);
    expect(w.problem(res)).toMatchObject({ code: 'CONVERSATION_CLOSED', status: 409, title: 'Conversation closed', detail: 'This conversation can no longer receive messages' });
    expect(JSON.stringify(res.body)).not.toMatch(/discard|NOT_SUPPORT|spam|automated/i);
    expect([await w.count('messages'), await w.count('tickets'), await w.count('outbox', { type: 'ticketing.customer-message-added' })]).toEqual([1, 1, 0]);
    expect(await w.stored(ticketId)).toMatchObject({ state: 'DISCARDED', messageCount: 1 });
  });

  it('records ticket-discarded and ticket-restored with ids and the reason, and the audit trail keeps them: no name, address, body or number', async () => {
    const ticketId = await openTicket();
    const before = await agentView(ticketId);
    expectOk(await discard(await ada(), ticketId, 'NOT_SUPPORT'));
    expectOk(await restore(await ada(), ticketId));
    await w.dispatcher.drain();
    const trail = (await w.audit.listByAggregate('Ticket', ticketId)).filter((e) => /ticket-(discarded|restored)$/.test(e.eventType));
    expect(trail.map((e) => [e.eventType, e.facts, e.actor.type])).toEqual([
      ['ticketing.ticket-discarded', { ticketId, productId: w.productA, reason: 'NOT_SUPPORT', previousStatusId: before['statusId'] }, 'AGENT'],
      ['ticketing.ticket-restored', { ticketId, productId: w.productA, statusId: before['statusId'] }, 'AGENT'],
    ]);
    const everything = JSON.stringify([await w.connection.collection('outbox').find({}).toArray(), await w.connection.collection('audit_entries').find({}).toArray()]);
    for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, 'AAA-1']) expect(everything, secret).not.toContain(secret);
  });

  it('restores it to the status it had, on its workflow version, within 30 days, and it works again', async () => {
    const ticketId = await openTicket();
    const before = await agentView(ticketId);
    expectOk(await discard(await ada(), ticketId));
    w.clock.advance({ minutes: 30 * 24 * 60 }); // exactly 30 days
    expect(expectOk(await restore(await ada(), ticketId))).toEqual({ statusId: before['statusId'], statusCategory: 'NEW' });
    expect(await w.stored(ticketId)).toMatchObject({ state: 'PRODUCT', discard: null, workflowVersion: 1 });
    await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'hello again' }).expect(201); // a token signed now: the agent's was issued 30 days ago
  });

  it('refuses to restore it a moment after the 30 days, leaving it discarded', async () => {
    const ticketId = await openTicket();
    expectOk(await discard(await ada(), ticketId));
    w.clock.advance({ minutes: 30 * 24 * 60, milliseconds: 1 });
    expect(expectErr(await restore(await ada(), ticketId), TicketNotRestorableError).reason).toBe('WINDOW_EXPIRED');
    expect(await w.stored(ticketId)).toMatchObject({ state: 'DISCARDED' });
  });

  it('goes back to the default NEW status of the product, on its current workflow version, when the status it had was archived since', async () => {
    // The seeded NEW status is in the current workflow, which cannot be archived (ADR-0027): the status that is archived is one an admin added.
    const admin = adminOf(w.productA);
    const seeded = (await agentView(await openTicket()))['statusId'] as string; // the default NEW status of the product
    const added = expectOk(await w.app.get(AddStatus).execute({ actor: admin, productId: w.productA, name: 'Recibido', category: 'NEW' })).statusId;
    expectOk(await w.app.get(SetDefaultNewStatus).execute({ actor: admin, productId: w.productA, statusId: added }));
    const ticketId = await openTicket(); // opened in the added one
    expect(await w.stored(ticketId)).toMatchObject({ statusId: toBinary(added) });
    expectOk(await discard(await ada(), ticketId));
    expectOk(await w.app.get(SetDefaultNewStatus).execute({ actor: admin, productId: w.productA, statusId: seeded })); // the added one stops being protected
    expectOk(await w.app.get(ArchiveStatus).execute({ actor: admin, productId: w.productA, statusId: added }));
    expect(expectOk(await restore(await ada(), ticketId))).toEqual({ statusId: seeded, statusCategory: 'NEW' });
    expect(await w.stored(ticketId)).toMatchObject({ state: 'PRODUCT', statusId: toBinary(seeded), statusCategory: 'NEW', workflowVersion: 1 });
  });

  describe('over HTTP: POST /v1/tickets/:id/discard and /restore', () => {
    const post = (ticketId: string, action: 'discard' | 'restore', who: Record<string, string>, body?: Record<string, unknown>) => {
      const req = w.as(w.http.post(`/v1/tickets/${ticketId}/${action}`), who);
      return body === undefined ? req : req.send(body);
    };

    it('discards a ticket for a reason: 200 with why and when, and the list of the agent no longer shows it', async () => {
      const ticketId = await openTicket();
      const res = await post(ticketId, 'discard', w.agent(w.ada), { reason: 'SPAM' }).expect(200);
      expect(ticketDiscardSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({ reason: 'SPAM', discardedAt: w.clock.now().toISOString() });
      expect((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body).toMatchObject({ discard: { reason: 'SPAM' } });
      expect(((await w.as(w.http.get('/v1/tickets'), w.agent(w.ada)).expect(200)).body as { items: unknown[] }).items).toEqual([]); // counted apart: not in the queues
    });

    it('restores it: 200 with the status it went back to, and the list shows it again', async () => {
      const ticketId = await openTicket();
      const before = await agentView(ticketId);
      await post(ticketId, 'discard', w.agent(w.ada), { reason: 'NOT_SUPPORT' }).expect(200);
      const res = await post(ticketId, 'restore', w.agent(w.ada)).expect(200);
      expect(ticketTransitionSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({ statusId: before['statusId'], statusCategory: 'NEW' });
      expect(((await w.as(w.http.get('/v1/tickets'), w.agent(w.ada)).expect(200)).body as { items: unknown[] }).items).toHaveLength(1);
    });

    it('refuses the restore after the 30 days with a 409, with a token that is still valid', async () => {
      const ticketId = await openTicket();
      await post(ticketId, 'discard', w.agent(w.ada), { reason: 'SPAM' }).expect(200);
      w.clock.advance({ minutes: 30 * 24 * 60, milliseconds: 1 });
      const fresh = { Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(w.ada, TEST_TENANT_ID)).accessToken}` }; // the one of the world expired weeks ago
      const res = await post(ticketId, 'restore', fresh).expect(409);
      expect(w.problem(res).code).toBe('TICKET_NOT_RESTORABLE');
      expect(await w.stored(ticketId)).toMatchObject({ state: 'DISCARDED' });
    });

    it('is for the members of the owner team: a supervisor outside it is refused (403), and a specialist, a platform admin and another product\'s agent are told it does not exist', async () => {
      const ticketId = await openTicket();
      expect(w.problem(await post(ticketId, 'discard', w.agent(w.sam), { reason: 'SPAM' }).expect(403)).code).toBe('TICKET_DISCARD_NOT_ALLOWED');
      for (const who of [w.grace, w.root, w.bob]) expect(w.problem(await post(ticketId, 'discard', w.agent(who), { reason: 'SPAM' }).expect(404)).code).toBe('TICKET_NOT_FOUND');
      await post(ticketId, 'discard', await w.customer(), { reason: 'SPAM' }).expect(401);
      await post(ticketId, 'discard', w.service(w.serviceKeyA), { reason: 'SPAM' }).expect(401);
      expect(await w.stored(ticketId)).toMatchObject({ state: 'PRODUCT' });
    });

    // The 422 the restore route declares: it has no body, so what can be invalid is the id in the path (a value over the bound of an id).
    it('answers 422 for a path id that cannot be one on both routes, as the document promises', async () => {
      const typed = 'x'.repeat(101);
      for (const [action, body] of [['restore', undefined], ['discard', { reason: 'SPAM' }]] as const) {
        const res = await post(typed, action, w.agent(w.ada), body).expect(422);
        expect(w.problem(res).code).toBe('VALIDATION_FAILED');
        const { detail, errors } = res.body as { detail: string; errors: unknown };
        expect(JSON.stringify([detail, errors])).not.toContain(typed); // the `instance` is the path the caller asked for; nothing else repeats it
      }
    });

    it('answers 409 for a ticket somebody worked on, one already discarded and one not discarded to restore, and 422 for a reason that is not one of three', async () => {
      const [ticketId, status] = [await openTicket(), await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)];
      const open = status.unwrap().toSnapshot().statuses.find((s) => s.category === 'OPEN' && s.syncRole === 'REOPEN')?.id as string; // "En progreso"
      expect(w.problem(await post(ticketId, 'restore', w.agent(w.ada)).expect(409)).code).toBe('TICKET_NOT_RESTORABLE');
      for (const body of [{}, { reason: 'OTHER' }, { reason: 'MOVED' }, { reason: 'SPAM', note: 'text' }]) expect(w.problem(await post(ticketId, 'discard', w.agent(w.ada), body).expect(422)).code).toBe('VALIDATION_FAILED');
      await w.app.get(TransitionTicket).execute({ actor: await ada(), ticketId, toStatusId: open });
      expect(w.problem(await post(ticketId, 'discard', w.agent(w.ada), { reason: 'SPAM' }).expect(409)).code).toBe('TICKET_NOT_DISCARDABLE');
      const other = await openTicket();
      await post(other, 'discard', w.agent(w.ada), { reason: 'SPAM' }).expect(200);
      expect(w.problem(await post(other, 'discard', w.agent(w.ada), { reason: 'SPAM' }).expect(409)).code).toBe('TICKET_NOT_DISCARDABLE');
    });
  });

  it('refuses a supervisor outside the owner team: they see the ticket, and it is not theirs to discard', async () => {
    const ticketId = await openTicket();
    expectErr(await discard(sam(), ticketId), TicketDiscardNotAllowedError);
    expect(await w.stored(ticketId)).toMatchObject({ state: 'PRODUCT' });
  });
});

import { describe, expect, it } from 'vitest';
import { AddStatus } from '../src/products/application/add-status.js';
import { ArchiveStatus } from '../src/products/application/archive-status.js';
import { SetDefaultNewStatus } from '../src/products/application/set-default-new-status.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { DiscardTicket } from '../src/ticketing/application/discard-ticket.js';
import { RestoreDiscardedTicket } from '../src/ticketing/application/restore-discarded-ticket.js';
import { TicketDiscardNotAllowedError, TicketNotRestorableError } from '../src/ticketing/domain/ticketing.errors.js';
import { adminOf, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';
import { expectErr, expectOk } from './support/result.js';

/**
 * Discarding a ticket and restoring it through the real wiring (ADR-0024): the roles, the 30 days, what the agent and the customer see, the
 * events and the audit trail, and the status it goes back to when the one it had was archived.
 */
describe('tickets through the app: discard and restore', () => {
  const w = ticketingWorld();

  const openTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const ada = async (): Promise<ActorRef> => ({ type: 'AGENT', agentId: w.ada, platformAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) });
  // The ids of the world are made for every test, so an actor is built when it is used.
  const sam = (): ActorRef => ({ type: 'AGENT', agentId: w.sam, platformAdmin: false, memberships: [{ productId: w.productA, role: 'SUPERVISOR' }], teamIds: [] });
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

  it('takes no message once discarded: the customer\'s message to it is refused as the ticket not being modifiable', async () => {
    const ticketId = await openTicket();
    expectOk(await discard(await ada(), ticketId));
    const res = await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'hello?' }).expect(409);
    expect(w.problem(res).code).toBe('TICKET_NOT_MODIFIABLE');
    expect(await w.count('messages')).toBe(1);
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

  it('refuses a supervisor outside the owner team: they see the ticket, and it is not theirs to discard', async () => {
    const ticketId = await openTicket();
    expectErr(await discard(sam(), ticketId), TicketDiscardNotAllowedError);
    expect(await w.stored(ticketId)).toMatchObject({ state: 'PRODUCT' });
  });
});

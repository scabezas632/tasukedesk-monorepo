import { describe, expect, it } from 'vitest';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { AssignTicket } from '../src/ticketing/application/assign-ticket.js';
import { TransitionTicket } from '../src/ticketing/application/transition-ticket.js';
import { JOHN, SECRET_BODY, SECRET_EMAIL, SECRET_EXTERNAL, SECRET_NAME, SECRET_NOTE, ticketingWorld } from './support/ticketing-world.js';
import { expectOk } from './support/result.js';

/** The messages of a ticket and what the system records about them, through the real app (docs/03, ADR-0021, golden rules 2 and 7). */
describe('tickets through the app: messages, notes, events and the audit trail', () => {
  const w = ticketingWorld();

  const openAsCustomer = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;

  describe('POST /v1/tickets/:id/messages (a customer writes on their ticket)', () => {
    it('adds a PUBLIC message: 201 with its id, counted on the ticket', async () => {
      const ticketId = await openAsCustomer();
      const res = await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'More details' }).expect(201);
      expect(res.body).toEqual({ id: expect.any(String) });
      expect(await w.stored(ticketId)).toMatchObject({ messageCount: 2 });
    });

    it('is the customer\'s alone: another customer gets a 404, an agent token and a key a 401', async () => {
      const ticketId = await openAsCustomer();
      await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer(JOHN)).send({ body: 'x' }).expect(404);
      await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), { ...w.agent(w.ada), 'product-key': w.productA }).send({ body: 'x' }).expect(401);
      await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), w.service(w.serviceKeyA)).send({ body: 'x' }).expect(401);
      expect(await w.count('messages')).toBe(1); // only the opening message
    });

    it('refuses a visibility or an author in the body, an empty body and one that is too long', async () => {
      const ticketId = await openAsCustomer();
      for (const body of [{ body: 'x', visibility: 'INTERNAL' }, { body: 'x', author: ticketId }, { body: '' }, { body: 'x'.repeat(20_001) }, {}]) {
        expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send(body).expect(422)).code).toBe('VALIDATION_FAILED');
      }
    });

    it('refuses a CLOSED ticket with a 409 problem: it is immutable', async () => {
      const ticketId = await openAsCustomer();
      const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
      const closed = catalog.statuses.find((s) => s.category === 'CLOSED')?.id as string;
      await w.connection.collection('tickets').updateOne({ _id: toBinary(ticketId) }, { $set: { statusId: toBinary(closed) } });
      expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'hola' }).expect(409)).code).toBe('TICKET_NOT_MODIFIABLE');
    });
  });

  // ADR-0035 §1, through the real wiring: the products context finds the REOPEN status by role, the ticket and the message are one transaction, and the audit trail keeps the move.
  describe('a customer message on a SOLVED ticket reopens it (ADR-0035)', () => {
    const catalogOf = async () => (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const adaActor = async (): Promise<ActorRef> => ({ type: 'AGENT', agentId: w.ada, platformAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) });
    /** Opens a ticket as the customer, takes it as Ada and solves it through the real transitions: NEW, then the status with the REOPEN role, then SOLVED. */
    const solvedTicket = async (): Promise<{ ticketId: string; reopen: string; solved: string }> => {
      const [ticketId, catalog] = [await openAsCustomer(), await catalogOf()];
      const [reopen, solved] = [catalog.statuses.find((s) => s.syncRole === 'REOPEN')?.id as string, catalog.statuses.find((s) => s.category === 'SOLVED')?.id as string];
      const actor = await adaActor();
      expectOk(await w.app.get(AssignTicket).execute({ actor, ticketId, assigneeId: w.ada }));
      for (const toStatusId of [reopen, solved]) expectOk(await w.app.get(TransitionTicket).execute({ actor, ticketId, toStatusId }));
      expect(await w.stored(ticketId)).toMatchObject({ statusCategory: 'SOLVED' });
      return { ticketId, reopen, solved };
    };

    it('adds the message and puts the ticket back in "En progreso" (the status with the REOPEN role), OPEN, with its assignee and team: 201 as for any message', async () => {
      const { ticketId, reopen } = await solvedTicket();
      const res = await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'Still broken' }).expect(201);
      expect(res.body).toEqual({ id: expect.any(String) });
      expect(await w.stored(ticketId)).toMatchObject({ statusId: toBinary(reopen), statusCategory: 'OPEN', workflowVersion: 1, assigneeId: toBinary(w.ada), ownerTeamId: toBinary(w.helpDeskA), messageCount: 2 });
      expect((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body).toMatchObject({ statusId: reopen, statusCategory: 'OPEN', assigneeId: w.ada });
    });

    it('moves it once: a second message on the reopened ticket is an ordinary one', async () => {
      const { ticketId } = await solvedTicket();
      await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'Still broken' }).expect(201);
      await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'And again' }).expect(201);
      expect(await w.count('outbox', { type: 'ticketing.ticket-reopened' })).toBe(1);
      expect(await w.stored(ticketId)).toMatchObject({ statusCategory: 'OPEN', messageCount: 3 });
    });

    it('records ticket-reopened as the system and the audit trail keeps ids and categories: no status name, no body, no address, no number', async () => {
      const { ticketId, reopen, solved } = await solvedTicket();
      const messageId = ((await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
      await w.dispatcher.drain();
      const trail = (await w.audit.listByAggregate('Ticket', ticketId)).filter((e) => e.eventType === 'ticketing.ticket-reopened');
      expect(trail.map((e) => [e.facts, e.actor])).toEqual([
        [{ ticketId, productId: w.productA, fromStatusId: solved, toStatusId: reopen, from: 'SOLVED', to: 'OPEN', messageId }, { type: 'SYSTEM', id: 'customer-message' }],
      ]);
      const everything = JSON.stringify([await w.connection.collection('outbox').find({}).toArray(), await w.connection.collection('audit_entries').find({}).toArray()]);
      for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, 'AAA-1', 'En progreso', 'Resuelto', 'Canary']) expect(everything, secret).not.toContain(secret);
    });

    it('does not reopen it for anybody but its customer: another customer is told it does not exist and nothing changes', async () => {
      const { ticketId } = await solvedTicket();
      await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer(JOHN)).send({ body: 'x' }).expect(404);
      expect(await w.stored(ticketId)).toMatchObject({ statusCategory: 'SOLVED', messageCount: 1 });
      expect(await w.count('outbox', { type: 'ticketing.ticket-reopened' })).toBe(0);
    });
  });

  describe('POST /v1/tickets/:id/notes (an agent leaves an internal note)', () => {
    it.each([
      ['an AGENT of the owner team', () => w.ada],
      ['a SUPERVISOR who is in no team', () => w.sam],
    ])('lets %s add an INTERNAL note: 201 with its id', async (_, who) => {
      const ticketId = await openAsCustomer();
      const res = await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(who())).send({ body: SECRET_NOTE }).expect(201);
      expect(res.body).toEqual({ id: expect.any(String) });
      expect(await w.count('messages', { visibility: 'INTERNAL' })).toBe(1);
    });

    it('tells a specialist, a platform admin without a membership and an agent of another product that the ticket does not exist', async () => {
      const ticketId = await openAsCustomer();
      for (const who of [w.grace, w.root, w.bob]) expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(who)).send({ body: 'x' }).expect(404)).code).toBe('TICKET_NOT_FOUND');
      expect(await w.count('messages', { visibility: 'INTERNAL' })).toBe(0);
    });

    it('is the agents\' alone: a customer token, a key and no credentials are refused at the door (401)', async () => {
      const ticketId = await openAsCustomer();
      await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), await w.customer()).send({ body: 'x' }).expect(401);
      await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.service(w.serviceKeyA)).send({ body: 'x' }).expect(401);
      await w.http.post(`/v1/tickets/${ticketId}/notes`).send({ body: 'x' }).expect(401);
    });

    it('never makes a note visible to the customer, whatever is sent: the visibility is the route\'s', async () => {
      const ticketId = await openAsCustomer();
      await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: SECRET_NOTE, visibility: 'PUBLIC' }).expect(422);
      await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: SECRET_NOTE }).expect(201);
      const customerView = await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200);
      expect(JSON.stringify(customerView.body)).not.toContain(SECRET_NOTE);
    });
  });

  describe('events and the audit trail (ADR-0021, golden rule 7)', () => {
    it('records ticket-opened, customer-message-added, internal-note-added and ticket-assigned with ids and facts only, none carrying personal data', async () => {
      const opened = await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, externalId: SECRET_EXTERNAL, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME } }).expect(201);
      const ticketId = (opened.body as { id: string }).id;
      // The token's address is the one the backend named, so it is the SAME contact (ADR-0032 step 2): they own the ticket.
      const messageId = ((await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
      const noteId = ((await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: SECRET_NOTE }).expect(201)).body as { id: string }).id;
      const adaActor: ActorRef = { type: 'AGENT', agentId: w.ada, platformAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) };
      expectOk(await w.app.get(AssignTicket).execute({ actor: adaActor, ticketId, assigneeId: w.ada }));
      await w.dispatcher.drain();

      const ticket = await w.audit.listByAggregate('Ticket', ticketId);
      expect(ticket.map((e) => [e.eventType, e.facts])).toEqual([
        ['ticketing.ticket-opened', { ticketId, productId: w.productA, ownerTeamId: w.helpDeskA, statusId: expect.any(String), priority: 'NORMAL', source: 'API', contactId: expect.any(String), topicId: null, messageId: expect.any(String), originKind: null, originTicketId: null, originMessageId: null }],
        ['ticketing.ticket-assigned', { ticketId, productId: w.productA, from: null, to: w.ada }],
      ]);
      expect(ticket[0]?.actor).toMatchObject({ type: 'SERVICE' });
      expect((await w.audit.listByAggregate('Message', messageId)).map((e) => [e.eventType, e.facts['visibility']])).toEqual([['ticketing.customer-message-added', 'PUBLIC']]);
      expect((await w.audit.listByAggregate('Message', noteId)).map((e) => [e.eventType, e.facts['visibility']])).toEqual([['ticketing.internal-note-added', 'INTERNAL']]);

      const everything = JSON.stringify([await w.connection.collection('outbox').find({}).toArray(), await w.connection.collection('audit_entries').find({}).toArray()]);
      for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, SECRET_NOTE, SECRET_EXTERNAL, 'AAA-1', '4242', 'Canary']) expect(everything, secret).not.toContain(secret);
      expect((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body).toMatchObject({ assigneeId: w.ada });
    });
  });
});

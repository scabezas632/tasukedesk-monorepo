import { customerMessageCreatedSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { AssignTicket } from '../src/ticketing/application/assign-ticket.js';
import { DiscardTicket } from '../src/ticketing/application/discard-ticket.js';
import { TransitionTicket } from '../src/ticketing/application/transition-ticket.js';
import { JOHN, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/**
 * What a customer message does on a CLOSED ticket and on a DISCARDED one, through the real app and a real replica set (ADR-0035 sections 2 and 3): a follow-up
 * ticket, the last ticket of a chain, a 409 that explains nothing, and the race between two messages that both want to open the follow-up.
 */
describe('tickets through the app: a customer writes on a CLOSED or a DISCARDED ticket', () => {
  const w = ticketingWorld();

  const openAsCustomer = async (body = SECRET_BODY): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body }).expect(201)).body as { id: string }).id;
  const catalogOf = async () => (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
  const adaActor = async (): Promise<ActorRef> => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, platformAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) });
  /** Sends the message and answers the response, whatever it is: `status` says what it must be. */
  const write = async (ticketId: string, body = 'Still broken', who?: Record<string, string>) => w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), who ?? (await w.customer())).send({ body }).then((res) => res);
  const status = <T extends { status: number; body: unknown }>(res: T, expected: number): T => {
    expect(res.status, JSON.stringify(res.body)).toBe(expected);
    return res;
  };
  /** Walks a ticket of the customer to CLOSED through the real transitions: the status with the REOPEN role, SOLVED, CLOSED. */
  const close = async (ticketId: string): Promise<void> => {
    const catalog = await catalogOf();
    const actor = await adaActor();
    const target = [catalog.statuses.find((s) => s.syncRole === 'REOPEN'), catalog.statuses.find((s) => s.category === 'SOLVED'), catalog.statuses.find((s) => s.category === 'CLOSED')];
    for (const status of target) expectOk(await w.app.get(TransitionTicket).execute({ actor, ticketId, toStatusId: status?.id as string }));
    expect(await w.stored(ticketId)).toMatchObject({ statusCategory: 'CLOSED' });
  };
  const closedTicket = async (): Promise<string> => {
    const ticketId = await openAsCustomer();
    await close(ticketId);
    return ticketId;
  };
  const received = async (ticketId: string, body?: string): Promise<string> => {
    const res = status(await write(ticketId, body), 201);
    return customerMessageCreatedSchema.parse(res.body).ticketId;
  };

  describe('a CLOSED ticket: a message opens a follow-up (section 2)', () => {
    it('opens a ticket of the same product and contact, with a number of its own, that message as its first one and the closed ticket as its origin: 201 names the ticket that received it', async () => {
      const closed = await closedTicket();
      const before = await w.stored(closed);
      const res = status(await write(closed, SECRET_BODY), 201);
      const { id: messageId, ticketId } = customerMessageCreatedSchema.parse(res.body);
      expect(ticketId).not.toBe(closed);
      expect(await w.stored(ticketId)).toMatchObject({
        number: 'AAA-2',
        productId: toBinary(w.productA),
        ownerTeamId: toBinary(w.helpDeskA),
        contactId: before?.['contactId'],
        source: 'WEB',
        statusCategory: 'NEW',
        workflowVersion: 1,
        messageCount: 1,
        assigneeId: null,
        origin: { kind: 'FOLLOW_UP', ticketId: toBinary(closed), messageId: null },
      });
      const first = await w.connection.collection('messages').find({ ticketId: toBinary(ticketId) }).toArray();
      expect(first).toHaveLength(1);
      expect(first[0]).toMatchObject({ _id: toBinary(messageId), visibility: 'PUBLIC', author: { type: 'CONTACT' } });
    });

    it('leaves the closed ticket exactly as it was: still CLOSED, same version, no new message', async () => {
      const closed = await closedTicket();
      const before = await w.stored(closed);
      status(await write(closed), 201);
      expect(await w.stored(closed)).toEqual(before);
    });

    it('is the customer\'s to follow: they read the follow-up with the message they wrote, and the closed ticket still', async () => {
      const closed = await closedTicket();
      const followUp = await received(closed, 'it happens again');
      const view = (await w.as(w.http.get(`/v1/tickets/${followUp}`), await w.customer()).expect(200)).body as { viewer: string; messages: Array<{ body: string; author: string }> };
      expect(view).toMatchObject({ viewer: 'CONTACT', messages: [{ body: 'it happens again', author: 'CUSTOMER' }] });
      await w.as(w.http.get(`/v1/tickets/${closed}`), await w.customer()).expect(200);
    });

    // The title used to promise that the agent "reads where it came from". The agent's view (`AgentTicketView`) has no `origin`: nothing in docs/03, docs/04 or
    // ADR-0035 asks for it, and adding one is a change of the contract that is not made here. The origin is a fact of the ticket (and of `TicketOpened`), which the
    // store has, so that is what is asserted, next to what the agent does read.
    it('is the help desk\'s: the agents of the owner team see the follow-up, and the ticket records the one it continues', async () => {
      const closed = await closedTicket();
      const followUp = await received(closed);
      const view = (await w.as(w.http.get(`/v1/tickets/${followUp}`), w.agent(w.ada)).expect(200)).body as Record<string, unknown>;
      expect(view).toMatchObject({ viewer: 'AGENT', ownerTeamId: w.helpDeskA, statusCategory: 'NEW' });
      expect(view).not.toHaveProperty('origin'); // not part of the agent's view (see above)
      expect(await w.stored(followUp)).toMatchObject({ origin: { kind: 'FOLLOW_UP', ticketId: toBinary(closed) } });
    });

    it('does not open a second ticket for a second answer: it goes to the follow-up that is still open', async () => {
      const closed = await closedTicket();
      const first = await received(closed, 'first');
      expect(await received(closed, 'second')).toBe(first);
      expect(await received(first, 'third')).toBe(first); // writing straight on the follow-up is an ordinary message
      expect(await w.count('tickets')).toBe(2);
      expect(await w.stored(first)).toMatchObject({ messageCount: 3 });
    });

    it('chains a new follow-up off the last one once that is CLOSED too, whichever ticket of the chain the customer writes on', async () => {
      const closed = await closedTicket();
      const first = await received(closed);
      await close(first);
      const second = await received(closed, 'and again');
      expect(second).not.toBe(first);
      expect(await w.stored(second)).toMatchObject({ number: 'AAA-3', origin: { kind: 'FOLLOW_UP', ticketId: toBinary(first) } });
      expect(await received(first, 'from the middle of the chain')).toBe(second);
      expect(await w.count('tickets')).toBe(3);
    });

    it('applies the reopening of a SOLVED follow-up: the message goes there and the follow-up is OPEN again', async () => {
      const closed = await closedTicket();
      const followUp = await received(closed);
      const solved = (await catalogOf()).statuses.find((s) => s.category === 'SOLVED')?.id as string;
      const actor = await adaActor();
      expectOk(await w.app.get(AssignTicket).execute({ actor, ticketId: followUp, assigneeId: w.ada }));
      for (const toStatusId of [(await catalogOf()).statuses.find((s) => s.syncRole === 'REOPEN')?.id as string, solved]) expectOk(await w.app.get(TransitionTicket).execute({ actor, ticketId: followUp, toStatusId }));
      expect(await received(closed, 'still')).toBe(followUp);
      expect(await w.stored(followUp)).toMatchObject({ statusCategory: 'OPEN', assigneeId: toBinary(w.ada) });
      expect(await w.count('tickets')).toBe(2);
    });

    it('is only for the customer who owns the ticket: another one is told it does not exist, and nothing is opened', async () => {
      const closed = await closedTicket();
      status(await write(closed, 'x', await w.customer(JOHN)), 404);
      expect(await w.count('tickets')).toBe(1);
    });

    it('is refused with 409 PRODUCT_NOT_ACCEPTING_TICKETS when the product takes no tickets any more, writing nothing and spending no number', async () => {
      const closed = await closedTicket();
      await w.connection.collection('teams').updateOne({ _id: toBinary(w.helpDeskA) }, { $set: { level: 2 } }); // the product has no level-1 team any more: it takes no tickets (ADR-0020), and its customers still authenticate
      const res = status(await write(closed), 409);
      expect(w.problem(res).code).toBe('PRODUCT_NOT_ACCEPTING_TICKETS');
      expect([await w.count('tickets'), await w.count('messages')]).toEqual([1, 1]);
      expect(await w.connection.collection('counters').findOne({ _id: `${TEST_TENANT_ID}:AAA` as never })).toMatchObject({ seq: 1 }); // the counter of AAA (in the tenant of the test) stayed where the first ticket left it
    });
  });

  // Two messages can arrive at once. The follow-up of a ticket is unique (a unique index of the store): the one that loses reads the winner, in a new
  // transaction, and adds its message there. Never two follow-ups, never a lost message, never a 5xx.
  describe('two messages at once on a CLOSED ticket', () => {
    it.each([1, 2, 3, 4])('open one follow-up between them and both messages end up in it (round %i)', async () => {
      const closed = await closedTicket();
      const customer = await w.customer();
      const [a, b] = await Promise.all([write(closed, 'one', customer), write(closed, 'two', customer)]);
      expect([a.status, b.status]).toEqual([201, 201]);
      const [first, second] = [customerMessageCreatedSchema.parse(a.body), customerMessageCreatedSchema.parse(b.body)];
      expect(first.ticketId).toBe(second.ticketId);
      expect(first.id).not.toBe(second.id);
      expect(await w.count('tickets', { 'origin.kind': 'FOLLOW_UP' })).toBe(1);
      expect(await w.count('tickets')).toBe(2);
      expect(await w.stored(first.ticketId)).toMatchObject({ messageCount: 2 });
      expect(await w.count('messages', { ticketId: toBinary(first.ticketId) })).toBe(2);
      expect(await w.count('outbox', { type: 'ticketing.ticket-opened', 'payload.originKind': 'FOLLOW_UP' })).toBe(1);
      await w.connection.collection('tickets').deleteMany({});
    });
  });

  describe('a DISCARDED ticket does not reopen (section 3)', () => {
    it('answers 409 CONVERSATION_CLOSED for a ticket that was discarded, and stores nothing: no message, no ticket, no number', async () => {
      const ticketId = await openAsCustomer();
      expectOk(await w.app.get(DiscardTicket).execute({ actor: await adaActor(), ticketId, reason: 'SPAM' }));
      const res = status(await write(ticketId, SECRET_BODY), 409);
      expect(w.problem(res)).toMatchObject({ code: 'CONVERSATION_CLOSED', status: 409 });
      expect(JSON.stringify(res.body)).not.toMatch(/discard|spam|automated|not_support/i);
      expect([await w.count('tickets'), await w.count('messages'), await w.count('outbox', { type: 'ticketing.customer-message-added' })]).toEqual([1, 1, 0]);
    });

    it('answers it too when the chain of a CLOSED ticket ends in a discarded follow-up', async () => {
      const closed = await closedTicket();
      const followUp = await received(closed);
      expectOk(await w.app.get(DiscardTicket).execute({ actor: await adaActor(), ticketId: followUp, reason: 'NOT_SUPPORT' }));
      expect(w.problem(status(await write(closed), 409)).code).toBe('CONVERSATION_CLOSED');
      expect(await w.count('tickets')).toBe(2);
    });
  });

  describe('events and the audit trail (ADR-0021, golden rule 7)', () => {
    it('announces the follow-up with ticket-opened (naming the closed ticket by id) and nothing else, and the audit trail keeps ids: no body, address, name or number', async () => {
      const closed = await closedTicket();
      const { id: messageId, ticketId } = (status(await write(closed, SECRET_BODY), 201)).body as { id: string; ticketId: string };
      await w.dispatcher.drain();
      const trail = await w.audit.listByAggregate('Ticket', ticketId);
      expect(trail.map((e) => [e.eventType, e.actor.type, e.facts])).toEqual([
        [
          'ticketing.ticket-opened',
          'CONTACT',
          { ticketId, productId: w.productA, ownerTeamId: w.helpDeskA, statusId: expect.any(String), priority: 'NORMAL', source: 'WEB', contactId: expect.any(String), topicId: null, messageId, originKind: 'FOLLOW_UP', originTicketId: closed, originMessageId: null },
        ],
      ]);
      expect(await w.audit.listByAggregate('Message', messageId)).toEqual([]); // its first message is not announced as a customer message
      const everything = JSON.stringify([await w.connection.collection('outbox').find({}).toArray(), await w.connection.collection('audit_entries').find({}).toArray()]);
      for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, 'AAA-1', 'AAA-2', 'Canary']) expect(everything, secret).not.toContain(secret);
    });
  });
});

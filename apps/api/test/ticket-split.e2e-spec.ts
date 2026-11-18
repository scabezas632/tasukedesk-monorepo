import { ticketOpenedSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import type request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import type { SupportMailboxRepository } from '../src/email/domain/support-mailbox.repository.js';
import { SupportMailbox } from '../src/email/domain/support-mailbox.js';
import { SUPPORT_MAILBOX_REPOSITORY } from '../src/email/email.tokens.js';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../src/shared/kernel/domain-context.js';
import type { SealedSecret } from '../src/shared/kernel/sealed-secret.js';
import { DOMAIN_CONTEXT_FACTORY } from '../src/shared/shared.tokens.js';
import { DiscardTicket } from '../src/ticketing/application/discard-ticket.js';
import { admin, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, SECRET_NOTE, ticketingWorld, UNKNOWN } from './support/ticketing-world.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/**
 * Splitting a message into a new ticket through the real app (ADR-0035 section 5): who may, what it makes, that it is idempotent, and what the events and the
 * audit trail say. The route is the agents' alone (a Tasuke access token), and a customer or a key is refused at the door.
 */
describe('tickets through the app: POST /v1/tickets/:id/messages/:messageId/split', () => {
  const w = ticketingWorld();

  const openAsCustomer = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: 'My invoice is wrong' }).expect(201)).body as { id: string }).id;
  /** A ticket with its opening message, an internal note by Ada and a later message of the customer that is a new problem. */
  const thread = async (): Promise<{ ticketId: string; question: string; note: string; second: string }> => {
    const ticketId = await openAsCustomer();
    const note = ((await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: SECRET_NOTE }).expect(201)).body as { id: string }).id;
    const second = ((await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    const [question] = await w.connection.collection('messages').find({ ticketId: toBinary(ticketId) }).sort({ createdAt: 1 }).toArray();
    return { ticketId, question: fromBinary(question?.['_id'] as never), note, second };
  };
  const split = (ticketId: string, messageId: string, who: Record<string, string>) => w.as(w.http.post(`/v1/tickets/${ticketId}/messages/${messageId}/split`), who);
  const adaActor = async (): Promise<ActorRef> => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) });

  it('makes a ticket of the message: 201 with its id and number; the origin names the ticket and the message, the owner is the current help desk and the body is copied', async () => {
    const { ticketId, second } = await thread();
    const res = await split(ticketId, second, w.agent(w.ada)).expect(201);
    expect(ticketOpenedSchema.parse(res.body)).toEqual(res.body);
    const { id } = res.body as { id: string; number: string };
    expect(res.body).toMatchObject({ number: 'AAA-2' });
    expect(await w.stored(id)).toMatchObject({
      productId: toBinary(w.productA),
      ownerTeamId: toBinary(w.helpDeskA),
      source: 'WEB',
      statusCategory: 'NEW',
      messageCount: 1,
      assigneeId: null,
      origin: { kind: 'SPLIT', ticketId: toBinary(ticketId), messageId: toBinary(second) },
    });
    const copies = await w.connection.collection('messages').find({ ticketId: toBinary(id) }).toArray();
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ visibility: 'PUBLIC', author: { type: 'CONTACT' }, pii: { body: SECRET_BODY } });
    // A message of its own, compared as decoded ids (canonical text on both sides). A split that MOVED the message would give the copy the id of the original.
    expect(fromBinary(copies[0]?.['_id'] as never)).not.toBe(second);
    expect(await w.count('messages', { _id: toBinary(second), ticketId: toBinary(ticketId) })).toBe(1); // and the original is still on its own ticket
  });

  it('leaves the original untouched: the same version, status and messages, and the message where it was', async () => {
    const { ticketId, second } = await thread();
    const before = await w.stored(ticketId);
    const messagesBefore = await w.count('messages', { ticketId: toBinary(ticketId) });
    await split(ticketId, second, w.agent(w.ada)).expect(201);
    expect(await w.stored(ticketId)).toEqual(before);
    expect(await w.count('messages', { ticketId: toBinary(ticketId) })).toBe(messagesBefore);
  });

  it('is idempotent: the second time answers the ticket of the first with 200, writing nothing, also for another agent who may', async () => {
    const { ticketId, second } = await thread();
    const first = (await split(ticketId, second, w.agent(w.ada)).expect(201)).body as { id: string; number: string };
    const [tickets, messages, events] = [await w.count('tickets'), await w.count('messages'), await w.count('outbox')];
    const again = await split(ticketId, second, w.agent(w.ada)).expect(200);
    expect(again.body).toEqual(first);
    expect((await split(ticketId, second, w.agent(w.sam)).expect(200)).body).toEqual(first); // a SUPERVISOR outside the team may add a note, so may split
    expect([await w.count('tickets'), await w.count('messages'), await w.count('outbox')]).toEqual([tickets, messages, events]);
  });

  it('splits another message of the same ticket into another ticket', async () => {
    const { ticketId, question, second } = await thread();
    const a = (await split(ticketId, second, w.agent(w.ada)).expect(201)).body as { id: string };
    const b = (await split(ticketId, question, w.agent(w.ada)).expect(201)).body as { id: string };
    expect(a.id).not.toBe(b.id);
  });

  it('is for who may add an internal note: a specialist, a platform admin without a membership and another product\'s agent are told the ticket does not exist', async () => {
    const { ticketId, second } = await thread();
    for (const who of [w.grace, w.root, w.bob]) expect(w.problem(await split(ticketId, second, w.agent(who)).expect(404)).code).toBe('TICKET_NOT_FOUND');
    expect(await w.count('tickets')).toBe(1);
  });

  it('is the agents\' alone: a customer token, a key and no credentials are refused at the door (401)', async () => {
    const { ticketId, second } = await thread();
    await split(ticketId, second, await w.customer()).expect(401);
    await split(ticketId, second, w.service(w.serviceKeyA)).expect(401);
    await w.http.post(`/v1/tickets/${ticketId}/messages/${second}/split`).expect(401);
    expect(await w.count('tickets')).toBe(1);
  });

  it('refuses an internal note with 422 MESSAGE_NOT_SPLITTABLE, and a message that is not the ticket\'s (or not an id) with 404 MESSAGE_NOT_FOUND', async () => {
    const { ticketId, note } = await thread();
    const other = await openAsCustomer();
    const otherMessage = ((await w.as(w.http.post(`/v1/tickets/${other}/messages`), await w.customer()).send({ body: 'elsewhere' }).expect(201)).body as { id: string }).id;
    const refused = await split(ticketId, note, w.agent(w.ada)).expect(422);
    expect(w.problem(refused).code).toBe('MESSAGE_NOT_SPLITTABLE');
    expect(JSON.stringify(refused.body)).not.toContain(SECRET_NOTE);
    for (const messageId of [otherMessage, '00000000-0000-7000-8000-0000000000ee', 'sigue-sin-andar']) {
      const res = await split(ticketId, messageId, w.agent(w.ada)).expect(404);
      expect(w.problem(res).code).toBe('MESSAGE_NOT_FOUND');
      expect(JSON.stringify([res.body.detail, res.body.errors])).not.toContain(messageId);
    }
    expect(await w.count('tickets')).toBe(2); // the two tickets the customer opened
  });

  it('refuses a DISCARDED ticket with 409 and writes nothing', async () => {
    const { ticketId, second } = await thread();
    expectOk(await w.app.get(DiscardTicket).execute({ actor: await adaActor(), ticketId, reason: 'NOT_SUPPORT' }));
    expect(w.problem(await split(ticketId, second, w.agent(w.ada)).expect(409)).code).toBe('TICKET_NOT_MODIFIABLE');
    expect(await w.count('tickets')).toBe(1);
  });

  it('records ticket-opened with the origin by id and the agent as its actor, and the audit trail keeps ids: no body, note, address, name or number', async () => {
    const { ticketId, second } = await thread();
    const { id } = (await split(ticketId, second, w.agent(w.ada)).expect(201)).body as { id: string };
    await w.dispatcher.drain();
    const trail = await w.audit.listByAggregate('Ticket', id);
    expect(trail.map((e) => [e.eventType, e.actor, e.facts])).toEqual([
      [
        'ticketing.ticket-opened',
        { type: 'AGENT', id: w.ada },
        { ticketId: id, productId: w.productA, ownerTeamId: w.helpDeskA, statusId: expect.any(String), priority: 'NORMAL', source: 'WEB', contactId: expect.any(String), topicId: null, messageId: expect.any(String), originKind: 'SPLIT', originTicketId: ticketId, originMessageId: second },
      ],
    ]);
    expect(await w.audit.listByAggregate('Ticket', ticketId).then((entries) => entries.map((e) => e.eventType))).not.toContain('ticketing.ticket-split'); // the original records nothing
    const everything = JSON.stringify([await w.connection.collection('outbox').find({}).toArray(), await w.connection.collection('audit_entries').find({}).toArray()]);
    for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, SECRET_NOTE, 'AAA-1', 'AAA-2', 'Canary']) expect(everything, secret).not.toContain(secret);
  });

  it('lets two agents split the same message at once: one ticket between them, 201 for one and 200 for the other, never a 5xx', async () => {
    const { ticketId, second } = await thread();
    const [a, b] = await Promise.all([split(ticketId, second, w.agent(w.ada)), split(ticketId, second, w.agent(w.sam))]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect((a.body as { id: string }).id).toBe((b.body as { id: string }).id);
    expect(await w.count('tickets', { 'origin.kind': 'SPLIT' })).toBe(1);
  });

  describe('to another product (ADR-0095 §10)', () => {
    /** What the agent writes as the reason: an internal note in both tickets, never echoed by a problem, an event or the audit trail. */
    const SECRET_REASON = 'Canary reason: the customer asks about the other product';
    const toB = (extra: object = {}) => ({ productId: w.productB, reason: SECRET_REASON, ...extra });
    const splitTo = (ticketId: string, messageId: string, body: object, who = w.agent(w.ada)): request.Test => split(ticketId, messageId, who).send(body);
    /** The problem of a refusal, asserting it carries no value of the request (golden rule 7). */
    const refused = (res: request.Response, ...values: string[]) => {
      const text = JSON.stringify(res.body);
      for (const value of [SECRET_REASON, SECRET_NOTE, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, w.productB, ...values]) expect(text, value).not.toContain(value);
      return w.problem(res);
    };
    const connectMailboxOf = async (productId: string, mode: 'ACTIVE' | 'READ_ONLY' = 'ACTIVE'): Promise<void> => {
      const ctx = w.app.get<DomainContextFactory>(DOMAIN_CONTEXT_FACTORY).create({ actor: admin });
      const mailbox = expectOk(SupportMailbox.register({ address: 'soporte-b@acme.example.com', aliases: [], productId }, ctx));
      mailbox.connect('v1.sealed' as SealedSecret, ctx);
      if (mode === 'READ_ONLY') expectOk(mailbox.update({ mode: 'READ_ONLY' }, ctx));
      expectOk(await w.app.get<SupportMailboxRepository>(SUPPORT_MAILBOX_REPOSITORY).save(mailbox));
    };
    const clearMailboxes = async (): Promise<void> => {
      await w.connection.collection('support_mailboxes').deleteMany({});
      await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('mailbox_addresses').deleteMany({});
    };
    afterEach(clearMailboxes); // a connected mailbox outlives the world's per-test cleanup, even after a failed assertion
    const asEmailTicket = (ticketId: string) => w.connection.collection('tickets').updateOne({ _id: toBinary(ticketId) }, { $set: { source: 'EMAIL' } });
    const notesOf = async (ticketId: string) => (await w.connection.collection('messages').find({ ticketId: toBinary(ticketId), visibility: 'INTERNAL' }).toArray()).map((note) => (note['pii'] as { body?: string } | undefined)?.body);

    it('opens the new ticket in the destination with a copy of the message and the reason as a note in both tickets: 201 with its number there', async () => {
      const { ticketId, second } = await thread();
      const res = await splitTo(ticketId, second, toB()).expect(201);
      const { id } = ticketOpenedSchema.parse(res.body);
      expect(res.body).toMatchObject({ number: 'BBB-1' });
      expect(await w.stored(id)).toMatchObject({ productId: toBinary(w.productB), statusCategory: 'NEW', messageCount: 2, assigneeId: null, origin: { kind: 'SPLIT', ticketId: toBinary(ticketId), messageId: toBinary(second) } });
      const copy = await w.connection.collection('messages').findOne({ ticketId: toBinary(id), visibility: 'PUBLIC' });
      expect(copy).toMatchObject({ author: { type: 'CONTACT' }, pii: { body: SECRET_BODY }, copiedFrom: { ticketId: toBinary(ticketId), messageId: toBinary(second) } });
      expect(await notesOf(id)).toEqual([SECRET_REASON]);
      expect(await notesOf(ticketId)).toEqual([SECRET_NOTE, SECRET_REASON]);
      expect(await w.stored(ticketId)).toMatchObject({ productId: toBinary(w.productA), state: 'PRODUCT' }); // alive in its product, not MOVED
      await w.dispatcher.drain();
      expect(await w.count('outbox', { type: 'ticketing.ticket-moved-to-product' })).toBe(0);
      const everything = JSON.stringify([await w.connection.collection('outbox').find({}).toArray(), await w.connection.collection('audit_entries').find({}).toArray()]);
      for (const secret of [SECRET_REASON, SECRET_BODY, SECRET_NOTE, SECRET_EMAIL, SECRET_NAME]) expect(everything, secret).not.toContain(secret);
    });

    it('splits a ticket that entered through a product group only into a current member of that group, which inherits its way in: 409 PRODUCT_NOT_IN_TICKET_GROUP otherwise (ADR-0116 §13)', async () => {
      const GROUP = '00000000-0000-7000-8000-0000000000d1';
      const ALIAS = '00000000-0000-7000-8000-0000000000d3';
      const { ticketId, second } = await thread();
      const tenantId: unknown = (await w.stored(ticketId))?.['tenantId'];
      const at = new Date('2026-11-17T09:00:00.000Z');
      const groups = w.connection.collection('product_groups');
      await groups.insertOne({ _id: toBinary(GROUP) as never, tenantId, version: 1, name: 'Portal Acme', members: [toBinary(w.productA)], aliases: [], createdAt: at, updatedAt: at });
      try {
        await w.connection.collection('tickets').updateOne({ _id: toBinary(ticketId) }, { $set: { groupId: toBinary(GROUP), aliasId: toBinary(ALIAS), aliasLabel: 'Facturación' } });
        const before = await w.stored(ticketId);
        expect(refused(await splitTo(ticketId, second, toB()).expect(409), GROUP)).toMatchObject({ code: 'PRODUCT_NOT_IN_TICKET_GROUP' });
        expect(await w.stored(ticketId)).toEqual(before);
        expect(await w.count('tickets', { 'origin.kind': 'SPLIT' })).toBe(0);

        await groups.updateOne({ _id: toBinary(GROUP) }, { $push: { members: toBinary(w.productB) } as never });
        const { id } = ticketOpenedSchema.parse((await splitTo(ticketId, second, toB()).expect(201)).body);
        expect(await w.stored(id)).toMatchObject({ productId: toBinary(w.productB), groupId: toBinary(GROUP), aliasId: toBinary(ALIAS), aliasLabel: 'Facturación' });
      } finally {
        await groups.deleteMany({});
      }
    });

    it('is today\'s split with the ticket\'s own product: no reason needed, in that product, the original untouched', async () => {
      const { ticketId, second } = await thread();
      const before = await w.stored(ticketId);
      const res = await splitTo(ticketId, second, { productId: w.productA }).expect(201);
      expect(res.body).toMatchObject({ number: 'AAA-2' });
      expect(await w.stored((res.body as { id: string }).id)).toMatchObject({ productId: toBinary(w.productA), messageCount: 1 });
      expect(await w.stored(ticketId)).toEqual(before);
    });

    it('is idempotent: the same split again answers the first ticket with 200, whatever product it names', async () => {
      const { ticketId, second } = await thread();
      const first = (await splitTo(ticketId, second, toB()).expect(201)).body as { id: string; number: string };
      expect((await splitTo(ticketId, second, toB()).expect(200)).body).toEqual(first);
      expect((await split(ticketId, second, w.agent(w.ada)).expect(200)).body).toEqual(first);
      expect(await w.count('tickets', { productId: toBinary(w.productB) })).toBe(1);
    });

    it('is the owner help desk\'s: a supervisor outside it gets 403 SPLIT_NOT_ALLOWED, though it may split within the product', async () => {
      const { ticketId, second } = await thread();
      expect(refused(await splitTo(ticketId, second, toB(), w.agent(w.sam)).expect(403))).toMatchObject({ code: 'SPLIT_NOT_ALLOWED' });
      expect(await w.count('tickets')).toBe(1);
    });

    it('refuses a destination that is no product of the organization (404) or takes no tickets (409), never naming it', async () => {
      const { ticketId, second } = await thread();
      expect(refused(await splitTo(ticketId, second, toB({ productId: UNKNOWN })).expect(404), UNKNOWN)).toMatchObject({ code: 'PRODUCT_NOT_FOUND' });
      expect(refused(await splitTo(ticketId, second, toB({ productId: w.productEmpty })).expect(409), w.productEmpty)).toMatchObject({ code: 'PRODUCT_NOT_ACCEPTING_TICKETS' });
      expect(await w.count('tickets')).toBe(1);
    });

    it('needs a reason with another product: 422 INVALID_TICKET_DATA (reason) without one, and 422 VALIDATION_FAILED for a field outside the contract', async () => {
      const { ticketId, second } = await thread();
      expect(refused(await splitTo(ticketId, second, { productId: w.productB }).expect(422))).toMatchObject({ code: 'INVALID_TICKET_DATA', field: 'reason' });
      expect(refused(await splitTo(ticketId, second, toB({ ownerTeamId: UNKNOWN })).expect(422), UNKNOWN)).toMatchObject({ code: 'VALIDATION_FAILED' });
      expect(await w.count('tickets')).toBe(1);
    });

    it('refuses an e-mail ticket to a product without a usable mailbox, a READ_ONLY one too: 409 TICKET_NOT_MOVABLE (DESTINATION_HAS_NO_MAILBOX), 201 once it has one', async () => {
      await clearMailboxes();
      const { ticketId, second } = await thread();
      await asEmailTicket(ticketId);
      expect(refused(await splitTo(ticketId, second, toB()).expect(409))).toMatchObject({ code: 'TICKET_NOT_MOVABLE', reason: 'DESTINATION_HAS_NO_MAILBOX' });
      await connectMailboxOf(w.productB, 'READ_ONLY');
      expect(refused(await splitTo(ticketId, second, toB()).expect(409))).toMatchObject({ code: 'TICKET_NOT_MOVABLE', reason: 'DESTINATION_HAS_NO_MAILBOX' });
      expect(await w.count('tickets')).toBe(1);
      await clearMailboxes();
      await connectMailboxOf(w.productB);
      expect((await splitTo(ticketId, second, toB()).expect(201)).body).toMatchObject({ number: 'BBB-1' });
    });
  });
});

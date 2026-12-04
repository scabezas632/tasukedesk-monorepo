import { problemDetailsSchema, replyCancelledSchema, replyScheduledSchema, ticketActivityPageSchema, ticketParticipantsSchema } from '@tasuke/contracts';
import type request from 'supertest';
import { describe, expect, it } from 'vitest';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { JOHN, SECRET_BODY, SECRET_EMAIL, UNKNOWN, ticketingWorld } from './support/ticketing-world.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const BOSS = 'boss.canary@acme.example.com';
const SUPPLIER = 'it.canary@supplier.example.org';

/**
 * Who a reply goes in copy to, through the real app (ADR-0127): `GET /v1/tickets/:id/participants` gives the count to every agent who reads the ticket and the addresses
 * only to the members of its owner help desk team (ADR-0057 §3), never cached. The ticket's contact is the reply's `To`, never one of them.
 */
describe('the participants of a ticket through the app (ADR-0127)', () => {
  const w = ticketingWorld();

  const openFor = async (claims: Record<string, unknown> = {}): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer(claims)).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  /** The e-mail side of the ticket as the e-mail channel stores it (ADR-0048 §4): the contact's address may be among the participants. */
  const converse = (ticketId: string, participants: readonly string[]) =>
    w.connection.collection('email_conversations').insertOne({ _id: toBinary(ticketId) as never, version: 1, tenantId: toBinary(TEST_TENANT_ID), senderAuthenticated: true, threads: [], pii: { participants: [...participants] } });
  const participants = (ticketId: string, who: Record<string, string>): request.Test => w.as(w.http.get(`/v1/tickets/${ticketId}/participants`), who);

  it('gives the owner help desk the addresses in arrival order, the contact of the product named, never the ticket contact, and is never cached', async () => {
    const johnsTicket = await openFor(JOHN); // John is now a contact product A knows
    await w.dispatcher.drain();
    const ticketId = await openFor();
    await converse(ticketId, [SECRET_EMAIL, JOHN.email, BOSS, SUPPLIER]);

    const res = await participants(ticketId, w.agent(w.ada)).expect(200);

    expect(res.headers['cache-control']).toBe('no-store');
    const johnId = fromBinary((await w.stored(johnsTicket))?.['contactId'] as never);
    expect(ticketParticipantsSchema.parse(res.body)).toEqual({
      count: 3,
      participants: [{ address: JOHN.email, contactId: johnId, displayName: JOHN.name }, { address: BOSS }, { address: SUPPLIER }],
    });
    expect(JSON.stringify(res.body)).not.toContain(SECRET_EMAIL);
  });

  it.each([
    ['a supervisor outside the help desk team', () => w.sam],
    ['an agent of the product in another team', () => w.grace],
  ])('gives %s the count and no address at all', async (_, who) => {
    const ticketId = await openFor();
    await converse(ticketId, [BOSS, SUPPLIER]);

    const res = await participants(ticketId, w.agent(who())).expect(200);

    expect(res.body).toEqual({ count: 2 });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(res.body)).not.toMatch(/@/);
  });

  it('answers a ticket that is not an e-mail one with nobody in copy', async () => {
    const ticketId = await openFor();

    expect((await participants(ticketId, w.agent(w.ada)).expect(200)).body).toEqual({ count: 0, participants: [] });
    expect((await participants(ticketId, w.agent(w.sam)).expect(200)).body).toEqual({ count: 0 });
  });

  it('is the 404 of reading the ticket for an agent of another product and for a ticket that does not exist, and 401 without a token', async () => {
    const ticketId = await openFor();
    await converse(ticketId, [BOSS]);

    const asOther = await participants(ticketId, w.agent(w.bob)).expect(404);
    const asTicket = await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.bob)).expect(404);
    expect(asOther.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(asOther.body).code).toBe(problemDetailsSchema.parse(asTicket.body).code);
    expect(JSON.stringify(asOther.body)).not.toContain(BOSS);
    expect(w.problem(await participants(UNKNOWN, w.agent(w.ada)).expect(404)).code).toBe('TICKET_NOT_FOUND');
    await w.http.get(`/v1/tickets/${ticketId}/participants`).expect(401);
  });

  describe('adding and removing people in copy (ADR-0141)', () => {
    const change = (ticketId: string, who: Record<string, string>, body: unknown): request.Test => w.as(w.http.patch(`/v1/tickets/${ticketId}/participants`), who).send(body as object);
    const NEWCOMER = 'vendor.canary@supplier.example.org';

    it('lets the owner help desk add and remove addresses, answers the new copy never cached, and tells the history how many, never who', async () => {
      const ticketId = await openFor();
      await converse(ticketId, [BOSS]);

      const res = await change(ticketId, w.agent(w.ada), { add: ['  Vendor.Canary@Supplier.example.org '], remove: [BOSS] }).expect(200);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(ticketParticipantsSchema.parse(res.body)).toEqual({ count: 1, participants: [{ address: NEWCOMER, awaitingFirstReply: true }] });
      expect(ticketParticipantsSchema.parse((await participants(ticketId, w.agent(w.ada)).expect(200)).body).participants).toEqual([{ address: NEWCOMER, awaitingFirstReply: true }]);
      await w.dispatcher.drain();
      const outbox = await w.connection.collection('outbox').find({ type: 'ticketing.ticket-participants-changed' }).toArray();
      expect(outbox.map((e): unknown => e.payload)).toEqual([{ ticketId, productId: w.productA, addedCount: 1, removedCount: 1 }]);
      const history = ticketActivityPageSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), w.agent(w.ada)).expect(200)).body);
      expect(history.items.filter((item) => item.type === 'PARTICIPANTS_CHANGED').map((item) => [item.actor, item])).toEqual([[{ type: 'AGENT', id: w.ada }, expect.objectContaining({ addedCount: 1, removedCount: 1 })]]);
      const everything = JSON.stringify([outbox, await w.connection.collection('audit_entries').find({}).toArray(), await w.connection.collection('ticket_activity').find({}).toArray(), history]);
      for (const address of [NEWCOMER, BOSS, SECRET_EMAIL]) expect(everything, address).not.toContain(address);
    });

    it('changes nothing, and records nothing, to add an address that is there', async () => {
      const ticketId = await openFor();
      await converse(ticketId, [BOSS]);

      await change(ticketId, w.agent(w.ada), { add: [BOSS], remove: ['nobody@acme.example.com'] }).expect(200);
      await w.dispatcher.drain();

      expect(await w.connection.collection('outbox').countDocuments({ type: 'ticketing.ticket-participants-changed' })).toBe(0);
    });

    it('is 403 PARTICIPANT_CHANGE_NOT_ALLOWED for who reads the ticket and is not of its help desk, and 404 for who does not read it', async () => {
      const ticketId = await openFor();
      await converse(ticketId, [BOSS]);

      expect(w.problem(await change(ticketId, w.agent(w.sam), { add: [NEWCOMER] }).expect(403)).code).toBe('PARTICIPANT_CHANGE_NOT_ALLOWED');
      expect(w.problem(await change(ticketId, w.agent(w.bob), { add: [NEWCOMER] }).expect(404)).code).toBe('TICKET_NOT_FOUND');
      expect(w.problem(await change(UNKNOWN, w.agent(w.ada), { add: [NEWCOMER] }).expect(404)).code).toBe('TICKET_NOT_FOUND');
      await w.http.patch(`/v1/tickets/${ticketId}/participants`).send({ add: [NEWCOMER] }).expect(401);
      expect((await participants(ticketId, w.agent(w.ada)).expect(200)).body).toEqual({ count: 1, participants: [{ address: BOSS }] });
    });

    it('is 409 TICKET_HAS_NO_EMAIL_CONVERSATION on a ticket that is not an e-mail one', async () => {
      const ticketId = await openFor();
      expect(w.problem(await change(ticketId, w.agent(w.ada), { add: [NEWCOMER] }).expect(409)).code).toBe('TICKET_HAS_NO_EMAIL_CONVERSATION');
    });

    it('is 422 for the ticket contact, a value that is not an address, and a body the schema refuses, without echoing the address', async () => {
      const ticketId = await openFor();
      await converse(ticketId, [BOSS]);

      const contact = await change(ticketId, w.agent(w.ada), { add: [SECRET_EMAIL] }).expect(422);
      expect(w.problem(contact).code).toBe('PARTICIPANT_IS_CONTACT');
      expect(JSON.stringify(contact.body)).not.toContain(SECRET_EMAIL);
      await change(ticketId, w.agent(w.ada), { add: ['not an address'] }).expect(422);
      await change(ticketId, w.agent(w.ada), { add: [NEWCOMER], contact: SECRET_EMAIL }).expect(422);
      expect((await participants(ticketId, w.agent(w.ada)).expect(200)).body).toEqual({ count: 1, participants: [{ address: BOSS }] });
    });

    it('is 422 PARTICIPANT_LIMIT_REACHED past the 50 a copy holds, and keeps the copy as it was', async () => {
      const ticketId = await openFor();
      await converse(ticketId, Array.from({ length: 50 }, (_, n) => `p${n}@acme.example.com`));

      expect(w.problem(await change(ticketId, w.agent(w.ada), { add: [NEWCOMER] }).expect(422)).code).toBe('PARTICIPANT_LIMIT_REACHED');
      expect(ticketParticipantsSchema.parse((await participants(ticketId, w.agent(w.ada)).expect(200)).body).count).toBe(50);
    });
  });

  // ADR-0141 §3, §8: the copy changes and the mark travel with a reply, are kept with it and come back with the undo; the copy of the ticket is not touched.
  describe('the copy changes of a reply (ADR-0141 §3, §8)', () => {
    const NEWCOMER = 'vendor.canary@supplier.example.org';
    const replyWith = (ticketId: string, body: Record<string, unknown>): request.Test => w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.ada)).send({ body: 'Hola', ...body });

    it('keeps them with the reply, gives them back with the undo, and never touches the copy of the ticket', async () => {
      const ticketId = await openFor();
      await converse(ticketId, [BOSS]);

      const { id } = replyScheduledSchema.parse((await replyWith(ticketId, { cc: { add: [NEWCOMER], remove: [BOSS] }, includeConversation: true }).expect(201)).body);
      const undone = replyCancelledSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/replies/${id}/cancel`), w.agent(w.ada)).expect(200)).body);

      expect(undone).toMatchObject({ id, body: 'Hola', cc: { add: [NEWCOMER], remove: [BOSS] }, includeConversation: true });
      expect((await participants(ticketId, w.agent(w.ada)).expect(200)).body).toEqual({ count: 1, participants: [{ address: BOSS }] });
      await w.dispatcher.drain();
      expect(JSON.stringify(await w.connection.collection('outbox').find({}).toArray())).not.toContain(NEWCOMER);
    });

    it('answers the undo of a reply that asked nothing without them, as before', async () => {
      const ticketId = await openFor();
      await converse(ticketId, [BOSS]);
      const { id } = replyScheduledSchema.parse((await replyWith(ticketId, {}).expect(201)).body);
      const undone = (await w.as(w.http.post(`/v1/tickets/${ticketId}/replies/${id}/cancel`), w.agent(w.ada)).expect(200)).body as Record<string, unknown>;
      expect(undone).not.toHaveProperty('cc');
      expect(undone).not.toHaveProperty('includeConversation');
    });

    it('is 409 TICKET_HAS_NO_EMAIL_CONVERSATION on a ticket that is not an e-mail one, and 422 for the contact', async () => {
      const web = await openFor();
      expect(w.problem(await replyWith(web, { cc: { add: [NEWCOMER] } }).expect(409)).code).toBe('TICKET_HAS_NO_EMAIL_CONVERSATION');
      expect(w.problem(await replyWith(web, { includeConversation: true }).expect(409)).code).toBe('TICKET_HAS_NO_EMAIL_CONVERSATION');
      await replyWith(web, {}).expect(201); // a reply that asks for neither is as before

      const email = await openFor();
      await converse(email, [BOSS]);
      expect(w.problem(await replyWith(email, { cc: { add: [SECRET_EMAIL] } }).expect(422)).code).toBe('PARTICIPANT_IS_CONTACT');
      await replyWith(email, { cc: { add: ['nope'] } }).expect(422);
    });
  });
});

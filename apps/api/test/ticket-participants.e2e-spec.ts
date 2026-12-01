import { problemDetailsSchema, ticketParticipantsSchema } from '@tasuke/contracts';
import type request from 'supertest';
import { describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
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
    const johnId = (await w.stored(johnsTicket))?.['contactId'];
    expect(ticketParticipantsSchema.parse(res.body)).toEqual({
      count: 3,
      participants: [{ address: JOHN.email, contactId: expect.any(String) as string, displayName: JOHN.name }, { address: BOSS }, { address: SUPPLIER }],
    });
    expect(toBinary((res.body as { participants: Array<{ contactId: string }> }).participants[0]?.contactId as string).equals(johnId as never)).toBe(true);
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
});

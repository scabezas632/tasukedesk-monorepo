import { contactListSchema, contactSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { CreateCompany } from '../src/contacts/application/create-company.js';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { LinkContactToCompany } from '../src/contacts/application/link-contact-to-company.js';
import { expectOk } from './support/result.js';
import { admin, adminOf, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

interface ContactWire {
  id: string;
  displayName: string;
  companyId: string | null;
  companyName: string | null;
  email?: string;
}
interface ContactPageWire {
  items: ContactWire[];
  nextCursor: string | null;
}

/**
 * The directory of contacts through the real app (ADR-0057): `GET /v1/contacts` and `GET /v1/contacts/:contactId`. Visibility is by product membership only; the address
 * travels only to the help desk of a product that knows the contact; a specialist's search never compares an address; the history is the ticket list, which shows each agent
 * only the tickets it may read.
 */
describe('contacts through the app: the directory', () => {
  const w = ticketingWorld();

  /** A ticket of product A from its backend: the contact is created by address, and the product knows it by the ticket once the event is handled. */
  const openInA = async (email = SECRET_EMAIL, displayName = SECRET_NAME, key = w.serviceKeyA): Promise<{ ticketId: string; contactId: string }> => {
    const res = await w.as(w.http.post('/v1/tickets'), w.service(key)).send({ body: SECRET_BODY, requester: { email, displayName } }).expect(201);
    const ticketId = (res.body as { id: string }).id;
    await w.dispatcher.drain();
    const ticket = await w.stored(ticketId);
    return { ticketId, contactId: fromBinary(ticket?.['contactId']) };
  };
  const list = (who: Headers, query = '') => w.as(w.http.get(`/v1/contacts${query}`), who);
  const page = async (who: Headers, query = ''): Promise<ContactPageWire> => contactListSchema.parse((await list(who, query).expect(200)).body) as ContactPageWire;
  /** The search is a POST whose text travels in the body: no personal data in a query string (decision of the product owner, 2026-10-15). */
  const search = (who: Headers, body: Record<string, unknown>) => w.as(w.http.post('/v1/contacts/search'), who).send(body);
  const found = async (who: Headers, body: Record<string, unknown>): Promise<ContactPageWire> => contactListSchema.parse((await search(who, body).expect(200)).body) as ContactPageWire;
  const read = (who: Headers, contactId: string) => w.as(w.http.get(`/v1/contacts/${contactId}`), who);

  it('gives the help desk of the product the contact with the address, and a specialist or a supervisor outside the help desk without it: the field is absent', async () => {
    const { contactId } = await openInA();
    expect((await page(w.agent(w.ada))).items).toEqual([{ id: contactId, displayName: SECRET_NAME, companyId: null, companyName: null, email: SECRET_EMAIL }]);
    expect(contactSchema.parse((await read(w.agent(w.ada), contactId).expect(200)).body)).toMatchObject({ email: SECRET_EMAIL });
    for (const who of [w.grace, w.sam]) {
      const listed = await list(w.agent(who)).expect(200);
      expect(listed.body).toEqual({ items: [{ id: contactId, displayName: SECRET_NAME, companyId: null, companyName: null }], nextCursor: null });
      const one = await read(w.agent(who), contactId).expect(200);
      expect(one.body).toEqual({ id: contactId, displayName: SECRET_NAME, companyId: null, companyName: null });
      expect(JSON.stringify([listed.body, one.body])).not.toContain(SECRET_EMAIL);
    }
  });

  it('shows the tenant admin without memberships and the agents of another product nothing: an empty page and a 404 that says nothing', async () => {
    const { contactId } = await openInA();
    for (const who of [w.root, w.bob]) {
      expect(await page(w.agent(who))).toEqual({ items: [], nextCursor: null });
      const res = await read(w.agent(who), contactId).expect(404);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(w.problem(res).code).toBe('CONTACT_NOT_FOUND');
      expect(JSON.stringify(res.body)).not.toContain(SECRET_EMAIL);
    }
    const missing = await read(w.agent(w.ada), '00000000-0000-7000-8000-0000000000ff').expect(404);
    expect(w.problem(missing).code).toBe('CONTACT_NOT_FOUND');
    expect(w.problem(await read(w.agent(w.ada), 'jane@acme').expect(404)).code).toBe('CONTACT_NOT_FOUND');
  });

  it('lists only the contacts the products of the agent know: a customer of product B is not in A\'s directory', async () => {
    const jane = await openInA();
    const john = await openInA('john.canary@other.example.org', 'John Canary', w.serviceKeyB);
    expect((await page(w.agent(w.ada))).items.map((c) => c.id)).toEqual([jane.contactId]);
    expect((await page(w.agent(w.bob))).items.map((c) => c.id)).toEqual([john.contactId]);
  });

  it('lets the help desk search by the address and by the name; a specialist by the name, and an address it types compares nothing', async () => {
    const { contactId } = await openInA();
    expect((await found(w.agent(w.ada), { q: 'jane.canary@acme' })).items.map((c) => c.id)).toEqual([contactId]);
    expect((await found(w.agent(w.ada), { q: 'CANARY' })).items.map((c) => c.id)).toEqual([contactId]);
    expect((await found(w.agent(w.grace), { q: 'jane can' })).items).toEqual([{ id: contactId, displayName: SECRET_NAME, companyId: null, companyName: null }]);
    const known = await found(w.agent(w.grace), { q: SECRET_EMAIL });
    const unknown = await found(w.agent(w.grace), { q: 'nobody@acme.example.com' });
    expect(known).toEqual({ items: [], nextCursor: null });
    expect(unknown).toEqual(known); // no oracle: the same answer whether the address belongs to a customer or not
  });

  // R3 review (privacy): Ada is help desk in A; given a role in B she is a specialist there. An address only B knows must not be confirmable through her search.
  it('gives an agent who is help desk in A and specialist in B the same answer for an address only B knows as for one nobody has', async () => {
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: w.ada, productId: w.productB, role: 'AGENT' }));
    const onlyB = await openInA('only.b.canary@other.example.org', 'Zed Canary', w.serviceKeyB);
    const { contactId: inA } = await openInA();
    expect((await page(w.agent(w.ada))).items.map((c) => c.id).sort()).toEqual([onlyB.contactId, inA].sort()); // she sees both
    const answers = [];
    for (const q of ['only.b.canary@other.example.org', 'only.b.canary@', 'only.b', 'missing.canary@other.example.org']) answers.push(await found(w.agent(w.ada), { q }));
    for (const answer of answers) expect(answer).toEqual({ items: [], nextCursor: null });
    expect((await page(w.agent(w.ada))).items.find((c) => c.id === onlyB.contactId)).not.toHaveProperty('email'); // nor does the listing carry it
    expect((await found(w.agent(w.ada), { q: 'jane.canary@' })).items.map((c) => c.id)).toEqual([inA]); // A's still match
  });

  it('never takes a search text in the query string, and the search is a read: 200, nothing written', async () => {
    await openInA();
    expect(w.problem(await list(w.agent(w.ada), '?q=jane').expect(422)).code).toBe('VALIDATION_FAILED');
    const outbox = await w.count('outbox');
    const res = await search(w.agent(w.ada), { q: 'jane', limit: 5 }).expect(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(await w.count('outbox')).toBe(outbox);
    expect(w.problem(await search(w.agent(w.ada), {}).expect(422)).code).toBe('VALIDATION_FAILED');
    await w.http.post('/v1/contacts/search').send({ q: 'jane' }).expect(401);
  });

  it('names the company of each contact, and narrows the listing to one product of the agent', async () => {
    const { companyId } = expectOk(await w.app.get(CreateCompany).execute({ actor: admin, name: 'Acme Construcciones' }));
    const { contactId } = await openInA();
    expectOk(await w.app.get(LinkContactToCompany).execute({ actor: adminOf(w.productA), productId: w.productA, contactId, companyId }));
    expect((await page(w.agent(w.grace))).items).toEqual([{ id: contactId, displayName: SECRET_NAME, companyId, companyName: 'Acme Construcciones' }]);
    expect((await found(w.agent(w.grace), { q: 'acme con' })).items.map((c) => c.companyName)).toEqual(['Acme Construcciones']);
    expect((await page(w.agent(w.grace), `?productId=${w.productA}`)).items.map((c) => c.id)).toEqual([contactId]);
    expect((await page(w.agent(w.grace), `?productId=${w.productB}`)).items).toEqual([]);
  });

  it('pages with an opaque cursor and refuses a query it does not know', async () => {
    const first = await openInA('a.canary@acme.example.com', 'A Canary');
    const second = await openInA('b.canary@acme.example.com', 'B Canary');
    const one = await page(w.agent(w.grace), '?limit=1');
    expect(one.items.map((c) => c.id)).toEqual([second.contactId]);
    expect((await page(w.agent(w.grace), `?limit=1&cursor=${one.nextCursor as string}`)).items.map((c) => c.id)).toEqual([first.contactId]);
    expect(w.problem(await list(w.agent(w.grace), '?cursor=garbage').expect(422)).code).toBe('INVALID_LIST_QUERY');
    expect(w.problem(await list(w.agent(w.grace), '?limit=0').expect(422)).code).toBe('VALIDATION_FAILED');
    expect(w.problem(await list(w.agent(w.grace), '?email=jane').expect(422)).code).toBe('VALIDATION_FAILED'); // strict: a parameter nobody declared is refused
    const tooLong = await list(w.agent(w.ada), `?q=${encodeURIComponent(SECRET_EMAIL.repeat(4))}`).expect(422);
    expect(JSON.stringify(tooLong.body)).not.toContain(SECRET_EMAIL); // a refused search is never repeated
  });

  it('is for agents only', async () => {
    await w.http.get('/v1/contacts').expect(401);
    await w.as(w.http.get('/v1/contacts'), w.service(w.serviceKeyA)).expect(401);
  });

  // ADR-0057 §4 with ADR-0055 §6: the history is the ticket list with a filter, and it shows each agent the tickets it may READ: a specialist, the ones an escalation took
  // to their team, and no other. The inbox does not change: a specialist's own list still has none of them.
  it('keeps the history of a contact to the tickets each agent may read: a specialist, as an agent of the product, reads them all (ADR-0062)', async () => {
    const { ticketId: plain, contactId } = await openInA();
    w.clock.advance({ minutes: 1 });
    const { ticketId: escalated } = await openInA();
    const specialists = (await w.teamIdsOf(w.grace))[0] as string;
    await w.as(w.http.post(`/v1/tickets/${escalated}/escalations`), w.agent(w.ada)).send({ teamId: specialists, reason: 'Duplicated charge', summary: 'Canary summary' }).expect(201);
    const history = async (who: string, query = `?contactId=${contactId}`): Promise<string[]> =>
      ((await w.as(w.http.get(`/v1/tickets${query}`), w.agent(who)).expect(200)).body as { items: Array<{ id: string }> }).items.map((t) => t.id);
    expect(await history(w.ada)).toEqual([escalated, plain]);
    expect(await history(w.sam)).toEqual([escalated, plain]);
    expect(await history(w.grace)).toEqual([escalated, plain]);
    expect(await history(w.grace, '')).toEqual(expect.arrayContaining([escalated, plain])); // the inbox too: every ticket of their product
    expect(await history(w.bob)).toEqual([]);
    expect(await history(w.root)).toEqual([]);
    const rows = JSON.stringify((await w.as(w.http.get(`/v1/tickets?contactId=${contactId}`), w.agent(w.grace)).expect(200)).body);
    expect(rows).not.toContain(SECRET_EMAIL);
  });
});

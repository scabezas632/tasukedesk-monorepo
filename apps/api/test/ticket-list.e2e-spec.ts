import { customerTicketListSchema, problemDetailsSchema, ticketListSchema, ticketStatusCountsSchema, ticketTopicCountsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { AddTopic } from '../src/products/application/add-topic.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { AssignTicket } from '../src/ticketing/application/assign-ticket.js';
import { ChangeTicketTopic } from '../src/ticketing/application/change-ticket-topic.js';
import { DiscardTicket } from '../src/ticketing/application/discard-ticket.js';
import { TransitionTicket } from '../src/ticketing/application/transition-ticket.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { adminOf, JOHN, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld, UNKNOWN } from './support/ticketing-world.js';
import { expectOk } from './support/result.js';
import { excerptOf } from '../src/ticketing/domain/ticket.js';
import { TEST_TENANT_ID } from './support/tenant.js';

interface Page {
  items: Array<{ id: string; number: string; productId: string; ownerTeamId: string; assigneeId: string | null; statusCategory: string }>;
  nextCursor: string | null;
}

/** The list of tickets through the real app (docs/04 "Consultas", ADR-0017, ADR-0025): who sees what, the filters, the pages and what a row never says. */
describe('tickets through the app: the list', () => {
  const w = ticketingWorld();

  /** A backend opens a ticket for a requester. By default the requester is the person the test customer is: the address of their token is the same contact (ADR-0032 step 2). */
  const open = async (key = w.serviceKeyA, email = SECRET_EMAIL): Promise<string> =>
    ((await w.as(w.http.post('/v1/tickets'), w.service(key)).send({ body: SECRET_BODY, requester: { email, displayName: SECRET_NAME } }).expect(201)).body as { id: string }).id;
  /** Opens `count` tickets of product A, `step` apart (an agent token lasts 15 minutes, so a long run uses short steps), oldest first. */
  const openMany = async (count: number, step: { minutes?: number; seconds?: number } = { minutes: 1 }): Promise<string[]> => {
    const made: string[] = [];
    for (let i = 0; i < count; i += 1) {
      made.push(await open());
      w.clock.advance(step);
    }
    return made;
  };
  const list = (who: Record<string, string>, query = '') => w.as(w.http.get(`/v1/tickets${query}`), who);
  /** "My tickets" (ADR-0035 section 6): the customer's own route, so the agents' contract does not change (ADR-0016). */
  const listMine = (who: Record<string, string>, query = '') => w.as(w.http.get(`/v1/me/tickets${query}`), who);
  const pageOf = async (who: Record<string, string>, query = ''): Promise<Page> => (await list(who, query).expect(200)).body as Page;
  const idsOf = (page: Page): string[] => page.items.map((i) => i.id);
  const adaActor = async (): Promise<ActorRef> => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) });
  const statusOf = async (category: string): Promise<string> =>
    (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot().statuses.find((s) => s.category === category && (s.syncRole === null || s.syncRole === 'REOPEN'))?.id as string; // "En progreso" holds the REOPEN role (ADR-0035)

  it('lists the tickets of the team of an agent, newest first, as the facts of each ticket and where the next page begins', async () => {
    const [first, second] = await openMany(2);
    const res = await list(w.agent(w.ada)).expect(200);
    expect(ticketListSchema.parse(res.body)).toEqual(res.body);
    const page = res.body as Page;
    expect(idsOf(page)).toEqual([second, first]);
    expect(page.nextCursor).toBeNull();
    expect(page.items[0]).toMatchObject({ number: 'AAA-2', productId: w.productA, ownerTeamId: w.helpDeskA, assigneeId: null, statusCategory: 'NEW', priority: 'NORMAL', source: 'API', messageCount: 1 });
  });

  // ADR-0128 §4: the same ranges in the list, the search and the counts of the board; an ISO instant with its offset, the end excluded.
  it('narrows the list, the search and the board counts by a range of creation, and refuses a date without a time or an end before the start', async () => {
    const before = w.clock.now().toISOString();
    const [first] = await openMany(1);
    const middle = w.clock.now().toISOString();
    const [second] = await openMany(1);
    expect(idsOf(await pageOf(w.agent(w.ada), `?createdFrom=${encodeURIComponent(middle)}`))).toEqual([second]);
    expect(idsOf(await pageOf(w.agent(w.ada), `?createdFrom=${encodeURIComponent(before)}&createdTo=${encodeURIComponent(middle)}`))).toEqual([first]);
    expect(idsOf(await pageOf(w.agent(w.ada), `?solvedFrom=${encodeURIComponent(before)}`))).toEqual([]); // neither is solved
    const found = (await w.as(w.http.post('/v1/tickets/search'), w.agent(w.ada)).send({ q: 'Jane', createdTo: middle }).expect(200)).body as Page;
    expect(idsOf(found)).toEqual([first]);
    const statusNew = await statusOf('NEW');
    const counted = await w.as(w.http.get(`/v1/tickets/status-counts?productId=${w.productA}&statusIds=${statusNew}&createdFrom=${encodeURIComponent(middle)}`), w.agent(w.ada)).expect(200);
    expect(ticketStatusCountsSchema.parse(counted.body).counts).toEqual([{ statusId: statusNew, count: 1, capped: false }]);
    await list(w.agent(w.ada), '?createdFrom=2026-06-01').expect(422); // the contract refuses a date without a time
    const backwards = await list(w.agent(w.ada), `?createdFrom=${encodeURIComponent(middle)}&createdTo=${encodeURIComponent(before)}`).expect(422);
    expect(problemDetailsSchema.parse(backwards.body)).toMatchObject({ code: 'INVALID_TICKET_QUERY' });
    expect(JSON.stringify(backwards.body)).toContain('createdTo');
  });

  it('says nothing of the requester but the name and the company: no address, no message, no external id', async () => {
    await open();
    const text = JSON.stringify((await list(w.agent(w.ada)).expect(200)).body);
    for (const leaked of [SECRET_EMAIL, 'messages', '"body"', 'externalId', 'pii']) expect(text).not.toContain(leaked);
    expect(text).toContain(SECRET_NAME); // the name is what an inbox shows
    expect(text).toContain('"excerpt"'); // and, since ADR-0039, an excerpt of the first message (140 characters at most): the one piece of a message a list carries
  });

  describe('who sees what: the scope is the rule of the policy, applied in the query', () => {
    it.each([
      ['an AGENT of the owner team', () => w.ada, 2],
      ['a SUPERVISOR who is in no team (every team of the product)', () => w.sam, 2],
      ['an AGENT of another team of the product (ADR-0063: every ticket of their product)', () => w.grace, 2],
      ['a platform admin without a membership', () => w.root, 0],
      ['an AGENT of another product', () => w.bob, 0],
    ])('%s sees %i tickets of product A', async (_, who, expected) => {
      await openMany(2);
      const page = await pageOf(w.agent(who()));
      expect(page.items).toHaveLength(expected);
      expect(page.nextCursor).toBeNull();
    });

    it('shows an agent of another product only the tickets of their own', async () => {
      await open();
      const ofB = await open(w.serviceKeyB);
      expect(idsOf(await pageOf(w.agent(w.bob)))).toEqual([ofB]);
    });

    it('answers a customer, a key and no credentials with a 401: the list is for agents (the customer has "my tickets", ADR-0035 section 6)', async () => {
      await open();
      await list(await w.customer()).expect(401);
      await list(w.service(w.serviceKeyA)).expect(401);
      await w.http.get('/v1/tickets').expect(401);
    });
  });

  // ADR-0035 section 6, through the real app: GET /v1/me/tickets. The customer lists their own tickets, in the product of their token, with the pagination of the agents' list.
  describe('"my tickets": the customer lists their own (GET /v1/me/tickets, ADR-0035 section 6)', () => {
    interface OwnPage {
      items: Array<{ id: string; number: string; createdAt: string; origin: { kind: string; ticketId: string } | null }>;
      nextCursor: string | null;
    }
    const openAsCustomer = async (headers?: Record<string, string>, body = SECRET_BODY): Promise<string> =>
      ((await w.as(w.http.post('/v1/tickets'), headers ?? (await w.customer())).send({ body }).expect(201)).body as { id: string }).id;
    const ownPage = async (headers?: Record<string, string>, query = ''): Promise<OwnPage> => (await listMine(headers ?? (await w.customer()), query).expect(200)).body as OwnPage;

    it('lists them newest first as the customer reads a ticket: id, number, when it was opened, where it came from, their subject and the category of its status (ADR-0043); nothing else', async () => {
      const first = await openAsCustomer();
      w.clock.advance({ minutes: 1 });
      const second = await openAsCustomer();
      const res = await listMine(await w.customer()).expect(200);
      expect(customerTicketListSchema.parse(res.body)).toEqual(res.body);
      const page = res.body as OwnPage;
      expect(page.items.map((i) => i.id)).toEqual([second, first]);
      expect(page.items[0]).toEqual({ id: second, number: 'AAA-2', createdAt: w.clock.now().toISOString(), origin: null, subject: excerptOf(SECRET_BODY), statusCategory: 'NEW' });
      expect(page.nextCursor).toBeNull();
    });

    it('says nothing a customer may not see: no status id or name, assignee, team, counter, last activity, message or address (ADR-0034 section 6, ADR-0043)', async () => {
      await open(w.serviceKeyA, 'someone.else@acme.example.com'); // a ticket of another requester
      const own = await openAsCustomer();
      await w.as(w.http.post(`/v1/tickets/${own}/notes`), w.agent(w.ada)).send({ body: 'Canary internal note' }).expect(201);
      const text = JSON.stringify((await listMine(await w.customer()).expect(200)).body);
      // Their own first words come back as the subject of a ticket opened without one (ADR-0043); nothing else they did not write.
      for (const leaked of ['statusId', 'assigneeId', 'ownerTeamId', 'messageCount', 'lastMessageAt', 'messages', 'contact', 'priority', 'topicId', 'excerpt', SECRET_EMAIL, 'Canary internal note']) expect(text).not.toContain(leaked);
    });

    // ADR-0110 §2: an internal request is in no view of the customer, even of the contact it was opened with: not listed, not read, not written on, and "not
    // found" rather than refused, so its existence is not told. The agents keep listing it. (The source is set in the store: opening one is ADR-0110 §2's use case.)
    it('keeps an internal request out of every view of the customer: not in the list, a 404 to read it or to write on it', async () => {
      const own = await openAsCustomer();
      w.clock.advance({ minutes: 1 });
      const internal = await openAsCustomer();
      await w.connection.collection('tickets').updateOne({ _id: toBinary(internal) }, { $set: { source: 'INTERNAL' } });
      expect((await ownPage()).items.map((i) => i.id)).toEqual([own]);
      for (const res of [
        await w.as(w.http.get(`/v1/tickets/${internal}`), await w.customer()).expect(404),
        await w.as(w.http.post(`/v1/tickets/${internal}/messages`), await w.customer()).send({ body: 'Still broken' }).expect(404),
      ]) {
        expect(res.headers['content-type']).toContain('application/problem+json');
        expect(problemDetailsSchema.parse(res.body).code).toBe('TICKET_NOT_FOUND');
      }
      expect(idsOf(await pageOf(w.agent(w.ada), '?source=INTERNAL'))).toEqual([internal]);
    });

    it('lists only their own: not the tickets of another customer, and not their own in another product (the token of a product opens nothing of another)', async () => {
      const own = await openAsCustomer();
      await openAsCustomer(await w.customer(JOHN)); // another customer of the same product
      await open(w.serviceKeyB, 'someone.else@acme.example.com'); // a ticket of product B, of another contact
      expect((await ownPage()).items.map((i) => i.id)).toEqual([own]);
      expect((await ownPage(await w.customer(JOHN))).items).toHaveLength(1);
      const inB = await openAsCustomer(await w.customer({}, w.productB, 'B')); // the same sub, signed for product B
      expect((await ownPage(await w.customer({}, w.productB, 'B'))).items.map((i) => i.id)).toEqual([inB]);
      expect((await ownPage()).items.map((i) => i.id)).toEqual([own]); // and A's token still lists A's only
    });

    it('does not widen the list for a company scope: it is the customer\'s own tickets until the scope is defined', async () => {
      const own = await openAsCustomer();
      await open(w.serviceKeyA, 'someone.else@acme.example.com'); // a ticket the backend opened for another requester: not this customer
      expect((await ownPage(await w.customer({ company: 'acme' }))).items.map((i) => i.id)).toEqual([own]);
    });

    it('lists a follow-up and the ticket it continues, and says where the follow-up came from, by the id of that ticket', async () => {
      const closed = await openAsCustomer();
      const actor = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) } as const;
      const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
      for (const status of [catalog.statuses.find((s) => s.syncRole === 'REOPEN'), catalog.statuses.find((s) => s.category === 'SOLVED'), catalog.statuses.find((s) => s.category === 'CLOSED')]) {
        expectOk(await w.app.get(TransitionTicket).execute({ actor, ticketId: closed, toStatusId: status?.id as string })); // a closed ticket is still the customer's to list
      }
      w.clock.advance({ minutes: 1 });
      const { ticketId: followUp } = (await w.as(w.http.post(`/v1/tickets/${closed}/messages`), await w.customer()).send({ body: 'again' }).expect(201)).body as { ticketId: string };
      const page = await ownPage();
      expect(page.items.map((i) => [i.id, i.origin])).toEqual([[followUp, { kind: 'FOLLOW_UP', ticketId: closed }], [closed, null]]);
    });

    it('does not list a discarded ticket: the customer is not told of the discard', async () => {
      const [kept, spam] = [await openAsCustomer(), await openAsCustomer()];
      expectOk(await w.app.get(DiscardTicket).execute({ actor: await adaActor(), ticketId: spam, reason: 'SPAM' }));
      expect((await ownPage()).items.map((i) => i.id)).toEqual([kept]);
    });

    it('pages like the agents\' list: 25 by default with a cursor to the rest, a limit of 1 to 100, and the last page promises no more', async () => {
      for (let i = 0; i < 26; i += 1) {
        await openAsCustomer();
        w.clock.advance({ seconds: 1 });
      }
      const first = await ownPage();
      expect(first.items).toHaveLength(25);
      expect(first.nextCursor).not.toBeNull();
      const rest = await ownPage(undefined, `?cursor=${encodeURIComponent(first.nextCursor as string)}`);
      expect(rest.items).toHaveLength(1);
      expect(rest.nextCursor).toBeNull();
      expect(new Set([...first.items, ...rest.items].map((i) => i.id)).size).toBe(26);
      expect(w.problem(await listMine(await w.customer(), '?limit=101').expect(422)).code).toBe('VALIDATION_FAILED');
    });

    it('is not widened by a cursor of one\'s own: it only says where to start', async () => {
      await openAsCustomer(await w.customer(JOHN));
      const own = await openAsCustomer();
      const forged = Buffer.from(JSON.stringify([w.clock.now().getTime() + 365 * 86_400_000, 'ffffffff-ffff-7fff-8fff-ffffffffffff'])).toString('base64url');
      expect((await ownPage(undefined, `?cursor=${encodeURIComponent(forged)}`)).items.map((i) => i.id)).toEqual([own]);
    });

    // The filters are the agents': this route does not declare them, so a customer who sends one is refused as for any parameter nobody declared.
    it.each([
      ['a status category (the customer does not see the status of a ticket: conflict C14)', '?statusCategory=OPEN'],
      ['an assignee', '?assignee=me'],
      ['a team', `?ownerTeamId=00000000-0000-7000-8000-0000000000ee`],
      ['a product (it is the one of the token)', `?productId=00000000-0000-7000-8000-0000000000ee`],
      ['a parameter nobody declared', '?sort=asc'],
      ['a limit of zero', '?limit=0'],
    ])('refuses %s with a 422 and lists nothing', async (_, query) => {
      await openAsCustomer();
      const res = await listMine(await w.customer(), query).expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
    });

    it('answers 422 INVALID_TICKET_QUERY for a cursor that is not one the API made, naming no value', async () => {
      const res = await listMine(await w.customer(), '?cursor=bm90IGEgY3Vyc29y').expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_TICKET_QUERY', status: 422, detail: 'Invalid ticket query: cursor' });
      expect(JSON.stringify(res.body)).not.toContain('bm90IGEgY3Vyc29y');
    });

    // Golden rule 10: the credentials of an agent or a backend are not a customer's, whatever header is added.
    it('answers an agent, a key and no credentials with a 401: it is the customer\'s route, and an agent token with a product-key is not a customer\'s', async () => {
      await open();
      await listMine(w.agent(w.ada)).expect(401);
      await listMine({ ...w.agent(w.ada), 'product-key': w.productA }).expect(401);
      await listMine(w.service(w.serviceKeyA)).expect(401);
      await w.http.get('/v1/me/tickets').expect(401);
    });

    it('is a 503 when the key set of the product cannot be fetched, like every route of the customer', async () => {
      const customer = await w.customer();
      w.takeKeysDown();
      expect(w.problem(await listMine(customer).expect(503)).code).toBe('CUSTOMER_IDENTITY_UNAVAILABLE');
    });
  });

  describe('the filters', () => {
    it('narrows by assignee: an agent, the agent who asks, and nobody', async () => {
      const [a, b, c] = await openMany(3);
      const actor = await adaActor();
      expectOk(await w.app.get(AssignTicket).execute({ actor, ticketId: a as string, assigneeId: w.ada }));
      expectOk(await w.app.get(AssignTicket).execute({ actor, ticketId: c as string, assigneeId: w.ada }));
      expect(idsOf(await pageOf(w.agent(w.ada), '?assignee=me'))).toEqual([c, a]);
      expect(idsOf(await pageOf(w.agent(w.ada), `?assignee=${w.ada}`))).toEqual([c, a]);
      expect(idsOf(await pageOf(w.agent(w.ada), '?assignee=unassigned'))).toEqual([b]);
      expect(idsOf(await pageOf(w.agent(w.sam), '?assignee=me'))).toEqual([]); // "me" is whoever asks
    });

    it('narrows by status category: the queue of what is in progress', async () => {
      const [a, b] = await openMany(2);
      expectOk(await w.app.get(TransitionTicket).execute({ actor: await adaActor(), ticketId: a as string, toStatusId: await statusOf('OPEN') }));
      expect(idsOf(await pageOf(w.agent(w.ada), '?statusCategory=OPEN'))).toEqual([a]);
      expect(idsOf(await pageOf(w.agent(w.ada), '?statusCategory=NEW'))).toEqual([b]);
      expect(idsOf(await pageOf(w.agent(w.ada), '?statusCategory=SOLVED'))).toEqual([]);
    });

    // ADR-0064 §5: a column of the board is the list of one status; each row says the version of its workflow, and a status that contradicts the category is refused.
    it('narrows by status, saying the workflow version of each ticket, and refuses a status of another category', async () => {
      const [a, b] = await openMany(2);
      const open = await statusOf('OPEN');
      expectOk(await w.app.get(TransitionTicket).execute({ actor: await adaActor(), ticketId: a as string, toStatusId: open }));
      const res = await list(w.agent(w.ada), `?productId=${w.productA}&statusId=${open}`).expect(200);
      expect(ticketListSchema.parse(res.body)).toEqual(res.body);
      expect(idsOf(res.body as Page)).toEqual([a]);
      expect((res.body as { items: Array<{ workflowVersion: number | null }> }).items[0]?.workflowVersion).toEqual(expect.any(Number));
      expect(idsOf(await pageOf(w.agent(w.ada), `?productId=${w.productA}&statusCategory=OPEN&statusId=${open}`))).toEqual([a]);
      expect(idsOf(await pageOf(w.agent(w.ada), `?statusId=${await statusOf('NEW')}`))).toEqual([b]);
      const refused = await list(w.agent(w.ada), `?productId=${w.productA}&statusCategory=SOLVED&statusId=${open}`).expect(422);
      expect(w.problem(refused)).toMatchObject({ code: 'INVALID_TICKET_QUERY', status: 422, field: 'statusId' });
      const unknown = await list(w.agent(w.ada), `?productId=${w.productA}&statusCategory=OPEN&statusId=${UNKNOWN}`).expect(422);
      expect(w.problem(unknown)).toMatchObject({ code: 'INVALID_TICKET_QUERY', field: 'statusId' });
      expect(JSON.stringify(unknown.body)).not.toContain(UNKNOWN); // it names the parameter, never the value
    });

    it('says null as the workflow version of a discarded ticket', async () => {
      const [a] = await openMany(1);
      expectOk(await w.app.get(DiscardTicket).execute({ actor: await adaActor(), ticketId: a as string, reason: 'SPAM' }));
      const page = (await list(w.agent(w.ada), '?discarded=true').expect(200)).body as { items: Array<{ id: string; workflowVersion: number | null }> };
      expect(page.items).toEqual([expect.objectContaining({ id: a, workflowVersion: null })]);
    });

    it('narrows by product and by owner team, and never widens what the agent sees', async () => {
      const [a] = await openMany(1);
      await open(w.serviceKeyB);
      expect(idsOf(await pageOf(w.agent(w.sam), `?productId=${w.productA}`))).toEqual([a]);
      expect(idsOf(await pageOf(w.agent(w.sam), `?ownerTeamId=${w.helpDeskA}`))).toEqual([a]);
      expect(await pageOf(w.agent(w.sam), `?productId=${w.productB}`)).toEqual({ items: [], nextCursor: null }); // a supervisor of A asking for B
      expect(await pageOf(w.agent(w.ada), `?ownerTeamId=${UNKNOWN}`)).toEqual({ items: [], nextCursor: null });
    });
  });

  // ADR-0170 §4: which topics bring the most tickets, for the articles that are missing. The list's scope, and no data of a ticket.
  describe('the counts by topic (GET /v1/tickets/topic-counts)', () => {
    const LONG_AGO = '2020-01-01T00:00:00.000Z';
    const counts = (who: Record<string, string>, query: object = {}) => w.as(w.http.get('/v1/tickets/topic-counts').query({ productId: w.productA, createdFrom: LONG_AGO, createdTo: '2099-01-01T00:00:00.000Z', ...query }), who);

    it('counts the tickets created in the period by topic, the most first, and nothing of a ticket', async () => {
      const [access, billing] = await Promise.all(['Acceso', 'Facturas'].map(async (name) => expectOk(await w.app.get(AddTopic).execute({ actor: adminOf(w.productA), productId: w.productA, name })).topicId));
      const [a, b, c] = await openMany(4);
      for (const [ticketId, topicId] of [[a, billing], [b, access], [c, billing]]) expectOk(await w.app.get(ChangeTicketTopic).execute({ actor: await adaActor(), ticketId: ticketId as string, topicId: topicId as string }));
      const res = await counts(w.agent(w.ada)).expect(200);
      expect(ticketTopicCountsSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({ counts: [{ topicId: billing, count: 2, capped: false }, { topicId: access, count: 1, capped: false }, { topicId: null, count: 1, capped: false }] });
      expect((await counts(w.agent(w.ada), { createdTo: '2020-01-02T00:00:00.000Z' }).expect(200)).body).toEqual({ counts: [] });
    });

    it('is of the tickets the agent lists: none of a product where they have no role, and never for a customer', async () => {
      await openMany(1);
      expect((await counts(w.agent(w.bob)).expect(200)).body).toEqual({ counts: [] });
      await counts(await w.customer()).expect(401);
      for (const query of [{ productId: 'nada' }, { createdFrom: 'ayer' }, { createdTo: LONG_AGO }, { topicId: UNKNOWN }]) await counts(w.agent(w.ada), query).expect(422);
    });
  });

  // ADR-0064 §5: the totals of the columns of the board. The list's scope and filters, capped counts, and no data of a ticket.
  describe('the counts by status (GET /v1/tickets/status-counts)', () => {
    const counts = (who: Record<string, string>, query: string) => w.as(w.http.get(`/v1/tickets/status-counts${query}`), who);
    type Counts = { counts: Array<{ statusId: string; count: number; capped: boolean }> };
    const countOf = (body: Counts, statusId: string) => body.counts.find((c) => c.statusId === statusId);

    it('counts each status of the product, the empty ones too, as a status id, a count and whether it was capped: nothing of a ticket', async () => {
      const [a] = await openMany(2);
      const open = await statusOf('OPEN');
      expectOk(await w.app.get(TransitionTicket).execute({ actor: await adaActor(), ticketId: a as string, toStatusId: open }));
      const res = await counts(w.agent(w.ada), `?productId=${w.productA}`).expect(200);
      expect(ticketStatusCountsSchema.parse(res.body)).toEqual(res.body);
      const body = res.body as Counts;
      expect(countOf(body, open)).toEqual({ statusId: open, count: 1, capped: false });
      expect(countOf(body, await statusOf('NEW'))).toEqual({ statusId: await statusOf('NEW'), count: 1, capped: false });
      expect(countOf(body, await statusOf('SOLVED'))).toMatchObject({ count: 0 });
      const text = JSON.stringify(res.body);
      for (const leaked of [SECRET_EMAIL, SECRET_NAME, 'AAA-', 'number', 'subject']) expect(text).not.toContain(leaked);
    });

    it('counts only the statuses asked for, with the filters of the list', async () => {
      const [a, b] = await openMany(2);
      expectOk(await w.app.get(AssignTicket).execute({ actor: await adaActor(), ticketId: a as string, assigneeId: w.ada }));
      const statusNew = await statusOf('NEW');
      const body = (await counts(w.agent(w.ada), `?productId=${w.productA}&statusIds=${statusNew}`).expect(200)).body as Counts;
      expect(body).toEqual({ counts: [{ statusId: statusNew, count: 2, capped: false }] });
      expect(((await counts(w.agent(w.ada), `?productId=${w.productA}&statusIds=${statusNew}&assignee=me`).expect(200)).body as Counts).counts[0]?.count).toBe(1);
      expect(((await counts(w.agent(w.ada), `?productId=${w.productA}&statusIds=${statusNew}&assignee=unassigned`).expect(200)).body as Counts).counts[0]?.count).toBe(1);
      // Several values of a filter, as in the list: any of them.
      expect(((await counts(w.agent(w.ada), `?productId=${w.productA}&statusIds=${statusNew}&assignee=me&assignee=unassigned`).expect(200)).body as Counts).counts[0]?.count).toBe(2);
      expect(b).toBeDefined();
    });

    // ADR-0078 §5: the board narrowed by the number a ticket had in Zendesk counts that imported ticket only, as the list shows it.
    it('narrows the counts by the Zendesk number of an imported ticket', async () => {
      const [imported] = await openMany(2);
      await w.connection.collection('tickets').updateOne({ _id: toBinary(imported as string) }, { $set: { source: 'EMAIL', importedFrom: 'ZENDESK', externalId: 'zendesk:12345' } });
      const statusNew = await statusOf('NEW');
      const countFor = async (zendesk: string) => ((await counts(w.agent(w.ada), `?productId=${w.productA}&statusIds=${statusNew}${zendesk}`).expect(200)).body as Counts).counts[0]?.count;
      expect(await countFor('')).toBe(2);
      expect(await countFor('&zendeskNumber=12345')).toBe(1);
      expect(await countFor('&zendeskNumber=777')).toBe(0);
      expect(idsOf(await pageOf(w.agent(w.ada), `?productId=${w.productA}&statusId=${statusNew}&zendeskNumber=12345`))).toEqual([imported]);
    });

    // The scope of the list, in the query: every count is what the same agent lists. ADR-0063: an agent of another team of the product lists (so counts) the help desk's
    // tickets too; a product without a role counts none.
    it('never counts a ticket the agent could not list', async () => {
      await openMany(2);
      const statusNew = await statusOf('NEW');
      const query = `?productId=${w.productA}&statusIds=${statusNew}`;
      expect(((await counts(w.agent(w.grace), query).expect(200)).body as Counts).counts).toEqual([{ statusId: statusNew, count: 2, capped: false }]);
      expect(idsOf(await pageOf(w.agent(w.grace), `?productId=${w.productA}&statusId=${statusNew}`))).toHaveLength(2);
      expect(((await counts(w.agent(w.sam), query).expect(200)).body as Counts).counts[0]?.count).toBe(2);
      expect(((await counts(w.agent(w.ada), query).expect(200)).body as Counts).counts[0]?.count).toBe(2);
      expect(((await counts(w.agent(w.ada), `?productId=${w.productB}&statusIds=${statusNew}`).expect(200)).body as Counts).counts[0]?.count).toBe(0); // a product without a role
      // The scope still ends at the product: an agent with a role only in product B, and a platform admin without a membership, list and count none of product A.
      for (const outsider of [w.bob, w.root]) {
        expect(((await counts(w.agent(outsider), query).expect(200)).body as Counts).counts).toEqual([{ statusId: statusNew, count: 0, capped: false }]);
        expect(idsOf(await pageOf(w.agent(outsider), `?productId=${w.productA}&statusId=${statusNew}`))).toEqual([]);
      }
    });

    it.each([
      ['no product', ''],
      ['a status that is not an id', '?productId=PRODUCT&statusIds=abierto'],
      ['more than 50 statuses', `?productId=PRODUCT&statusIds=${Array.from({ length: 51 }, (_, i) => `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`).join(',')}`],
      ['a cursor', '?productId=PRODUCT&cursor=abc'],
      ['a sort', '?productId=PRODUCT&sort=newest'],
      ['one statusId', `?productId=PRODUCT&statusId=${UNKNOWN}`],
    ])('answers 422 VALIDATION_FAILED for %s', async (_, query) => {
      const res = await counts(w.agent(w.ada), query.replace('PRODUCT', w.productA)).expect(422);
      expect(problemDetailsSchema.safeParse(res.body).success).toBe(true);
      expect(w.problem(res)).toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
    });

    it('answers 401 without an agent: the counts are for agents, like the list', async () => {
      await counts({}, `?productId=${w.productA}`).expect(401);
      await counts(await w.customer(), `?productId=${w.productA}`).expect(401);
    });
  });

  // Several values of a filter come as the parameter repeated (`?priority=HIGH&priority=URGENT`): a ticket with any of them, and every filter given. One value works as before.
  describe('several values of a filter', () => {
    it('narrows by several assignees, nobody among them, and by several status categories', async () => {
      const [a, b, c, d] = await openMany(4);
      const actor = await adaActor();
      expectOk(await w.app.get(AssignTicket).execute({ actor, ticketId: a as string, assigneeId: w.ada }));
      expectOk(await w.app.get(AssignTicket).execute({ actor, ticketId: c as string, assigneeId: w.sam }));
      expectOk(await w.app.get(TransitionTicket).execute({ actor, ticketId: d as string, toStatusId: await statusOf('OPEN') }));
      expect(idsOf(await pageOf(w.agent(w.ada), '?assignee=me&assignee=unassigned'))).toEqual([d, b, a]);
      expect(idsOf(await pageOf(w.agent(w.ada), `?assignee=${w.sam}&assignee=me`))).toEqual([c, a]);
      expect(idsOf(await pageOf(w.agent(w.ada), '?statusCategory=NEW&statusCategory=OPEN'))).toEqual([d, c, b, a]);
      expect(idsOf(await pageOf(w.agent(w.ada), '?statusCategory=OPEN&statusCategory=SOLVED&assignee=unassigned&assignee=me'))).toEqual([d]);
      expect(idsOf(await pageOf(w.agent(w.ada), '?assignee=me&assignee=me'))).toEqual([a]); // a value repeated counts once
    });

    it('narrows by several teams and priorities, and never widens what the agent sees', async () => {
      const [a, b] = await openMany(2);
      await open(w.serviceKeyB);
      expect(new Set(idsOf(await pageOf(w.agent(w.sam), `?ownerTeamId=${w.helpDeskA}&ownerTeamId=${UNKNOWN}`)))).toEqual(new Set([a, b]));
      expect(new Set(idsOf(await pageOf(w.agent(w.sam), '?priority=NORMAL&priority=URGENT')))).toEqual(new Set([a, b]));
      expect(await pageOf(w.agent(w.sam), '?priority=HIGH&priority=URGENT')).toEqual({ items: [], nextCursor: null });
    });

    // Where the tickets came from (`Ticket.source`): a backend's ticket is API, the customer's own (the widget) is WEB.
    it('narrows the list and the counts by the source of the tickets, and refuses one that is not an intake source', async () => {
      const fromApi = await open();
      w.clock.advance({ minutes: 1 });
      const fromWidget = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
      expect(idsOf(await pageOf(w.agent(w.ada), '?source=API'))).toEqual([fromApi]);
      expect(idsOf(await pageOf(w.agent(w.ada), '?source=WEB'))).toEqual([fromWidget]);
      expect(idsOf(await pageOf(w.agent(w.ada), '?source=WEB&source=API'))).toEqual([fromWidget, fromApi]);
      expect(await pageOf(w.agent(w.ada), '?source=EMAIL')).toEqual({ items: [], nextCursor: null });
      const statusNew = await statusOf('NEW');
      const counted = await w.as(w.http.get(`/v1/tickets/status-counts?productId=${w.productA}&statusIds=${statusNew}&source=WEB`), w.agent(w.ada)).expect(200);
      expect((counted.body as { counts: Array<{ count: number }> }).counts[0]?.count).toBe(1);
      expect(w.problem(await list(w.agent(w.ada), '?source=SLACK').expect(422))).toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
    });

    it('pages a list of several values with its cursor, every ticket once', async () => {
      const made = await openMany(3);
      const query = `?assignee=me&assignee=unassigned&statusCategory=NEW&statusCategory=OPEN&limit=2`;
      const first = await pageOf(w.agent(w.ada), query);
      const second = await pageOf(w.agent(w.ada), `${query}&cursor=${encodeURIComponent(first.nextCursor as string)}`);
      expect([...idsOf(first), ...idsOf(second)]).toEqual([...made].reverse());
      expect(second.nextCursor).toBeNull();
    });

    it.each([
      ['one value that is not valid among several', '?priority=HIGH&priority=CRITICAL'],
      ['values separated by commas: the convention is the parameter repeated', '?priority=HIGH,URGENT'],
      ['more than 20 distinct values of one filter', `?${Array.from({ length: 21 }, (_, i) => `topicId=00000000-0000-7000-8000-${String(i).padStart(12, '0')}`).join('&')}`],
      ['several products: the product stays one value', `?productId=${UNKNOWN}&productId=${UNKNOWN.toUpperCase()}`],
    ])('answers 422 for %s', async (_, query) => {
      expect(w.problem(await list(w.agent(w.ada), query).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
    });
  });

  describe('the pages', () => {
    it('walk the list a page at a time: every ticket once, newest first, and the last page promises no more', async () => {
      const made = await openMany(5);
      const seen: string[] = [];
      let cursor: string | null = null;
      const sizes: number[] = [];
      for (let guard = 0; guard < 6; guard += 1) {
        const page: Page = await pageOf(w.agent(w.ada), `?limit=2${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
        sizes.push(page.items.length);
        seen.push(...idsOf(page));
        cursor = page.nextCursor;
        if (cursor === null) break;
      }
      expect(sizes).toEqual([2, 2, 1]);
      expect(seen).toEqual([...made].reverse());
    });

    it('are not moved by a ticket that is assigned between two of them', async () => {
      const made = await openMany(3);
      const first = await pageOf(w.agent(w.ada), '?limit=1');
      expect(idsOf(first)).toEqual([made[2]]);
      expectOk(await w.app.get(AssignTicket).execute({ actor: await adaActor(), ticketId: made[0] as string, assigneeId: w.ada }));
      expect(idsOf(await pageOf(w.agent(w.ada), `?limit=10&cursor=${encodeURIComponent(first.nextCursor as string)}`))).toEqual([made[1], made[0]]);
    });

    it('are 25 tickets by default, with a cursor to the rest, and no more than 100', async () => {
      const made = await openMany(26, { seconds: 1 });
      const first = await pageOf(w.agent(w.ada));
      expect(first.items).toHaveLength(25); // nobody asked for a size
      expect(first.nextCursor).not.toBeNull();
      expect(idsOf(await pageOf(w.agent(w.ada), `?cursor=${encodeURIComponent(first.nextCursor as string)}`))).toEqual([made[0]]); // the 26th, which is the oldest
      expect(w.problem(await list(w.agent(w.ada), '?limit=101').expect(422)).code).toBe('VALIDATION_FAILED');
    });
  });

  describe('what it refuses', () => {
    it.each([
      ['a limit of zero', '?limit=0'],
      ['a limit that is not a number', '?limit=many'],
      ['a status category outside the six', '?statusCategory=DISCARDED'],
      ['an assignee that is neither', '?assignee=ada'],
      ['a product that is not an id', '?productId=ibu'],
      ['a team that is not an id', '?ownerTeamId=help-desk'],
      ['a parameter nobody declared', '?sort=asc'],
      ['an empty cursor', '?cursor='],
    ])('answers 422 for %s, reading nothing', async (_, query) => {
      const res = await list(w.agent(w.ada), query).expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
    });

    it('answers 422 INVALID_TICKET_QUERY for a cursor that is not one the API made, naming no value', async () => {
      const res = await list(w.agent(w.ada), '?cursor=bm90IGEgY3Vyc29y').expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_TICKET_QUERY', status: 422, detail: 'Invalid ticket query: cursor' }); // it names the parameter to fix
      expect(JSON.stringify(res.body)).not.toContain('bm90IGEgY3Vyc29y');
    });
  });
});

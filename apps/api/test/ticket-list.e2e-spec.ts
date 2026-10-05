import { ticketListSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { AssignTicket } from '../src/ticketing/application/assign-ticket.js';
import { TransitionTicket } from '../src/ticketing/application/transition-ticket.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld, UNKNOWN } from './support/ticketing-world.js';
import { expectOk } from './support/result.js';

interface Page {
  items: Array<{ id: string; number: string; productId: string; ownerTeamId: string; assigneeId: string | null; statusCategory: string }>;
  nextCursor: string | null;
}

/** The list of tickets through the real app (docs/04 "Consultas", ADR-0017, ADR-0025): who sees what, the filters, the pages and what a row never says. */
describe('tickets through the app: the list', () => {
  const w = ticketingWorld();

  const open = async (key = w.serviceKeyA): Promise<string> =>
    ((await w.as(w.http.post('/v1/tickets'), w.service(key)).send({ body: SECRET_BODY, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME } }).expect(201)).body as { id: string }).id;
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
  const pageOf = async (who: Record<string, string>, query = ''): Promise<Page> => (await list(who, query).expect(200)).body as Page;
  const idsOf = (page: Page): string[] => page.items.map((i) => i.id);
  const adaActor = async (): Promise<ActorRef> => ({ type: 'AGENT', agentId: w.ada, platformAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) });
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

  it('says nothing of the requester but the name and the company: no address, no message, no external id', async () => {
    await open();
    const text = JSON.stringify((await list(w.agent(w.ada)).expect(200)).body);
    for (const leaked of [SECRET_EMAIL, SECRET_BODY, 'messages', 'externalId', 'pii']) expect(text).not.toContain(leaked);
    expect(text).toContain(SECRET_NAME); // the name is what an inbox shows
  });

  describe('who sees what: the scope is the rule of the policy, applied in the query', () => {
    it.each([
      ['an AGENT of the owner team', () => w.ada, 2],
      ['a SUPERVISOR who is in no team (every team of the product)', () => w.sam, 2],
      ['an AGENT of a specialist team: they work on escalations, not on the ticket', () => w.grace, 0],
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

    it('answers a customer, a key and no credentials with a 401: the list is for agents', async () => {
      await open();
      await list(await w.customer()).expect(401);
      await list(w.service(w.serviceKeyA)).expect(401);
      await w.http.get('/v1/tickets').expect(401);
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

    it('narrows by product and by owner team, and never widens what the agent sees', async () => {
      const [a] = await openMany(1);
      await open(w.serviceKeyB);
      expect(idsOf(await pageOf(w.agent(w.sam), `?productId=${w.productA}`))).toEqual([a]);
      expect(idsOf(await pageOf(w.agent(w.sam), `?ownerTeamId=${w.helpDeskA}`))).toEqual([a]);
      expect(await pageOf(w.agent(w.sam), `?productId=${w.productB}`)).toEqual({ items: [], nextCursor: null }); // a supervisor of A asking for B
      expect(await pageOf(w.agent(w.ada), `?ownerTeamId=${UNKNOWN}`)).toEqual({ items: [], nextCursor: null });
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

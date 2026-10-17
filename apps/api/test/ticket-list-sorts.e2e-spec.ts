import { ticketListSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { DiscardTicket } from '../src/ticketing/application/discard-ticket.js';
import type { TicketPriority } from '../src/ticketing/domain/ticket-vocabulary.js';
import { expectOk } from './support/result.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';
import { TEST_TENANT_ID } from './support/tenant.js';

interface Row {
  id: string;
  number: string;
  priority: string;
  topicId: string | null;
  statusCategory: string;
  discard: { reason: string; discardedAt: string } | null;
}
interface Page {
  items: Row[];
  nextCursor: string | null;
}

const TOPIC = '00000000-0000-7000-8000-0000000000f7';

/**
 * The inbox at scale through the real app (A5): the sorts and their cursors, the filters by number, priority and topic, and the listing of discarded tickets, with the
 * visibility of every other ticket. Priorities are set through the API (A7); topics are set in the store: the API does not expose them yet.
 */
describe('tickets through the app: sorts, filters and discarded tickets in the list', () => {
  const w = ticketingWorld();

  const open = async (): Promise<string> => {
    const res = await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME } }).expect(201);
    w.clock.advance({ minutes: 1 });
    return (res.body as { id: string }).id;
  };
  const prioritize = async (ticketId: string, priority: TicketPriority): Promise<void> => void (await w.as(w.http.put(`/v1/tickets/${ticketId}/priority`), w.agent(w.ada)).send({ priority }).expect(204));
  const list = (who: Headers, query = '') => w.as(w.http.get(`/v1/tickets${query}`), who);
  const pageOf = async (who: Headers, query = ''): Promise<Page> => {
    const res = await list(who, query).expect(200);
    expect(ticketListSchema.parse(res.body)).toEqual(res.body);
    return res.body as Page;
  };
  const idsOf = (page: Page): string[] => page.items.map((i) => i.id);
  /** Reads the whole list a page at a time, following the cursor each page answered. */
  const walk = async (who: Headers, query: string, limit: number): Promise<string[]> => {
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let pages = 0; pages < 30; pages += 1) {
      const page: Page = await pageOf(who, `?${query}&limit=${limit}${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
      seen.push(...idsOf(page));
      if (page.nextCursor === null) return seen;
      cursor = page.nextCursor;
    }
    throw new Error('the list never ends');
  };
  const adaActor = async (): Promise<ActorRef> => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) });

  /** Five tickets, oldest first: LOW, URGENT, HIGH, NORMAL, URGENT. */
  const five = async (): Promise<[string, string, string, string, string]> => {
    const made: string[] = [];
    for (const priority of ['LOW', 'URGENT', 'HIGH', 'NORMAL', 'URGENT'] as const) {
      const id = await open();
      await prioritize(id, priority);
      made.push(id);
    }
    return made as [string, string, string, string, string];
  };

  describe('the sorts', () => {
    it('lists newest first by default and for `newest`, oldest first for `oldest`', async () => {
      const [a, b, c] = [await open(), await open(), await open()];
      expect(idsOf(await pageOf(w.agent(w.ada)))).toEqual([c, b, a]);
      expect(idsOf(await pageOf(w.agent(w.ada), '?sort=newest'))).toEqual([c, b, a]);
      expect(idsOf(await pageOf(w.agent(w.ada), '?sort=oldest'))).toEqual([a, b, c]);
    });

    it('lists URGENT first and LOW last for `priority`, the newest first within each priority', async () => {
      const [low, urgentOld, high, normal, urgentNew] = await five();
      expect(idsOf(await pageOf(w.agent(w.ada), '?sort=priority'))).toEqual([urgentNew, urgentOld, high, normal, low]);
    });

    // The inbox of the panel opens by triage: by priority, and within each priority the ticket that has waited longest (the oldest last activity) first.
    it('lists by triage: URGENT first and, within each priority, the oldest last activity first', async () => {
      const [low, urgentOld, high, normal, urgentNew] = await five();
      expect(idsOf(await pageOf(w.agent(w.ada), '?sort=triage'))).toEqual([urgentOld, urgentNew, high, normal, low]);
    });

    it('sends a ticket that was just answered behind the ones that keep waiting, and keeps the order of creation of `newest` untouched', async () => {
      const [first, second, third] = [await open(), await open(), await open()];
      expect(idsOf(await pageOf(w.agent(w.ada), '?sort=triage'))).toEqual([first, second, third]);
      w.clock.advance({ minutes: 10 });
      await w.as(w.http.post(`/v1/tickets/${first}/notes`), w.agent(w.ada)).send({ body: 'Pedí los logs al cliente' }).expect(201);
      expect(idsOf(await pageOf(w.agent(w.ada), '?sort=triage'))).toEqual([second, third, first]);
      expect(idsOf(await pageOf(w.agent(w.ada), '?sort=newest'))).toEqual([third, second, first]); // the default order does not move
    });

    it('keeps the visibility of the list under triage: an agent never reads the ticket of a product they have no role in', async () => {
      const mine = await open();
      expect(idsOf(await pageOf(w.agent(w.ada), '?sort=triage'))).toEqual([mine]);
      expect(idsOf(await pageOf(w.agent(w.grace), '?sort=triage'))).toEqual([mine]); // another team of the product (ADR-0062)
      expect(idsOf(await pageOf(w.agent(w.bob), '?sort=triage'))).toEqual([]);
    });

    it.each(['newest', 'oldest', 'priority', 'triage'])('walks the list of `%s` a page at a time with the cursors it answers, every ticket once', async (sort) => {
      await five();
      const everything = idsOf(await pageOf(w.agent(w.ada), `?sort=${sort}&limit=100`));
      expect(everything).toHaveLength(5);
      expect(await walk(w.agent(w.ada), `sort=${sort}`, 2)).toEqual(everything);
      expect(await walk(w.agent(w.ada), `sort=${sort}`, 1)).toEqual(everything);
    });

    it('refuses a cursor under another sort (422 INVALID_TICKET_QUERY naming `cursor`), whichever pair of sorts', async () => {
      await five();
      const cursors = new Map<string, string>();
      for (const sort of ['newest', 'oldest', 'priority', 'triage']) cursors.set(sort, (await pageOf(w.agent(w.ada), `?sort=${sort}&limit=1`)).nextCursor as string);
      for (const made of cursors.keys()) {
        for (const asked of cursors.keys()) {
          if (made === asked) continue;
          const res = await list(w.agent(w.ada), `?sort=${asked}&cursor=${encodeURIComponent(cursors.get(made) as string)}`).expect(422);
          expect(w.problem(res)).toMatchObject({ code: 'INVALID_TICKET_QUERY', detail: 'Invalid ticket query: cursor' });
        }
      }
    });

    it('refuses a sort that does not exist (422, the query is strict)', async () => {
      expect(w.problem(await list(w.agent(w.ada), '?sort=sla').expect(422)).status).toBe(422);
    });
  });

  describe('the filters', () => {
    it('finds the ticket of an exact number, if the agent sees it, and no other', async () => {
      const [a, b] = [await open(), await open()];
      expect(idsOf(await pageOf(w.agent(w.ada), '?number=AAA-1'))).toEqual([a]);
      expect(idsOf(await pageOf(w.agent(w.ada), '?number=AAA-2'))).toEqual([b]);
      expect(idsOf(await pageOf(w.agent(w.ada), '?number=AAA-20'))).toEqual([]); // exact, not a prefix
      expect(idsOf(await pageOf(w.agent(w.bob), '?number=AAA-1'))).toEqual([]); // an agent of another product: the same answer as a number that does not exist
    });

    it('narrows by priority and by topic', async () => {
      const [low, urgentOld, , , urgentNew] = await five();
      for (const id of [low, urgentNew]) await w.connection.collection('tickets').updateOne({ _id: toBinary(id) }, { $set: { topicId: toBinary(TOPIC) } });
      expect(new Set(idsOf(await pageOf(w.agent(w.ada), '?priority=URGENT')))).toEqual(new Set([urgentOld, urgentNew]));
      expect(new Set(idsOf(await pageOf(w.agent(w.ada), `?topicId=${TOPIC}`)))).toEqual(new Set([low, urgentNew]));
      expect(idsOf(await pageOf(w.agent(w.ada), `?topicId=${TOPIC}&priority=URGENT`))).toEqual([urgentNew]);
    });

    it.each([['number=1042'], ['number=aaa-1'], ['priority=CRITICAL'], ['topicId=billing'], ['discarded=yes']])('refuses %s with a 422', async (query) => {
      expect((await list(w.agent(w.ada), `?${query}`).expect(422)).status).toBe(422);
    });
  });

  describe('the discarded tickets (ADR-0024)', () => {
    it('are not in the normal list; `discarded=true` lists them with why and when, and the status they had', async () => {
      const [kept, gone] = [await open(), await open()];
      const before = await pageOf(w.agent(w.ada));
      w.clock.advance({ minutes: 5 });
      expectOk(await w.app.get(DiscardTicket).execute({ actor: await adaActor(), ticketId: gone, reason: 'NOT_SUPPORT' }));
      expect(idsOf(await pageOf(w.agent(w.ada)))).toEqual([kept]);
      expect(idsOf(await pageOf(w.agent(w.ada), '?discarded=false'))).toEqual([kept]);
      const discarded = await pageOf(w.agent(w.ada), '?discarded=true');
      expect(idsOf(discarded)).toEqual([gone]);
      expect(discarded.items[0]).toMatchObject({ statusCategory: 'NEW', discard: { reason: 'NOT_SUPPORT', discardedAt: w.clock.now().toISOString() } });
      expect(discarded.items[0]?.statusCategory).toBe(before.items.find((i) => i.id === gone)?.statusCategory);
      expect((await pageOf(w.agent(w.ada))).items[0]?.discard).toBeNull();
    });

    it('have the visibility of the other tickets: every agent of the product (ADR-0062), and nobody else', async () => {
      const gone = await open();
      expectOk(await w.app.get(DiscardTicket).execute({ actor: await adaActor(), ticketId: gone, reason: 'SPAM' }));
      for (const [who, expected] of [[w.agent(w.ada), [gone]], [w.agent(w.sam), [gone]], [w.agent(w.grace), [gone]], [w.agent(w.bob), []]] as const) {
        expect(idsOf(await pageOf(who, '?discarded=true'))).toEqual(expected);
      }
    });

    it('take the sorts and their cursors, and the status category the ticket had', async () => {
      const ids = await five();
      for (const [index, id] of ids.entries()) if (index !== 2) expectOk(await w.app.get(DiscardTicket).execute({ actor: await adaActor(), ticketId: id, reason: 'SPAM' }));
      const [low, urgentOld, , normal, urgentNew] = ids; // the HIGH one is not discarded
      expect(idsOf(await pageOf(w.agent(w.ada), '?discarded=true&sort=priority'))).toEqual([urgentNew, urgentOld, normal, low]);
      expect(await walk(w.agent(w.ada), 'discarded=true&sort=oldest', 1)).toEqual([low, urgentOld, normal, urgentNew]);
      expect(idsOf(await pageOf(w.agent(w.ada), '?discarded=true&statusCategory=NEW'))).toHaveLength(4);
      expect(idsOf(await pageOf(w.agent(w.ada), '?discarded=true&statusCategory=OPEN'))).toEqual([]);
    });
  });
});

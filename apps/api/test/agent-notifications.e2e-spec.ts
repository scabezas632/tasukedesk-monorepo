import { agentNotificationListSchema, unreadNotificationCountSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';

/** SP-17: personal notices of agents, from ticketing's events through the dispatcher to the panel's bell. */
describe('personal notifications through the app', () => {
  const w = ticketingWorld();

  beforeEach(async () => {
    await w.connection.collection('agent_notifications').deleteMany({});
  });

  const open = async (): Promise<string> =>
    ((await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME } }).expect(201)).body as { id: string }).id;
  const assign = (ticketId: string, who: string, to: string) => w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), w.agent(who)).send({ agentId: to }).expect(200);
  const stored = () => w.connection.collection('agent_notifications').find({}).toArray();

  it('records one notice for the agent a supervisor assigned a ticket to, and none when an agent takes one, keeping no personal data', async () => {
    const given = await open();
    const taken = await open();
    await assign(given, w.sam, w.ada);
    await assign(taken, w.ada, w.ada);
    await w.dispatcher.drain();
    await w.dispatcher.drain(); // a second pass delivers nothing new: the inbox already holds the event
    const notices = await stored();
    expect(notices.map((doc) => [fromBinary(doc['recipientId'] as never), doc['kind'] as unknown, fromBinary(doc['ticketId'] as never)])).toEqual([[w.ada, 'TICKET_ASSIGNED', given]]);
    expect(notices[0]).toMatchObject({ ticketNumber: expect.stringMatching(/^AAA-\d+$/) as unknown, readAt: null, productId: toBinary(w.productA) });
    const everything = JSON.stringify(notices);
    for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY]) expect(everything, secret).not.toContain(secret);
  });

  it('records a notice for the assignee when the customer writes on the ticket', async () => {
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    await assign(ticketId, w.ada, w.ada);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'Still broken' }).expect(201);
    await w.dispatcher.drain();
    expect((await stored()).map((doc) => [fromBinary(doc['recipientId'] as never), doc['kind'] as unknown])).toEqual([[w.ada, 'CUSTOMER_MESSAGE']]);
  });

  describe('the bell over HTTP: GET /v1/me/notifications and the marks', () => {
    const list = (who: string, query = '') => w.as(w.http.get(`/v1/me/notifications${query}`), w.agent(who));
    const unread = async (who: string): Promise<number> => unreadNotificationCountSchema.parse((await w.as(w.http.get('/v1/me/notifications/unread-count'), w.agent(who)).expect(200)).body).unreadCount;
    const assignedToAda = async (): Promise<string> => {
      const ticketId = await open();
      await assign(ticketId, w.sam, w.ada);
      await w.dispatcher.drain();
      return ticketId;
    };

    it('lists the agent\'s own notices with the number of the ticket and the unread count, and nobody else sees them', async () => {
      const ticketId = await assignedToAda();
      const res = await list(w.ada).expect(200);
      const page = agentNotificationListSchema.parse(res.body);
      expect(res.body).toEqual(page); // nothing undeclared leaves
      expect(page.unreadCount).toBe(1);
      expect(page.nextCursor).toBeNull();
      expect(page.items).toEqual([{ id: expect.any(String) as unknown, kind: 'TICKET_ASSIGNED', ticketId, ticketNumber: expect.stringMatching(/^AAA-\d+$/) as unknown, productId: w.productA, slaClock: null, bounceCode: null, satisfactionRating: null, createdAt: w.clock.now().toISOString(), readAt: null }]);
      expect(agentNotificationListSchema.parse((await list(w.sam).expect(200)).body).items).toEqual([]);
      expect(await unread(w.ada)).toBe(1);
    });

    it('marks one notice read (204, idempotent) and says another agent\'s notice does not exist', async () => {
      await assignedToAda();
      const [notice] = agentNotificationListSchema.parse((await list(w.ada).expect(200)).body).items;
      const id = notice?.id as string;
      expect(w.problem(await w.as(w.http.post(`/v1/me/notifications/${id}/read`), w.agent(w.sam)).expect(404)).code).toBe('NOTIFICATION_NOT_FOUND');
      w.clock.advance({ minutes: 1 });
      await w.as(w.http.post(`/v1/me/notifications/${id.toUpperCase()}/read`), w.agent(w.ada)).expect(204);
      await w.as(w.http.post(`/v1/me/notifications/${id}/read`), w.agent(w.ada)).expect(204);
      expect(await unread(w.ada)).toBe(0);
      expect(agentNotificationListSchema.parse((await list(w.ada).expect(200)).body).items[0]?.readAt).toBe(w.clock.now().toISOString());
      expect(w.problem(await w.as(w.http.post('/v1/me/notifications/not-an-id/read'), w.agent(w.ada)).expect(404)).code).toBe('NOTIFICATION_NOT_FOUND');
    });

    it('marks every notice read at once', async () => {
      await assignedToAda();
      await assignedToAda();
      expect(await unread(w.ada)).toBe(2);
      await w.as(w.http.post('/v1/me/notifications/read-all'), w.agent(w.ada)).expect(204);
      expect(await unread(w.ada)).toBe(0);
    });

    it('hides the notice of a ticket the agent lost access to, in the list, the count and the mark', async () => {
      const ticketId = await assignedToAda();
      const [notice] = agentNotificationListSchema.parse((await list(w.ada).expect(200)).body).items;
      // ADR-0063: an agent sees every ticket of their product, so only a ticket of another product is gone from them (as no use case does today).
      await w.connection.collection('tickets').updateOne({ _id: toBinary(ticketId) }, { $set: { productId: toBinary(w.productB) } });
      expect(agentNotificationListSchema.parse((await list(w.ada).expect(200)).body)).toEqual({ items: [], nextCursor: null, unreadCount: 0 });
      expect(await unread(w.ada)).toBe(0);
      await w.as(w.http.post(`/v1/me/notifications/${notice?.id as string}/read`), w.agent(w.ada)).expect(404);
    });

    it('pages with the cursor it answered, and refuses a page that cannot exist (422)', async () => {
      await assignedToAda();
      await assignedToAda();
      const first = agentNotificationListSchema.parse((await list(w.ada, '?limit=1').expect(200)).body);
      const second = agentNotificationListSchema.parse((await list(w.ada, `?limit=1&cursor=${first.nextCursor as string}`).expect(200)).body);
      expect([first.items.length, second.items.length, second.nextCursor]).toEqual([1, 1, null]);
      expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
      expect(w.problem(await list(w.ada, '?cursor=forged').expect(422)).code).toBe('INVALID_LIST_QUERY');
      expect(w.problem(await list(w.ada, '?limit=0').expect(422)).code).toBe('VALIDATION_FAILED');
      expect(w.problem(await list(w.ada, '?unread=true').expect(422)).code).toBe('VALIDATION_FAILED');
    });

    it('is for agents: a customer, an API key and no credentials get a 401', async () => {
      for (const route of ['/v1/me/notifications', '/v1/me/notifications/unread-count']) {
        await w.as(w.http.get(route), await w.customer()).expect(401);
        await w.as(w.http.get(route), w.service(w.serviceKeyA)).expect(401);
        await w.http.get(route).expect(401);
      }
      await w.http.post('/v1/me/notifications/read-all').expect(401);
    });
  });
});

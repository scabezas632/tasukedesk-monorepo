import { accountNoticeListSchema, agentNotificationListSchema, unreadNotificationCountSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { ticketingWorld } from './support/ticketing-world.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const hex = (n: number): string => n.toString(16).padStart(2, '0');
const noticeId = (n: number): string => `019a0000-0000-7000-8000-0000000a01${hex(n)}`;
const eventId = (n: number): string => `019a0000-0000-7000-8000-0000000a02${hex(n)}`;

/** ADR-0102 §3.6: the notices about the agent themself (no ticket: `AGENT_RENAMED`, `AGENT_AVATAR_REMOVED`), served apart from the bell's ticket list by `GET /v1/me/account-notices`. */
describe('account notices over HTTP: GET /v1/me/account-notices and its marks', () => {
  const w = ticketingWorld();
  const list = (who: string, query = '') => w.as(w.http.get(`/v1/me/account-notices${query}`), w.agent(who));
  const unread = async (who: string): Promise<number> => unreadNotificationCountSchema.parse((await w.as(w.http.get('/v1/me/account-notices/unread-count'), w.agent(who)).expect(200)).body).unreadCount;
  const markRead = (who: string, id: string) => w.as(w.http.post(`/v1/me/account-notices/${id}/read`), w.agent(who));

  /** Stored as the renamed-agent consumer stores it (its own tests cover the event → notice step); `facts` stores another account notice instead. */
  const renamed = (n: number, recipient: string, provider: string | null, facts: Record<string, unknown> = { kind: 'AGENT_RENAMED', rename: { provider } }) =>
    w.connection.collection('agent_notifications').insertOne({
      _id: toBinary(noticeId(n)),
      tenantId: toBinary(TEST_TENANT_ID),
      recipientId: toBinary(recipient),
      ticketId: null,
      ticketNumber: null,
      productId: null,
      ...facts,
      sourceEventId: toBinary(eventId(n)),
      createdAt: w.clock.now(),
      readAt: null,
      expiresAt: new Date(w.clock.now().getTime() + 86_400_000),
    } as never);

  beforeEach(async () => {
    await w.connection.collection('agent_notifications').deleteMany({});
  });

  it('lists the agent\'s own account notices newest first with their unread count, declares every field, and keeps them out of the ticket list', async () => {
    await renamed(1, w.ada, 'acme-entra');
    await renamed(2, w.ada, null);
    await renamed(3, w.sam, 'acme-entra');
    await renamed(4, w.ada, null, { kind: 'AGENT_AVATAR_REMOVED', avatarRemoval: { reason: 'INAPPROPRIATE' } }); // ADR-0102 §2.10
    const res = await list(w.ada).expect(200);
    const page = accountNoticeListSchema.parse(res.body);
    expect(res.body).toEqual(page); // nothing undeclared leaves
    expect(page).toEqual({
      items: [
        { id: noticeId(4), kind: 'AGENT_AVATAR_REMOVED', rename: null, avatarRemoval: { reason: 'INAPPROPRIATE' }, createdAt: w.clock.now().toISOString(), readAt: null },
        { id: noticeId(2), kind: 'AGENT_RENAMED', rename: { provider: null }, avatarRemoval: null, createdAt: w.clock.now().toISOString(), readAt: null },
        { id: noticeId(1), kind: 'AGENT_RENAMED', rename: { provider: 'acme-entra' }, avatarRemoval: null, createdAt: w.clock.now().toISOString(), readAt: null },
      ],
      nextCursor: null,
      unreadCount: 3,
    });
    expect(await unread(w.ada)).toBe(3);
    // The ticket list and its count are unchanged: /v1/me/notifications keeps its shape.
    const bell = agentNotificationListSchema.parse((await w.as(w.http.get('/v1/me/notifications'), w.agent(w.ada)).expect(200)).body);
    expect(bell).toEqual({ items: [], nextCursor: null, unreadCount: 0 });
  });

  it('pages with a cursor, and refuses a bad limit or cursor', async () => {
    for (const n of [1, 2, 3]) await renamed(n, w.ada, 'acme-entra');
    const first = accountNoticeListSchema.parse((await list(w.ada, '?limit=2').expect(200)).body);
    expect(first.items.map((item) => item.id)).toEqual([noticeId(3), noticeId(2)]);
    const second = accountNoticeListSchema.parse((await list(w.ada, `?limit=2&cursor=${first.nextCursor ?? ''}`).expect(200)).body);
    expect(second).toMatchObject({ items: [{ id: noticeId(1) }], nextCursor: null });
    expect(w.problem(await list(w.ada, '?limit=0').expect(422)).code).toBe('VALIDATION_FAILED');
    expect(w.problem(await list(w.ada, '?cursor=nope').expect(422)).code).toBe('INVALID_LIST_QUERY');
    expect(w.problem(await list(w.ada, '?extra=1').expect(422)).code).toBe('VALIDATION_FAILED');
  });

  it('marks one read (204, idempotent); another agent\'s notice and a ticket notice do not exist here', async () => {
    await renamed(1, w.ada, 'acme-entra');
    await renamed(2, w.sam, 'acme-entra');
    expect(w.problem(await markRead(w.ada, noticeId(2)).expect(404)).code).toBe('NOTIFICATION_NOT_FOUND');
    expect(w.problem(await markRead(w.ada, 'not-an-id').expect(404)).code).toBe('NOTIFICATION_NOT_FOUND');
    w.clock.advance({ minutes: 1 });
    await markRead(w.ada, noticeId(1).toUpperCase()).expect(204);
    await markRead(w.ada, noticeId(1)).expect(204);
    expect(await unread(w.ada)).toBe(0);
    expect(await unread(w.sam)).toBe(1);
    expect(accountNoticeListSchema.parse((await list(w.ada).expect(200)).body).items[0]?.readAt).toBe(w.clock.now().toISOString());

    const ticketId = ((await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: 'Broken', requester: { email: 'someone@example.test' } }).expect(201)).body as { id: string }).id;
    await w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), w.agent(w.sam)).send({ agentId: w.ada }).expect(200);
    await w.dispatcher.drain();
    const [ticketNotice] = agentNotificationListSchema.parse((await w.as(w.http.get('/v1/me/notifications'), w.agent(w.ada)).expect(200)).body).items;
    expect(w.problem(await markRead(w.ada, ticketNotice?.id as string).expect(404)).code).toBe('NOTIFICATION_NOT_FOUND');
  });

  it('is for agents only: a customer token, an API key and no credentials are a 401', async () => {
    await w.as(w.http.get('/v1/me/account-notices'), await w.customer()).expect(401);
    await w.as(w.http.get('/v1/me/account-notices/unread-count'), w.service(w.serviceKeyA)).expect(401);
    await w.http.post(`/v1/me/account-notices/${noticeId(1)}/read`).expect(401);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryAgentNotifications } from '../../../../test/in-memory/in-memory-agent-notifications.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { AgentNotification } from '../../domain/agent-notification.js';
import { NotificationNotFoundError, NotificationsNotAllowedError } from '../../domain/notification.errors.js';
import { CountMyUnreadAccountNotices, ListMyAccountNotices, MarkAccountNoticeRead, MAX_UNREAD_ACCOUNT_NOTICES } from '../my-account-notices.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const SAM = '00000000-0000-7000-8000-0000000000a2';
const PRODUCT = '00000000-0000-7000-8000-0000000000e1';
const hex = (n: number): string => n.toString(16).padStart(2, '0');
const noticeId = (n: number): string => `00000000-0000-7000-8000-0000000002${hex(n)}`;
const eventId = (n: number): string => `00000000-0000-7000-8000-0000000003${hex(n)}`;
const TICKET = '00000000-0000-7000-8000-000000000101';

const ada: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const contact: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ADA, productId: PRODUCT, companyScope: false };

/** ADR-0102 §3.6: the notices about the agent themself (no ticket), listed apart from the bell's ticket notices (`GET /v1/me/account-notices`). */
describe('the account notices of an agent', () => {
  let clock: FakeClock;
  let store: InMemoryAgentNotifications;
  let list: ListMyAccountNotices;
  let count: CountMyUnreadAccountNotices;
  let markRead: MarkAccountNoticeRead;

  const renamed = async (n: number, recipient = ADA): Promise<void> => {
    await store.add(AgentNotification.create({ id: noticeId(n), recipientId: recipient, kind: 'AGENT_RENAMED', ticketId: null, ticketNumber: null, productId: null, slaClock: null, bounceCode: null, rename: { provider: 'acme-entra' }, sourceEventId: eventId(n) }, clock.now()));
  };
  const onATicket = async (n: number): Promise<void> => {
    await store.add(AgentNotification.create({ id: noticeId(n), recipientId: ADA, kind: 'TICKET_ASSIGNED', ticketId: TICKET, ticketNumber: 'IBU-1', productId: PRODUCT, slaClock: null, bounceCode: null, sourceEventId: eventId(n) }, clock.now()));
  };

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-11-07T10:00:00.000Z'));
    store = new InMemoryAgentNotifications();
    list = new ListMyAccountNotices({ notifications: store });
    count = new CountMyUnreadAccountNotices({ notifications: store });
    markRead = new MarkAccountNoticeRead({ notices: store, clock });
  });

  describe('ListMyAccountNotices', () => {
    it('lists only the agent\'s own notices without a ticket, newest first, with their unread count', async () => {
      await renamed(1);
      await onATicket(2);
      await renamed(3);
      await renamed(4, SAM);
      const page = expectOk(await list.execute({ actor: ada }));
      expect(page.items.map((item) => item.id)).toEqual([noticeId(3), noticeId(1)]);
      expect(page.items[0]).toEqual({ id: noticeId(3), kind: 'AGENT_RENAMED', rename: { provider: 'acme-entra' }, avatarRemoval: null, createdAt: clock.now(), readAt: null });
      expect(page).toMatchObject({ nextCursor: null, unreadCount: 2 });
    });

    it('pages with a cursor and never repeats a notice', async () => {
      for (const n of [1, 2, 3]) await renamed(n);
      const first = expectOk(await list.execute({ actor: ada, limit: 2 }));
      expect(first.items.map((item) => item.id)).toEqual([noticeId(3), noticeId(2)]);
      expect(first.nextCursor).not.toBeNull();
      const second = expectOk(await list.execute({ actor: ada, limit: 2, cursor: first.nextCursor as string }));
      expect(second.items.map((item) => item.id)).toEqual([noticeId(1)]);
      expect(second.nextCursor).toBeNull();
    });

    it('refuses a limit out of bounds and a cursor that is not one', async () => {
      expectErr(await list.execute({ actor: ada, limit: 0 }), InvalidListQueryError);
      expectErr(await list.execute({ actor: ada, cursor: 'not-a-cursor' }), InvalidListQueryError);
    });

    it('is for agents only', async () => {
      expectErr(await list.execute({ actor: contact }), NotificationsNotAllowedError);
      expectErr(await count.execute({ actor: contact }), NotificationsNotAllowedError);
      expectErr(await markRead.execute({ actor: contact, notificationId: noticeId(1) }), NotificationsNotAllowedError);
    });
  });

  describe('CountMyUnreadAccountNotices', () => {
    it('counts the unread notices without a ticket only, up to a cap', async () => {
      await onATicket(1);
      for (let n = 2; n < MAX_UNREAD_ACCOUNT_NOTICES + 5; n += 1) await renamed(n);
      expect(expectOk(await count.execute({ actor: ada })).unreadCount).toBe(MAX_UNREAD_ACCOUNT_NOTICES);
    });
  });

  describe('MarkAccountNoticeRead', () => {
    it('marks one read at the instant of the clock, idempotently, and the count goes down', async () => {
      await renamed(1);
      clock.advance({ minutes: 1 });
      expectOk(await markRead.execute({ actor: ada, notificationId: noticeId(1).toUpperCase() }));
      const at = clock.now();
      clock.advance({ minutes: 1 });
      expectOk(await markRead.execute({ actor: ada, notificationId: noticeId(1) }));
      expect(expectOk(await list.execute({ actor: ada })).items[0]?.readAt).toEqual(at);
      expect(expectOk(await count.execute({ actor: ada })).unreadCount).toBe(0);
    });

    it('says a notice of a ticket, somebody else\'s, an unknown one and a value that is no id do not exist here', async () => {
      await onATicket(1);
      await renamed(2, SAM);
      for (const notificationId of [noticeId(1), noticeId(2), noticeId(9), 'not-an-id']) expectErr(await markRead.execute({ actor: ada, notificationId }), NotificationNotFoundError);
      const ticketNotice = await store.findOf(ADA, noticeId(1));
      expect(ticketNotice.isSome() && ticketNotice.unwrap().readAt).toBeNull();
    });
  });
});

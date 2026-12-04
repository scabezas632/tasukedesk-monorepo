import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeNotifiedTickets } from '../../../../test/fakes/fake-notified-tickets.js';
import { InMemoryAgentNotifications } from '../../../../test/in-memory/in-memory-agent-notifications.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { SubscriptionTargetRef } from '../../domain/customer-subscription.js';
import type { SubscribableCustomers, SubscribableName } from '../ports/subscribable-customers.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { AgentNotification } from '../../domain/agent-notification.js';
import { NotificationNotFoundError, NotificationsNotAllowedError } from '../../domain/notification.errors.js';
import { CountMyUnreadNotifications, ListMyNotifications, MarkAllNotificationsRead, MarkNotificationRead, MAX_UNREAD_COUNTED, MAX_UNREAD_TICKETS } from '../my-notifications.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const SAM = '00000000-0000-7000-8000-0000000000a2';
const PRODUCT = '00000000-0000-7000-8000-0000000000e1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
const ticketId = (n: number): string => `00000000-0000-7000-8000-0000000001${n.toString(16).padStart(2, '0')}`;
const noticeId = (n: number): string => `00000000-0000-7000-8000-0000000002${n.toString(16).padStart(2, '0')}`;
const eventId = (n: number): string => `00000000-0000-7000-8000-0000000003${n.toString(16).padStart(2, '0')}`;

const ada: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [HELP_DESK] };
const sam: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: SAM, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [HELP_DESK] };

/** The names the reader may read now, as the test sets them: a contact or company absent from it is one they cannot read (or that no longer exists). */
class FakeSubscribableCustomers implements SubscribableCustomers {
  readonly readable = new Map<string, string>();
  readonly asked: Array<readonly SubscriptionTargetRef[]> = [];
  canRead(): Promise<boolean> {
    return Promise.resolve(true);
  }
  namesOf(_actor: ActorRef, targets: readonly SubscriptionTargetRef[]): Promise<readonly SubscribableName[]> {
    this.asked.push(targets);
    return Promise.resolve(targets.flatMap((t) => (this.readable.has(`${t.target}/${t.targetId}`) ? [{ ...t, name: this.readable.get(`${t.target}/${t.targetId}`) as string, companyName: null }] : [])));
  }
}

describe('the personal notices of an agent', () => {
  let clock: FakeClock;
  let store: InMemoryAgentNotifications;
  let tickets: FakeNotifiedTickets;
  let customers: FakeSubscribableCustomers;
  let list: ListMyNotifications;
  let count: CountMyUnreadNotifications;
  let markRead: MarkNotificationRead;
  let markAll: MarkAllNotificationsRead;

  /** Notice `n` for `recipient`, about ticket `n` (of the help desk unless told otherwise); higher `n` is newer (ids are UUIDv7). */
  const notice = async (n: number, recipient = ADA, ownerTeamId = HELP_DESK): Promise<void> => {
    tickets.add({ id: ticketId(n), number: `IBU-${n}`, productId: PRODUCT, ownerTeamId, assigneeId: recipient });
    await store.add(AgentNotification.create({ id: noticeId(n), recipientId: recipient, kind: 'TICKET_ASSIGNED', ticketId: ticketId(n), ticketNumber: `IBU-${n}`, productId: PRODUCT, slaClock: null, bounceCode: null, satisfactionRating: null, sourceEventId: eventId(n) }, clock.now()));
  };

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-10-13T10:00:00.000Z'));
    store = new InMemoryAgentNotifications();
    tickets = new FakeNotifiedTickets();
    customers = new FakeSubscribableCustomers();
    list = new ListMyNotifications({ notifications: store, tickets, customers });
    count = new CountMyUnreadNotifications({ notifications: store, tickets });
    markRead = new MarkNotificationRead({ notices: store, tickets, clock });
    markAll = new MarkAllNotificationsRead({ notices: store, clock });
  });

  describe('ListMyNotifications', () => {
    it('lists only the agent\'s own notices, newest first, with the unread count', async () => {
      await notice(1);
      await notice(2);
      await notice(3, SAM);
      const page = expectOk(await list.execute({ actor: ada }));
      expect(page.items.map((item) => item.ticketNumber)).toEqual(['IBU-2', 'IBU-1']);
      expect(page.items[0]).toEqual({ id: noticeId(2), kind: 'TICKET_ASSIGNED', ticketId: ticketId(2), ticketNumber: 'IBU-2', productId: PRODUCT, slaClock: null, bounceCode: null, automation: null, satisfactionRating: null, createdAt: clock.now(), readAt: null });
      expect(page).toMatchObject({ nextCursor: null, unreadCount: 2 });
    });

    it('pages with a cursor and never repeats a notice', async () => {
      for (let n = 1; n <= 5; n += 1) await notice(n);
      const first = expectOk(await list.execute({ actor: ada, limit: 2 }));
      expect(first.items.map((item) => item.ticketNumber)).toEqual(['IBU-5', 'IBU-4']);
      const second = expectOk(await list.execute({ actor: ada, limit: 2, cursor: first.nextCursor as string }));
      expect(second.items.map((item) => item.ticketNumber)).toEqual(['IBU-3', 'IBU-2']);
      const third = expectOk(await list.execute({ actor: ada, limit: 2, cursor: second.nextCursor as string }));
      expect(third.items.map((item) => item.ticketNumber)).toEqual(['IBU-1']);
      expect(third.nextCursor).toBeNull();
    });

    it('hides the notices of a ticket the agent can no longer see, in the page and in the count', async () => {
      await notice(1);
      await notice(2, ADA, OTHER_TEAM); // the ticket moved to a team Ada is not in
      await notice(3);
      const page = expectOk(await list.execute({ actor: ada, limit: 1 }));
      expect(page.items.map((item) => item.ticketNumber)).toEqual(['IBU-3']);
      const rest = expectOk(await list.execute({ actor: ada, limit: 1, cursor: page.nextCursor as string }));
      expect(rest.items.map((item) => item.ticketNumber)).toEqual(['IBU-1']);
      expect(rest.unreadCount).toBe(2);
      expect(expectOk(await count.execute({ actor: ada }))).toEqual({ unreadCount: 2 });
    });

    it('fills a page past a long run of hidden notices, and ends it with a cursor when the run is longer than it looks at once', async () => {
      await notice(1);
      for (let n = 2; n <= 12; n += 1) await notice(n, ADA, OTHER_TEAM);
      const page = expectOk(await list.execute({ actor: ada, limit: 1 }));
      // 11 hidden notices: more than the batches of one call read (4 batches of limit + 1), so the page is short and says where to go on
      expect(page.items).toEqual([]);
      expect(page.nextCursor).not.toBeNull();
      const rest = expectOk(await list.execute({ actor: ada, limit: 1, cursor: page.nextCursor as string }));
      expect(rest.items.map((item) => item.ticketNumber)).toEqual(['IBU-1']);
      expect(rest.nextCursor).toBeNull();
    });

    it.each([
      ['a limit out of range', { limit: 0 }, 'limit'],
      ['a cursor the API did not make', { cursor: 'not-a-cursor' }, 'cursor'],
    ])('refuses %s, naming the field', async (_, query, field) => {
      expect(expectErr(await list.execute({ actor: ada, ...query }), InvalidListQueryError).field).toBe(field);
    });

    it('is for agents only', async () => {
      const contact: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ADA, productId: PRODUCT, companyScope: false };
      expectErr(await list.execute({ actor: contact }), NotificationsNotAllowedError);
      expectErr(await count.execute({ actor: contact }), NotificationsNotAllowedError);
      expectErr(await markAll.execute({ actor: contact }), NotificationsNotAllowedError);
      expectErr(await markRead.execute({ actor: contact, notificationId: noticeId(1) }), NotificationsNotAllowedError);
    });
  });

  describe('CountMyUnreadNotifications', () => {
    it('stays bounded for an agent who never reads: it asks ticketing about the newest tickets only and counts up to what the bell shows (99+)', async () => {
      const many = MAX_UNREAD_TICKETS + 50;
      for (let n = 1; n <= many; n += 1) {
        const ticket = `00000000-0000-7000-8000-00000001${n.toString(16).padStart(4, '0')}`;
        tickets.add({ id: ticket, number: `IBU-${n}`, productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: ADA });
        await store.add(
          AgentNotification.create(
            { id: `00000000-0000-7000-8000-00000002${n.toString(16).padStart(4, '0')}`, recipientId: ADA, kind: 'TICKET_ASSIGNED', ticketId: ticket, ticketNumber: `IBU-${n}`, productId: PRODUCT, slaClock: null, bounceCode: null, satisfactionRating: null, sourceEventId: `00000000-0000-7000-8000-00000003${n.toString(16).padStart(4, '0')}` },
            clock.now(),
          ),
        );
      }
      const asked = vi.spyOn(tickets, 'visibleTo');

      expect(expectOk(await count.execute({ actor: ada }))).toEqual({ unreadCount: MAX_UNREAD_COUNTED });
      expect(asked.mock.calls[0]?.[1]).toHaveLength(MAX_UNREAD_TICKETS);
      expect(asked.mock.calls[0]?.[1]).toContain(`00000000-0000-7000-8000-00000001${many.toString(16).padStart(4, '0')}`);
    });
  });

  describe('MarkNotificationRead', () => {
    it('marks one notice read at the instant of the clock, and the count goes down', async () => {
      await notice(1);
      await notice(2);
      clock.advance({ minutes: 5 });
      expectOk(await markRead.execute({ actor: ada, notificationId: noticeId(1).toUpperCase() }));
      const page = expectOk(await list.execute({ actor: ada }));
      expect(page.items.map((item) => [item.ticketNumber, item.readAt])).toEqual([['IBU-2', null], ['IBU-1', clock.now()]]);
      expect(page.unreadCount).toBe(1);
    });

    it('marks read a notice about the agent (AGENT_RENAMED: no ticket to see, ADR-0102 §3.6), which the ticket list leaves out', async () => {
      await store.add(AgentNotification.create({ id: noticeId(30), recipientId: ADA, kind: 'AGENT_RENAMED', ticketId: null, ticketNumber: null, productId: null, slaClock: null, bounceCode: null, rename: { provider: 'acme-entra' }, sourceEventId: eventId(30) }, clock.now()));
      expect(expectOk(await list.execute({ actor: ada })).items).toEqual([]);
      expectOk(await markRead.execute({ actor: ada, notificationId: noticeId(30) }));
      expect(store.all().find((row) => row.id === noticeId(30))?.readAt).toEqual(clock.now());
    });

    it('is idempotent: the first read instant is kept', async () => {
      await notice(1);
      expectOk(await markRead.execute({ actor: ada, notificationId: noticeId(1) }));
      const firstRead = clock.now();
      clock.advance({ minutes: 1 });
      expectOk(await markRead.execute({ actor: ada, notificationId: noticeId(1) }));
      expect(store.all().find((row) => row.id === noticeId(1))?.readAt).toEqual(firstRead);
    });

    it('says a notice of somebody else, one of a ticket the agent no longer sees, an unknown one and a value that is no id do not exist', async () => {
      await notice(1, SAM);
      await notice(2, ADA, OTHER_TEAM);
      for (const id of [noticeId(1), noticeId(2), noticeId(99), 'nope']) expectErr(await markRead.execute({ actor: ada, notificationId: id }), NotificationNotFoundError);
      expect(expectOk(await count.execute({ actor: sam }))).toEqual({ unreadCount: 1 });
      // The hidden notice of the other team's ticket was not marked read behind the refusal.
      expect(store.all().find((row) => row.id === noticeId(2))?.readAt).toBeNull();
    });
  });

  describe('MarkAllNotificationsRead', () => {
    it('marks every notice of the agent read, and nobody else\'s', async () => {
      await notice(1);
      await notice(2);
      await notice(3, SAM);
      expectOk(await markAll.execute({ actor: ada }));
      expect(expectOk(await count.execute({ actor: ada }))).toEqual({ unreadCount: 0 });
      expect(expectOk(await count.execute({ actor: sam }))).toEqual({ unreadCount: 1 });
    });
  });

  // ADR-0140 §2: the bell words «Nuevo ticket de ACME» / «Ticket vinculado a ACME» with the CURRENT name, read when the list is read.
  describe('a SUBSCRIPTION_TICKET notice in the list (ADR-0140 §2)', () => {
    const COMPANY = '00000000-0000-7000-8000-00000000c101';
    const CONTACT = '00000000-0000-7000-8000-00000000c001';
    const subscriptionNotice = async (n: number, subscription: { target: 'CONTACT' | 'COMPANY'; targetId: string; reason: 'OPENED' | 'LINKED' }): Promise<void> => {
      tickets.add({ id: ticketId(n), number: `IBU-${n}`, productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: null });
      await store.add(AgentNotification.create({ id: noticeId(n), recipientId: ADA, kind: 'SUBSCRIPTION_TICKET', ticketId: ticketId(n), ticketNumber: `IBU-${n}`, productId: PRODUCT, slaClock: null, bounceCode: null, subscription, sourceEventId: eventId(n) }, clock.now()));
    };

    it('lists what it follows and why with the current name of the contact or company for the reader, and keeps the shape of the other notices', async () => {
      customers.readable.set(`COMPANY/${COMPANY}`, 'ACME Ltda.');
      customers.readable.set(`CONTACT/${CONTACT}`, 'Jane Doe');
      await notice(1);
      await subscriptionNotice(2, { target: 'COMPANY', targetId: COMPANY, reason: 'LINKED' });
      await subscriptionNotice(3, { target: 'CONTACT', targetId: CONTACT, reason: 'OPENED' });
      const page = expectOk(await list.execute({ actor: ada }));
      expect(page.items.map((item) => item.subscription)).toEqual([
        { target: 'CONTACT', targetId: CONTACT, reason: 'OPENED', name: 'Jane Doe' },
        { target: 'COMPANY', targetId: COMPANY, reason: 'LINKED', name: 'ACME Ltda.' },
        undefined,
      ]);
      expect(page.items[2]).toEqual({ id: noticeId(1), kind: 'TICKET_ASSIGNED', ticketId: ticketId(1), ticketNumber: 'IBU-1', productId: PRODUCT, slaClock: null, bounceCode: null, automation: null, satisfactionRating: null, createdAt: clock.now(), readAt: null });
    });

    it('gives a null name when the reader can no longer read the contact or company, and asks the names once for the whole page', async () => {
      await subscriptionNotice(1, { target: 'COMPANY', targetId: COMPANY, reason: 'OPENED' });
      await subscriptionNotice(2, { target: 'COMPANY', targetId: COMPANY, reason: 'LINKED' });
      const page = expectOk(await list.execute({ actor: ada }));
      expect(page.items.map((item) => item.subscription?.name)).toEqual([null, null]);
      expect(customers.asked).toEqual([[{ target: 'COMPANY', targetId: COMPANY }]]);
    });

    it('asks nothing of the contacts when the page has no such notice', async () => {
      await notice(1);
      expectOk(await list.execute({ actor: ada }));
      expect(customers.asked).toEqual([]);
    });
  });
});

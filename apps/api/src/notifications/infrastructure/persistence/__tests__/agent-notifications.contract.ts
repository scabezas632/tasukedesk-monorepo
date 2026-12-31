import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AgentNotificationReader } from '../../../application/ports/agent-notification.reader.js';
import { AgentNotification } from '../../../domain/agent-notification.js';
import type { AgentNotificationRepository } from '../../../domain/agent-notification.repository.js';

export type AgentNotificationStore = AgentNotificationRepository & AgentNotificationReader;

const ADA = '00000000-0000-7000-8000-0000000000a1';
const SAM = '00000000-0000-7000-8000-0000000000a2';
const PRODUCT = '00000000-0000-7000-8000-0000000000e1';
const AT = new Date('2036-06-01T12:00:00.000Z'); // ahead of the real clock: the TTL monitor must not purge in the middle of a test
const hex = (n: number): string => n.toString(16).padStart(2, '0');
const id = (n: number): string => `00000000-0000-7000-8000-0000000002${hex(n)}`;
const ticket = (n: number): string => `00000000-0000-7000-8000-0000000001${hex(n)}`;
const event = (n: number): string => `00000000-0000-7000-8000-0000000003${hex(n)}`;

const noticeOf = (n: number, recipientId = ADA, ticketN = n, eventN = n): AgentNotification =>
  AgentNotification.create({ id: id(n), recipientId, kind: 'CUSTOMER_MESSAGE', ticketId: ticket(ticketN), ticketNumber: `IBU-${n}`, productId: PRODUCT, slaClock: null, bounceCode: null, satisfactionRating: null, sourceEventId: event(eventN) }, AT);

/** The same suite for the in-memory store and the Mongo one (tdd-workflow): what the use cases rely on. */
export function agentNotificationsContract(make: () => Promise<{ readonly store: AgentNotificationStore; readonly reset: () => Promise<void> }>): void {
  let store: AgentNotificationStore;

  beforeEach(async () => {
    const made = await make();
    await made.reset();
    store = made.store;
  });

  it('stores a notice and reads it back for its recipient only', async () => {
    await store.add(noticeOf(1));
    const found = await store.findOf(ADA, id(1));
    expect(found.isSome() && found.unwrap()).toEqual(noticeOf(1));
    expect((await store.findOf(SAM, id(1))).isNone()).toBe(true);
    expect((await store.findOf(ADA, id(9))).isNone()).toBe(true);
  });

  it('keeps the clock of an SLA notice and lists it with the row (ADR-0058 §5)', async () => {
    const sla = AgentNotification.create({ id: id(7), recipientId: ADA, kind: 'SLA_BREACHED', ticketId: ticket(7), ticketNumber: 'IBU-7', productId: PRODUCT, slaClock: 'RESOLUTION', bounceCode: null, satisfactionRating: null, sourceEventId: event(7) }, AT);
    await store.add(sla);
    await store.add(noticeOf(8));
    const found = await store.findOf(ADA, id(7));
    expect(found.isSome() && found.unwrap()).toEqual(sla);
    expect((await store.page({ recipientId: ADA, limit: 10 })).map((row) => [row.kind, row.slaClock])).toEqual([
      ['CUSTOMER_MESSAGE', null],
      ['SLA_BREACHED', 'RESOLUTION'],
    ]);
  });

  it('keeps the instant an escalation SLA notice is due, and reads a notice stored without it as null (ADR-0140 §4)', async () => {
    const due = new Date('2036-06-01T15:30:00.000Z');
    const level = AgentNotification.create({ id: id(10), recipientId: ADA, kind: 'ESCALATION_SLA_AT_RISK', ticketId: ticket(10), ticketNumber: 'IBU-10', productId: PRODUCT, slaClock: 'TAKE', slaDueAt: due, bounceCode: null, sourceEventId: event(10) }, AT);
    await store.add(level);
    await store.add(noticeOf(11));
    const found = await store.findOf(ADA, id(10));
    expect(found.isSome() && found.unwrap().slaDueAt).toEqual(due);
    const plain = await store.findOf(ADA, id(11));
    expect(plain.isSome() && plain.unwrap().slaDueAt).toBeNull();
  });

  it('keeps the rule and its text of an automation notice and lists them with the row (ADR-0085 §3)', async () => {
    const RULE = '00000000-0000-7000-8000-0000000000d9';
    const ruled = AgentNotification.create(
      { id: id(8), recipientId: ADA, kind: 'AUTOMATION_NOTICE', ticketId: ticket(8), ticketNumber: 'IBU-8', productId: PRODUCT, slaClock: null, bounceCode: null, satisfactionRating: null, automation: { ruleId: RULE, ruleName: 'Urgentes', text: 'Revisar hoy' }, sourceEventId: event(8) },
      AT,
    );
    await store.add(ruled);
    expect((await store.findOf(ADA, id(8))).unwrap().automation).toEqual({ ruleId: RULE, ruleName: 'Urgentes', text: 'Revisar hoy' });
    expect((await store.page({ recipientId: ADA, limit: 1 }))[0]?.automation).toEqual({ ruleId: RULE, ruleName: 'Urgentes', text: 'Revisar hoy' });
  });

  it('keeps the code of a bounced reply notice and lists it with the row (ADR-0061 §7)', async () => {
    const bounced = AgentNotification.create({ id: id(7), recipientId: ADA, kind: 'REPLY_BOUNCED', ticketId: ticket(7), ticketNumber: 'IBU-7', productId: PRODUCT, slaClock: null, bounceCode: 'MAILBOX_FULL', satisfactionRating: null, sourceEventId: event(7) }, AT);
    await store.add(bounced);
    await store.add(noticeOf(8));
    const found = await store.findOf(ADA, id(7));
    expect(found.isSome() && found.unwrap()).toEqual(bounced);
    expect((await store.page({ recipientId: ADA, limit: 10 })).map((row) => [row.kind, row.bounceCode])).toEqual([
      ['CUSTOMER_MESSAGE', null],
      ['REPLY_BOUNCED', 'MAILBOX_FULL'],
    ]);
  });

  it.each([
    ['THUMBS', 0],
    ['ONE_TO_THREE', 1],
    ['ONE_TO_FIVE', 2],
  ] as const)('keeps the rating and scale of a low-rating notice on the %s scale and lists them with the row (ADR-0086 §7)', async (scale, rating) => {
    const low = AgentNotification.create(
      { id: id(9), recipientId: ADA, kind: 'SATISFACTION_LOW_RATING', ticketId: ticket(9), ticketNumber: 'IBU-9', productId: PRODUCT, slaClock: null, bounceCode: null, satisfactionRating: rating, satisfactionScale: scale, sourceEventId: event(9) },
      AT,
    );
    await store.add(low);
    await store.add(noticeOf(10));
    const found = await store.findOf(ADA, id(9));
    expect(found.isSome() && found.unwrap()).toEqual(low);
    const rows = await store.page({ recipientId: ADA, limit: 10 });
    expect(rows.map((row) => [row.kind, row.satisfactionRating, row.satisfactionScale])).toEqual([
      ['CUSTOMER_MESSAGE', null, undefined],
      ['SATISFACTION_LOW_RATING', rating, scale],
    ]);
  });

  it('keeps a notice without a ticket (AGENT_RENAMED, ADR-0102 §3.6) and leaves it out of the ticket reads of the bell until /v1 can carry it', async () => {
    const renamed = AgentNotification.create({ id: id(40), recipientId: ADA, kind: 'AGENT_RENAMED', ticketId: null, ticketNumber: null, productId: null, slaClock: null, bounceCode: null, rename: { provider: 'acme-entra' }, sourceEventId: event(40) }, AT);
    await store.add(renamed);
    await store.add(noticeOf(1));
    const found = await store.findOf(ADA, id(40));
    expect(found.isSome() && found.unwrap()).toEqual(renamed);
    expect((await store.page({ recipientId: ADA, limit: 10 })).map((row) => row.id)).toEqual([id(1)]);
    expect(await store.unreadTicketIds(ADA, 10)).toEqual([ticket(1)]);
    const byAdmin = AgentNotification.create({ ...renamed, id: id(41), sourceEventId: event(41), rename: { provider: null } }, AT);
    await store.add(byAdmin);
    const admin = await store.findOf(ADA, id(41));
    expect(admin.isSome() && admin.unwrap().rename).toEqual({ provider: null });
  });

  // ADR-0102 §2.10: an administrator removed the agent's image; the notice keeps the reason only, and is an account notice like a rename.
  it('keeps the reason of an AGENT_AVATAR_REMOVED notice and lists it with the account notices, outside the bell', async () => {
    const removed = AgentNotification.create(
      { id: id(45), recipientId: ADA, kind: 'AGENT_AVATAR_REMOVED', ticketId: null, ticketNumber: null, productId: null, slaClock: null, bounceCode: null, avatarRemoval: { reason: 'IMPERSONATION' }, sourceEventId: event(45) },
      AT,
    );
    await store.add(removed);
    const found = await store.findOf(ADA, id(45));
    expect(found.isSome() && found.unwrap()).toEqual(removed);
    expect(await store.page({ recipientId: ADA, limit: 10 })).toEqual([]);
    expect(await store.accountPage({ recipientId: ADA, limit: 10 })).toEqual([{ id: id(45), kind: 'AGENT_AVATAR_REMOVED', rename: null, avatarRemoval: { reason: 'IMPERSONATION' }, createdAt: AT, readAt: null }]);
    expect(await store.countUnreadAccount(ADA, 10)).toBe(1);
  });

  // ADR-0173 §2: the hour of a maintenance came. No ticket, so it is listed with the account notices.
  it('keeps the maintenance of a MAINTENANCE_DUE notice and lists it with the account notices, outside the bell', async () => {
    const maintenance = { bulletinId: '00000000-0000-7000-8000-00000000b001', title: 'Mantención de documentos', moment: 'START' } as const;
    const due = AgentNotification.create({ id: id(46), recipientId: ADA, kind: 'MAINTENANCE_DUE', ticketId: null, ticketNumber: null, productId: null, slaClock: null, bounceCode: null, maintenance, sourceEventId: event(46) }, AT);
    await store.add(due);
    const found = await store.findOf(ADA, id(46));
    expect(found.isSome() && found.unwrap()).toEqual(due);
    expect(await store.page({ recipientId: ADA, limit: 10 })).toEqual([]);
    expect(await store.accountPage({ recipientId: ADA, limit: 10 })).toEqual([{ id: id(46), kind: 'MAINTENANCE_DUE', rename: null, avatarRemoval: null, maintenance, createdAt: AT, readAt: null }]);
  });

  // ADR-0191 §4: nor has the news of an erasure.
  it('keeps the erasure of a PERSONAL_DATA_ERASURE notice and lists it with the account notices, outside the bell', async () => {
    const personalDataErasure = { requestId: id(48), number: 'PRI-12', outcome: 'FINISHED' } as const;
    const news = AgentNotification.create({ id: id(49), recipientId: ADA, kind: 'PERSONAL_DATA_ERASURE', ticketId: null, ticketNumber: null, productId: null, slaClock: null, bounceCode: null, personalDataErasure, sourceEventId: event(49) }, AT);
    await store.add(news);
    expect((await store.findOf(ADA, id(49))).unwrap()).toMatchObject({ kind: 'PERSONAL_DATA_ERASURE', personalDataErasure });
    expect(await store.page({ recipientId: ADA, limit: 10 })).toEqual([]);
    expect(await store.accountPage({ recipientId: ADA, limit: 10 })).toEqual([{ id: id(49), kind: 'PERSONAL_DATA_ERASURE', rename: null, avatarRemoval: null, personalDataErasure, createdAt: AT, readAt: null }]);
  });

  // ADR-0191 §1: nor has the reminder of a request.
  it('keeps the request of a PERSONAL_DATA_REQUEST_DUE notice and lists it with the account notices, outside the bell', async () => {
    const personalDataRequest = { requestId: id(48), number: 'PRI-12', dueOn: '2027-04-09' };
    const due = AgentNotification.create({ id: id(49), recipientId: ADA, kind: 'PERSONAL_DATA_REQUEST_DUE', ticketId: null, ticketNumber: null, productId: null, slaClock: null, bounceCode: null, personalDataRequest, sourceEventId: event(49) }, AT);
    await store.add(due);
    expect((await store.findOf(ADA, id(49))).unwrap()).toMatchObject({ kind: 'PERSONAL_DATA_REQUEST_DUE', personalDataRequest });
    expect(await store.page({ recipientId: ADA, limit: 10 })).toEqual([]);
    expect(await store.accountPage({ recipientId: ADA, limit: 10 })).toEqual([{ id: id(49), kind: 'PERSONAL_DATA_REQUEST_DUE', rename: null, avatarRemoval: null, personalDataRequest, createdAt: AT, readAt: null }]);
  });

  // ADR-0173 §6: an alert left a draft. No ticket either.
  it('keeps the incident of an INCIDENT_DRAFTED notice and lists it with the account notices, outside the bell', async () => {
    const incident = { bulletinId: '00000000-0000-7000-8000-00000000b001', components: { names: ['Ingreso', 'App Onsite', 'Facturas'], more: 2 }, groups: { names: ['iBuilder'], more: 0 }, since: AT };
    const drafted = AgentNotification.create({ id: id(47), recipientId: ADA, kind: 'INCIDENT_DRAFTED', ticketId: null, ticketNumber: null, productId: null, slaClock: null, bounceCode: null, incident, sourceEventId: event(47) }, AT);
    await store.add(drafted);
    const found = await store.findOf(ADA, id(47));
    expect(found.isSome() && found.unwrap()).toEqual(drafted);
    expect(await store.page({ recipientId: ADA, limit: 10 })).toEqual([]);
    expect(await store.accountPage({ recipientId: ADA, limit: 10 })).toEqual([{ id: id(47), kind: 'INCIDENT_DRAFTED', rename: null, avatarRemoval: null, incident, createdAt: AT, readAt: null }]);
  });

  it('pages the notices about the agent (no ticket) newest first apart from the bell, and counts the unread ones up to a cap', async () => {
    const renamedOf = (n: number, recipientId = ADA): AgentNotification =>
      AgentNotification.create({ id: id(n), recipientId, kind: 'AGENT_RENAMED', ticketId: null, ticketNumber: null, productId: null, slaClock: null, bounceCode: null, rename: { provider: n % 2 === 0 ? null : 'acme-entra' }, sourceEventId: event(n) }, AT);
    for (const n of [41, 42, 43]) await store.add(renamedOf(n));
    await store.add(noticeOf(1));
    await store.add(renamedOf(44, SAM));
    expect((await store.accountPage({ recipientId: ADA, limit: 2 })).map((row) => row.id)).toEqual([id(43), id(42)]);
    expect((await store.accountPage({ recipientId: ADA, limit: 2, after: id(42) })).map((row) => row.id)).toEqual([id(41)]);
    expect((await store.accountPage({ recipientId: ADA, limit: 1 }))[0]).toEqual({ id: id(43), kind: 'AGENT_RENAMED', rename: { provider: 'acme-entra' }, avatarRemoval: null, createdAt: AT, readAt: null });
    expect((await store.accountPage({ recipientId: ADA, limit: 1, after: id(43) }))[0]?.rename).toEqual({ provider: null });
    expect(await store.countUnreadAccount(ADA, 10)).toBe(3);
    expect(await store.countUnreadAccount(ADA, 2)).toBe(2);
    await store.markRead(ADA, id(43), AT);
    expect(await store.countUnreadAccount(ADA, 10)).toBe(2);
    expect(await store.countUnreadAccount(SAM, 10)).toBe(1);
    expect(await inTenant(OTHER_TENANT_ID, () => store.accountPage({ recipientId: ADA, limit: 10 }))).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => store.countUnreadAccount(ADA, 10))).toBe(0);
  });

  it('keeps one notice per recipient and event: the same event again changes nothing, another recipient gets their own', async () => {
    await store.add(noticeOf(1));
    await store.add(noticeOf(2, ADA, 1, 1)); // same recipient, same event, another id
    await store.add(noticeOf(3, SAM, 1, 1));
    expect((await store.page({ recipientId: ADA, limit: 10 })).map((row) => row.id)).toEqual([id(1)]);
    expect((await store.page({ recipientId: SAM, limit: 10 })).map((row) => row.id)).toEqual([id(3)]);
  });

  it('pages the notices of a recipient newest first by id, after a position', async () => {
    for (const n of [1, 2, 3, 4]) await store.add(noticeOf(n));
    await store.add(noticeOf(5, SAM));
    expect((await store.page({ recipientId: ADA, limit: 2 })).map((row) => row.id)).toEqual([id(4), id(3)]);
    expect((await store.page({ recipientId: ADA, limit: 2, after: id(3) })).map((row) => row.id)).toEqual([id(2), id(1)]);
    expect(await store.page({ recipientId: ADA, limit: 2, after: id(1) })).toEqual([]);
    expect((await store.page({ recipientId: ADA, limit: 1 }))[0]).toEqual({ id: id(4), kind: 'CUSTOMER_MESSAGE', ticketId: ticket(4), ticketNumber: 'IBU-4', productId: PRODUCT, slaClock: null, bounceCode: null, automation: null, satisfactionRating: null, createdAt: AT, readAt: null });
  });

  it('counts the unread notices by ticket, and marking read keeps the first instant', async () => {
    await store.add(noticeOf(1));
    await store.add(noticeOf(2, ADA, 1));
    await store.add(noticeOf(3));
    expect([...(await store.unreadTicketIds(ADA, 10))].sort()).toEqual([ticket(1), ticket(3)]);
    expect(await store.countUnread(ADA, [ticket(1)], 10)).toBe(2);
    const later = new Date(AT.getTime() + 60_000);
    await store.markRead(ADA, id(1), later);
    await store.markRead(ADA, id(1), new Date(later.getTime() + 60_000));
    await store.markRead(SAM, id(2), later); // not Sam's: nothing changes
    const read = await store.findOf(ADA, id(1));
    expect(read.isSome() && read.unwrap().readAt).toEqual(later);
    expect(await store.countUnread(ADA, [ticket(1), ticket(3)], 10)).toBe(2);
    await store.markAllRead(ADA, later);
    expect(await store.unreadTicketIds(ADA, 10)).toEqual([]);
    expect(await store.countUnread(ADA, [ticket(1), ticket(3)], 10)).toBe(0);
  });

  it('bounds the unread tickets to the newest ones and the count to a cap', async () => {
    for (const n of [1, 2, 3, 4]) await store.add(noticeOf(n));
    expect(await store.unreadTicketIds(ADA, 2)).toEqual([ticket(4), ticket(3)]);
    expect(await store.countUnread(ADA, [ticket(1), ticket(2), ticket(3), ticket(4)], 3)).toBe(3);
  });

  it('never shows a notice to another tenant (ADR-0030)', async () => {
    await store.add(noticeOf(1));
    expect(await inTenant(OTHER_TENANT_ID, () => store.page({ recipientId: ADA, limit: 10 }))).toEqual([]);
    expect((await inTenant(OTHER_TENANT_ID, () => store.findOf(ADA, id(1)))).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, () => store.markAllRead(ADA, AT));
    expect(await store.unreadTicketIds(ADA, 10)).toEqual([ticket(1)]);
  });

  it('says whether a notice was stored: a second one of the same recipient and event is not (ADR-0140 §3)', async () => {
    expect(await store.add(noticeOf(1))).toBe(true);
    expect(await store.add(noticeOf(2, ADA, 2, 1))).toBe(false); // same recipient and event as the first
    expect(await store.add(noticeOf(3, SAM, 3, 1))).toBe(true); // another recipient of the same event
    expect(await store.add(noticeOf(1))).toBe(false);
  });

  it('keeps what a SUBSCRIPTION_TICKET notice follows and why, and lists it with the row (ADR-0140 §2)', async () => {
    const company = '00000000-0000-7000-8000-00000000c101';
    const followed = AgentNotification.create({ id: id(5), recipientId: ADA, kind: 'SUBSCRIPTION_TICKET', ticketId: ticket(5), ticketNumber: 'IBU-5', productId: PRODUCT, slaClock: null, bounceCode: null, satisfactionRating: null, subscription: { target: 'COMPANY', targetId: company, reason: 'LINKED' }, sourceEventId: event(5) }, AT);
    await store.add(followed);
    await store.add(noticeOf(6));
    const found = await store.findOf(ADA, id(5));
    expect(found.isSome() && found.unwrap()).toEqual(followed);
    const rows = await store.page({ recipientId: ADA, limit: 10 });
    expect(rows.find((row) => row.id === id(5))?.subscription).toEqual({ target: 'COMPANY', targetId: company, reason: 'LINKED' });
    expect(rows.find((row) => row.id === id(6))).not.toHaveProperty('subscription');
  });

  it('keeps the origin ticket of an INTERNAL_REQUEST_ORIGIN_ENDED notice and how it ended, and lists it with the row (ADR-0154 §2)', async () => {
    const origin = '00000000-0000-7000-8000-00000000b101';
    const ended = AgentNotification.create({ id: id(7), recipientId: ADA, kind: 'INTERNAL_REQUEST_ORIGIN_ENDED', ticketId: ticket(7), ticketNumber: 'TI-7', productId: PRODUCT, slaClock: null, bounceCode: null, satisfactionRating: null, originEnded: { ticketNumber: 'IBU-9', productId: origin, state: 'DISCARDED' }, sourceEventId: event(7) }, AT);
    await store.add(ended);
    await store.add(noticeOf(8));
    const found = await store.findOf(ADA, id(7));
    expect(found.isSome() && found.unwrap()).toEqual(ended);
    const rows = await store.page({ recipientId: ADA, limit: 10 });
    expect(rows.find((row) => row.id === id(7))?.originEnded).toEqual({ ticketNumber: 'IBU-9', productId: origin, state: 'DISCARDED' });
    expect(rows.find((row) => row.id === id(8))).not.toHaveProperty('originEnded');
  });
}

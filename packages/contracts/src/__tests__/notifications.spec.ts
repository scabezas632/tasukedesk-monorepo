import { describe, expect, it } from 'vitest';
import { NOTIFICATIONS_AGENT_NOTIFIED, accountNoticeSchema, agentNotificationListSchema, notificationsEventSchemas, agentNotificationSchema, listMyNotificationsQuerySchema, unreadNotificationCountSchema } from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000a1';
const aNotice = {
  id: ID,
  kind: 'TICKET_ASSIGNED',
  ticketId: '00000000-0000-7000-8000-0000000000f1',
  ticketNumber: 'IBU-1042',
  productId: '00000000-0000-7000-8000-0000000000e1',
  createdAt: '2026-10-13T10:00:00.000Z',
  readAt: null,
};

/** SP-17: what the panel's bell reads. Minimal on purpose (golden rule 7). */
describe('agentNotificationSchema', () => {
  it('accepts an unread and a read notice of each kind', () => {
    expect(agentNotificationSchema.parse(aNotice)).toEqual(aNotice);
    expect(agentNotificationSchema.parse({ ...aNotice, kind: 'CUSTOMER_MESSAGE', readAt: '2026-10-13T10:05:00.000Z' }).readAt).toBe('2026-10-13T10:05:00.000Z');
    expect(agentNotificationSchema.parse({ ...aNotice, kind: 'ESCALATION_OPENED' }).kind).toBe('ESCALATION_OPENED');
    for (const kind of ['ESCALATION_INFORMATION_REQUESTED', 'ESCALATION_RESOLVED', 'ESCALATION_RETURNED']) expect(agentNotificationSchema.parse({ ...aNotice, kind }).kind).toBe(kind); // ADR-0056 §2
    for (const kind of ['ESCALATION_SLA_AT_RISK', 'ESCALATION_SLA_BREACHED']) expect(agentNotificationSchema.parse({ ...aNotice, kind }).kind).toBe(kind); // ADR-0058 §6
    for (const kind of ['INTERNAL_REQUEST_RESOLVED', 'INTERNAL_REQUEST_REPLIED']) expect(agentNotificationSchema.parse({ ...aNotice, kind }).kind).toBe(kind); // ADR-0110 §3, §5
  });

  it('carries the clock of an SLA notice (ADR-0058 §5), null for the other kinds, and refuses a clock it does not know', () => {
    expect(agentNotificationSchema.parse({ ...aNotice, kind: 'SLA_AT_RISK', slaClock: 'FIRST_RESPONSE' })).toMatchObject({ kind: 'SLA_AT_RISK', slaClock: 'FIRST_RESPONSE' });
    expect(agentNotificationSchema.parse({ ...aNotice, kind: 'SLA_BREACHED', slaClock: 'RESOLUTION' }).slaClock).toBe('RESOLUTION');
    expect(agentNotificationSchema.parse({ ...aNotice, slaClock: null }).slaClock).toBeNull();
    expect(agentNotificationSchema.safeParse({ ...aNotice, kind: 'SLA_BREACHED', slaClock: 'WAIT' }).success).toBe(false);
    // ADR-0058 §6: a level clock of an escalation is the time to take or to resolve it
    expect(agentNotificationSchema.parse({ ...aNotice, kind: 'ESCALATION_SLA_AT_RISK', slaClock: 'TAKE' }).slaClock).toBe('TAKE');
    expect(agentNotificationSchema.parse({ ...aNotice, kind: 'ESCALATION_SLA_BREACHED', slaClock: 'RESOLVE' }).slaClock).toBe('RESOLVE');
  });

  it('carries the code of a bounced reply notice (ADR-0061 §7), null for the other kinds, and refuses a code it does not know', () => {
    expect(agentNotificationSchema.parse({ ...aNotice, kind: 'REPLY_BOUNCED', bounceCode: 'UNKNOWN_RECIPIENT' })).toMatchObject({ kind: 'REPLY_BOUNCED', bounceCode: 'UNKNOWN_RECIPIENT' });
    expect(agentNotificationSchema.parse({ ...aNotice, bounceCode: null }).bounceCode).toBeNull();
    expect(agentNotificationSchema.safeParse({ ...aNotice, kind: 'REPLY_BOUNCED', bounceCode: '550 5.1.1 user unknown' }).success).toBe(false);
  });

  // A response schema is an allowlist: whatever a use case hands over by mistake (a body, an address, the recipient) never leaves.
  it('strips what it does not declare', () => {
    expect(JSON.stringify(agentNotificationSchema.parse({ ...aNotice, recipientId: ID, body: 'secret', email: 'jane@acme.test' }))).not.toMatch(/recipientId|secret|jane/);
  });

  it.each([
    ['an unknown kind', { kind: 'SOMETHING' }],
    ['an id that is not a UUID', { id: 'n1' }],
    ['no number', { ticketNumber: undefined }],
    ['a date that is not an instant', { createdAt: 'yesterday' }],
  ])('refuses %s', (_, change) => {
    expect(agentNotificationSchema.safeParse({ ...aNotice, ...change }).success).toBe(false);
  });
});

describe('the list, the count and the query', () => {
  it('pages with a cursor and carries the unread count', () => {
    expect(agentNotificationListSchema.parse({ items: [aNotice], nextCursor: null, unreadCount: 3 }).unreadCount).toBe(3);
    expect(agentNotificationListSchema.safeParse({ items: [], nextCursor: null, unreadCount: -1 }).success).toBe(false);
    expect(unreadNotificationCountSchema.parse({ unreadCount: 0 })).toEqual({ unreadCount: 0 });
  });

  it('takes only a limit and a cursor', () => {
    expect(listMyNotificationsQuerySchema.parse({ limit: '10', cursor: 'abc' })).toEqual({ limit: 10, cursor: 'abc' });
    expect(listMyNotificationsQuerySchema.safeParse({ unread: 'true' }).success).toBe(false);
  });
});

/** ADR-0140 §2: the notice of a ticket of a contact or company the agent follows, and the event of every stored notice (§3). */
describe('INTERNAL_REQUEST_ORIGIN_ENDED notices (ADR-0154 §2)', () => {
  const ORIGIN_PRODUCT = '00000000-0000-7000-8000-00000000b101';

  it('carries the number and the product of the origin ticket and the state it ended in, nothing else, and nothing for the other kinds', () => {
    const notice = { ...aNotice, kind: 'INTERNAL_REQUEST_ORIGIN_ENDED', originEnded: { ticketNumber: 'IBU-7', productId: ORIGIN_PRODUCT, state: 'CLOSED' } };
    expect(agentNotificationSchema.parse(notice).originEnded).toEqual({ ticketNumber: 'IBU-7', productId: ORIGIN_PRODUCT, state: 'CLOSED' });
    expect(agentNotificationSchema.parse({ ...notice, originEnded: { ...notice.originEnded, subject: 'The VPN password' } }).originEnded).toEqual(notice.originEnded);
    expect(agentNotificationSchema.parse(aNotice)).not.toHaveProperty('originEnded');
    expect(agentNotificationSchema.safeParse({ ...notice, originEnded: { ...notice.originEnded, state: 'OPEN' } }).success).toBe(false);
  });
});

describe('MAINTENANCE_DUE notices (ADR-0173 §2)', () => {
  const maintenance = { bulletinId: ID, title: 'Mantención de documentos', moment: 'START' };
  const unread = { id: ID, createdAt: '2026-12-26T22:00:00.000Z', readAt: null };
  const notice = { ...unread, kind: 'MAINTENANCE_DUE', maintenance };

  it('are account notices that say the bulletin, its title and whether it had to begin or to end, and nothing else', () => {
    expect(accountNoticeSchema.parse({ ...notice, maintenance: { ...maintenance, text: 'x' } })).toEqual(notice);
    expect(accountNoticeSchema.parse({ ...notice, maintenance: { ...maintenance, moment: 'END' } }).maintenance?.moment).toBe('END');
    expect(accountNoticeSchema.safeParse({ ...notice, maintenance: { ...maintenance, moment: 'MIDDLE' } }).success).toBe(false);
    expect(accountNoticeSchema.parse({ ...unread, kind: 'AGENT_RENAMED' })).not.toHaveProperty('maintenance');
  });
});

describe('PERSONAL_DATA_ERASURE notices (ADR-0191 §4)', () => {
  it('say which erasure needs somebody and why, and nothing about the person', () => {
    const personalDataErasure = { requestId: ID, number: 'PRI-12', outcome: 'STOPPED' };
    const notice = { id: ID, createdAt: '2027-04-02T12:00:00.000Z', readAt: null, kind: 'PERSONAL_DATA_ERASURE', personalDataErasure };
    expect(accountNoticeSchema.parse({ ...notice, personalDataErasure: { ...personalDataErasure, email: 'ana@example.test' } })).toEqual(notice);
    expect(accountNoticeSchema.safeParse({ ...notice, personalDataErasure: { ...personalDataErasure, outcome: 'LOST' } }).success).toBe(false);
  });
});

describe('PERSONAL_DATA_REQUEST_DUE notices (ADR-0191 §1)', () => {
  it('say which request is due and when, and nothing about the person', () => {
    const personalDataRequest = { requestId: ID, number: 'PRI-12', dueOn: '2027-04-09' };
    const notice = { id: ID, createdAt: '2027-04-02T12:00:00.000Z', readAt: null, kind: 'PERSONAL_DATA_REQUEST_DUE', personalDataRequest };
    expect(accountNoticeSchema.parse({ ...notice, personalDataRequest: { ...personalDataRequest, email: 'ana@example.test' } })).toEqual(notice);
    expect(accountNoticeSchema.safeParse({ ...notice, personalDataRequest: { ...personalDataRequest, dueOn: 'soon' } }).success).toBe(false);
  });
});

describe('INCIDENT_DRAFTED notices (ADR-0173 §6)', () => {
  const incident = { bulletinId: ID, components: { names: ['Ingreso', 'App Onsite', 'Facturas'], more: 2 }, groups: { names: ['iBuilder'], more: 0 }, since: '2026-12-27T12:12:00.000Z' };
  const unread = { id: ID, createdAt: '2026-12-27T12:12:02.000Z', readAt: null };
  const notice = { ...unread, kind: 'INCIDENT_DRAFTED', incident };

  it('are account notices that say the draft, what fails and since when, and nothing else', () => {
    expect(accountNoticeSchema.parse({ ...notice, incident: { ...incident, services: ['auth-api'] } })).toEqual(notice);
    const unknown = { ...incident, components: { names: [], more: 0 }, groups: { names: [], more: 0 } };
    expect(accountNoticeSchema.parse({ ...notice, incident: unknown }).incident).toEqual(unknown); // nobody said yet what the service affects
    expect(accountNoticeSchema.safeParse({ ...notice, incident: { ...incident, components: { names: ['a', 'b', 'c', 'd', 'e'], more: 0 } } }).success).toBe(false);
    expect(accountNoticeSchema.parse({ ...unread, kind: 'AGENT_RENAMED' })).not.toHaveProperty('incident');
  });
});

describe('SUBSCRIPTION_TICKET notices and notifications.agent-notified (ADR-0140)', () => {
  const COMPANY = '00000000-0000-7000-8000-00000000c101';

  it('carries the subscription with the current name, null when the reader can no longer read it, and nothing for the other kinds', () => {
    const notice = { ...aNotice, kind: 'SUBSCRIPTION_TICKET', subscription: { target: 'COMPANY', targetId: COMPANY, reason: 'LINKED', name: 'ACME Ltda.' } };
    expect(agentNotificationSchema.parse(notice).subscription).toEqual({ target: 'COMPANY', targetId: COMPANY, reason: 'LINKED', name: 'ACME Ltda.' });
    expect(agentNotificationSchema.parse({ ...notice, subscription: { ...notice.subscription, name: null } }).subscription?.name).toBeNull();
    expect(agentNotificationSchema.parse(aNotice)).not.toHaveProperty('subscription');
    expect(agentNotificationSchema.safeParse({ ...notice, subscription: { ...notice.subscription, reason: 'MOVED' } }).success).toBe(false);
    expect(agentNotificationSchema.safeParse({ ...notice, subscription: { ...notice.subscription, target: 'TEAM' } }).success).toBe(false);
  });

  it('declares the event with ids and the kind only, and refuses anything else', () => {
    const schema = notificationsEventSchemas[NOTIFICATIONS_AGENT_NOTIFIED];
    const payload = { noticeId: ID, recipientId: COMPANY, kind: 'SUBSCRIPTION_TICKET' };
    expect(NOTIFICATIONS_AGENT_NOTIFIED).toBe('notifications.agent-notified');
    expect(schema.parse(payload)).toEqual(payload);
    expect(schema.safeParse({ ...payload, ticketNumber: 'IBU-1' }).success).toBe(false);
    expect(schema.safeParse({ ...payload, kind: 'NOT_A_KIND' }).success).toBe(false);
  });
});

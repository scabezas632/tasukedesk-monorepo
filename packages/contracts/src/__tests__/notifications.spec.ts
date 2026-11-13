import { describe, expect, it } from 'vitest';
import { agentNotificationListSchema, agentNotificationSchema, listMyNotificationsQuerySchema, unreadNotificationCountSchema } from '../index.js';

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

import { describe, expect, it } from 'vitest';
import { PROFILE_NOTIFICATION_KINDS } from '../../../identity/domain/agent-preferences.js';
import { AgentNotification, NOTIFICATION_RETENTION_DAYS, NotificationKind } from '../agent-notification.js';

const AT = new Date('2026-10-13T10:00:00.000Z');
const input = {
  id: '00000000-0000-7000-8000-000000000001',
  recipientId: '00000000-0000-7000-8000-0000000000a1',
  kind: 'TICKET_ASSIGNED',
  ticketId: '00000000-0000-7000-8000-0000000000f1',
  ticketNumber: 'IBU-1042',
  productId: '00000000-0000-7000-8000-0000000000e2',
  slaClock: null, bounceCode: null,
  sourceEventId: '00000000-0000-7000-8000-0000000000e1',
} as const;

describe('AgentNotification', () => {
  it('is born unread, at the instant it is given, and expires after the retention', () => {
    const notice = AgentNotification.create(input, AT);
    expect(notice.satisfactionRating).toBeNull();
    expect(notice.readAt).toBeNull();
    expect(notice.createdAt).toEqual(AT);
    expect(NOTIFICATION_RETENTION_DAYS).toBe(90);
    expect(notice.expiresAt).toEqual(new Date(AT.getTime() + 90 * 24 * 60 * 60 * 1000));
  });

  it('keeps only ids, the number of the ticket and the kind: nothing a person wrote', () => {
    const notice = AgentNotification.create(input, AT);
    expect(Object.keys(notice).sort()).toEqual(['bounceCode', 'createdAt', 'expiresAt', 'id', 'kind', 'productId', 'readAt', 'recipientId', 'satisfactionRating', 'slaClock', 'slaDueAt', 'sourceEventId', 'ticketId', 'ticketNumber']);
  });

  it('keeps the instant an escalation SLA notice clock is due, and none (null) for every other notice (ADR-0140 §4)', () => {
    const due = new Date('2036-06-01T15:00:00.000Z');
    const escalation = AgentNotification.create({ ...input, kind: NotificationKind.ESCALATION_SLA_AT_RISK, slaClock: 'TAKE', slaDueAt: due }, AT);
    expect(escalation.slaDueAt).toEqual(due);
    expect(AgentNotification.create(input, AT).slaDueAt).toBeNull();
  });

  it('keeps what a SUBSCRIPTION_TICKET notice follows and why as ids and a closed reason, never a name (ADR-0140 §2)', () => {
    const subscription = { target: 'CONTACT', targetId: '00000000-0000-7000-8000-00000000c001', reason: 'OPENED' } as const;
    const notice = AgentNotification.create({ ...input, kind: NotificationKind.SUBSCRIPTION_TICKET, subscription }, AT);
    expect(notice).toMatchObject({ kind: 'SUBSCRIPTION_TICKET', subscription });
    expect(Object.keys(notice.subscription ?? {}).sort()).toEqual(['reason', 'target', 'targetId']);
  });

  it('is read once: reading it again keeps the first instant', () => {
    const later = new Date(AT.getTime() + 60_000);
    const read = AgentNotification.markRead(AgentNotification.create(input, AT), later);
    expect(read.readAt).toEqual(later);
    expect(AgentNotification.markRead(read, new Date(later.getTime() + 60_000)).readAt).toEqual(later);
  });

  it('tells an agent their display name changed without a ticket and without the name (ADR-0102 §3.6): only the provider, or none for an admin', () => {
    const notice = AgentNotification.create({ ...input, kind: 'AGENT_RENAMED', ticketId: null, ticketNumber: null, productId: null, rename: { provider: 'acme-entra' } }, AT);
    expect(notice).toMatchObject({ kind: 'AGENT_RENAMED', ticketId: null, ticketNumber: null, productId: null, rename: { provider: 'acme-entra' } });
  });
});

// The identity context mirrors the kinds as strings (its domain imports nothing of another context): the two lists are one.
describe('the kinds an agent configures in the profile (ADR-0102 §6)', () => {
  it('are exactly the kinds of notice there are', () => {
    expect([...PROFILE_NOTIFICATION_KINDS].sort()).toEqual(Object.values(NotificationKind).sort());
  });
});
